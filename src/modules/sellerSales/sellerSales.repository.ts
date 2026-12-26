import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  SellerSalesBuyerDocument,
  SellerSalesListingDocument,
  SellerSalesOrderDocument,
  SellerSalesPaymentDocument,
  SellerSalesQuery,
  SellerSalesSellerId,
} from "./sellerSales.types.js";

const ordersCollection = () =>
  db.collection<SellerSalesOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<SellerSalesListingDocument>("listings");
const usersCollection = () => db.collection<SellerSalesBuyerDocument>("user");
const paymentsCollection = () =>
  db.collection<SellerSalesPaymentDocument>("payments");

function escapeRegex(value: string) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function buildLookupCandidates(ids: Array<string | ObjectId>) {
  const candidates: Array<string | ObjectId> = [];
  const seen = new Set<string>();

  const addCandidate = (key: string, value: string | ObjectId) => {
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push(value);
  };

  for (const id of ids) {
    if (typeof id === "string" && id) {
      addCandidate(`string:${id}`, id);
      if (ObjectId.isValid(id)) {
        const objectId = new ObjectId(id);
        addCandidate(`object:${objectId.toHexString()}`, objectId);
      }
    } else if (id instanceof ObjectId) {
      const hex = id.toHexString();
      addCandidate(`object:${hex}`, id);
      addCandidate(`string:${hex}`, hex);
    }
  }

  return candidates;
}

const EFFECTIVE_ORDER_STATUS = {
  $ifNull: ["$status", { $ifNull: ["$orderStatus", "pending"] }],
};

const EFFECTIVE_PAYMENT_STATUS = {
  $ifNull: ["$paymentStatus", "unpaid"],
};

function buildSalesMatch(
  sellerIds: SellerSalesSellerId[],
  query: SellerSalesQuery,
  matchingListingIds: Array<string | ObjectId>,
): Filter<Document> {
  const match: Filter<Document> = {
    sellerId: { $in: sellerIds },
  };
  const andConditions: Filter<Document>[] = [];

  if (query.dateFrom || query.dateTo) {
    const createdAt: Record<string, Date> = {};
    if (query.dateFrom) createdAt.$gte = query.dateFrom;
    if (query.dateTo) createdAt.$lt = query.dateTo;
    match.createdAt = createdAt;
  }

  if (query.paymentStatus) {
    andConditions.push({
      $expr: {
        $eq: [EFFECTIVE_PAYMENT_STATUS, query.paymentStatus],
      },
    });
  }

  if (query.orderStatus) {
    andConditions.push({
      $expr: {
        $eq: [EFFECTIVE_ORDER_STATUS, query.orderStatus],
      },
    });
  }

  if (query.search) {
    const pattern = escapeRegex(query.search);
    // Displayed order IDs are prefixed with "#", while orderNumber/_id values
    // are stored without it. Strip leading hashes for ID matching so sellers
    // can paste the reference exactly as shown in the UI.
    const idSearch = query.search.replace(/^#+/, "").trim() || query.search;
    const idPattern = escapeRegex(idSearch);
    const orConditions: Filter<Document>[] = [
      { "listingSnapshot.title": { $regex: pattern, $options: "i" } },
      { orderNumber: { $regex: idPattern, $options: "i" } },
      {
        $expr: {
          $regexMatch: {
            input: { $toString: "$_id" },
            regex: idPattern,
            options: "i",
          },
        },
      },
    ];

    if (matchingListingIds.length) {
      // Fall back to the current listing title only when the order snapshot
      // did not capture a product title.
      orConditions.push({
        $and: [
          {
            $or: [
              { listingSnapshot: { $exists: false } },
              { "listingSnapshot.title": { $exists: false } },
              { "listingSnapshot.title": null },
              { "listingSnapshot.title": { $regex: "^\\s*$" } },
            ],
          },
          { listingId: { $in: matchingListingIds } },
        ],
      });
    }

    andConditions.push({ $or: orConditions });
  }

  if (andConditions.length) {
    match.$and = andConditions;
  }

  return match;
}

export const sellerSalesRepository = {
  async findSales(
    sellerIds: SellerSalesSellerId[],
    query: SellerSalesQuery,
    matchingListingIds: Array<string | ObjectId>,
  ) {
    const skip = (query.page - 1) * query.limit;
    const match = buildSalesMatch(sellerIds, query, matchingListingIds);

    const [result] = await ordersCollection()
      .aggregate<{
        items: SellerSalesOrderDocument[];
        total: Array<{ count: number }>;
      }>([
        { $match: match },
        { $sort: query.sort },
        {
          $facet: {
            items: [{ $skip: skip }, { $limit: query.limit }],
            total: [{ $count: "count" }],
          },
        },
      ])
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  async findListingIdsByTitle(
    sellerIds: SellerSalesSellerId[],
    search: string,
  ) {
    const listings = await listingsCollection()
      .find(
        {
          sellerId: { $in: sellerIds },
          title: { $regex: escapeRegex(search), $options: "i" },
        },
        { projection: { _id: 1 } },
      )
      .limit(500)
      .toArray();

    return listings.flatMap<string | ObjectId>((listing) => [
      listing._id,
      listing._id.toHexString(),
    ]);
  },

  findOrderById(orderId: ObjectId) {
    return ordersCollection().findOne({ _id: orderId });
  },

  async findListingsByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    const objectIds = candidates.filter(
      (candidate): candidate is ObjectId => candidate instanceof ObjectId,
    );
    if (!objectIds.length) return [] as SellerSalesListingDocument[];

    return listingsCollection()
      .find({ _id: { $in: objectIds } })
      .toArray();
  },

  async findBuyersByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    if (!candidates.length) return [] as SellerSalesBuyerDocument[];

    return usersCollection()
      .find({ _id: { $in: candidates } })
      .toArray();
  },

  async findLatestPaymentForOrder(orderId: ObjectId) {
    const payments = await paymentsCollection()
      .find({
        orderId: { $in: [orderId, orderId.toHexString()] },
      })
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(1)
      .toArray();

    return payments[0] ?? null;
  },

  updateOrderStatus(
    orderId: ObjectId,
    sellerIds: SellerSalesSellerId[],
    allowedFrom: string[],
    input: {
      carrier?: string;
      trackingNumber?: string;
    },
    now: Date,
  ) {
    const update: Record<string, unknown> = {
      status: "shipped",
      shippedAt: now,
      updatedAt: now,
    };
    if (input.carrier) update.carrier = input.carrier;
    if (input.trackingNumber) update.trackingNumber = input.trackingNumber;

    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        sellerId: { $in: sellerIds },
        $expr: {
          $and: [
            { $eq: [EFFECTIVE_PAYMENT_STATUS, "paid"] },
            { $in: [EFFECTIVE_ORDER_STATUS, allowedFrom] },
          ],
        },
      },
      { $set: update },
      { returnDocument: "after" },
    );
  },
};
