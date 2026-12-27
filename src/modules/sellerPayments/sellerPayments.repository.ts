import { ObjectId, type Document } from "mongodb";
import { db } from "../../config/database.js";
import type {
  SellerPaymentAggregateDocument,
  SellerPaymentDocument,
  SellerPaymentsQuery,
  SellerPaymentsUserId,
} from "./sellerPayments.types.js";

const paymentsCollection = () =>
  db.collection<SellerPaymentDocument>("payments");

const EFFECTIVE_PAYMENT_STATUS = {
  $let: {
    vars: {
      status: { $trim: { input: { $ifNull: ["$status", ""] } } },
    },
    in: {
      $toLower: {
        $cond: [
          { $gt: [{ $strLenCP: "$$status" }, 0] },
          "$$status",
          "pending",
        ],
      },
    },
  },
};

const PAYMENT_DATE_EXPRESSION = {
  $convert: {
    input: { $ifNull: ["$paidAt", { $ifNull: ["$createdAt", "$updatedAt"] }] },
    to: "date",
    onError: null,
    onNull: null,
  },
};

const TRANSACTION_DATE_EXPRESSION = {
  $convert: {
    input: { $ifNull: ["$createdAt", "$updatedAt"] },
    to: "date",
    onError: null,
    onNull: null,
  },
};

const AMOUNT_EXPRESSION = {
  $convert: {
    input: "$amount",
    to: "double",
    onError: 0,
    onNull: 0,
  },
};

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function toObjectIdExpression(input: unknown) {
  return {
    $cond: [
      { $eq: [{ $type: input }, "objectId"] },
      input,
      {
        $convert: {
          input,
          to: "objectId",
          onError: null,
          onNull: null,
        },
      },
    ],
  };
}

function toStringExpression(input: unknown) {
  return {
    $convert: {
      input,
      to: "string",
      onError: "",
      onNull: "",
    },
  };
}

function buildOrderLookup(): Document {
  return {
    $lookup: {
      from: "orders",
      let: { orderId: "$orderId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: ["$_id", toObjectIdExpression("$$orderId")],
            },
          },
        },
        {
          $project: {
            orderNumber: 1,
            buyerId: 1,
            sellerId: 1,
            listingId: 1,
            amount: 1,
            currency: 1,
            status: 1,
            orderStatus: 1,
            paymentStatus: 1,
            listingSnapshot: 1,
            paidAt: 1,
            createdAt: 1,
          },
        },
      ],
      as: "_orderDocs",
    },
  };
}

function buildListingLookup(): Document {
  return {
    $lookup: {
      from: "listings",
      let: { listingId: "$order.listingId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: ["$_id", toObjectIdExpression("$$listingId")],
            },
          },
        },
        {
          $project: {
            title: 1,
            images: 1,
          },
        },
      ],
      as: "_listingDocs",
    },
  };
}

function buildBuyerLookup(): Document {
  return {
    $lookup: {
      from: "user",
      let: {
        buyerId: { $ifNull: ["$order.buyerId", "$buyerId"] },
      },
      pipeline: [
        {
          $match: {
            $expr: {
              $or: [
                {
                  $eq: ["$_id", toObjectIdExpression("$$buyerId")],
                },
                {
                  $eq: [toStringExpression("$_id"), toStringExpression("$$buyerId")],
                },
              ],
            },
          },
        },
        {
          $project: {
            name: 1,
            email: 1,
          },
        },
      ],
      as: "_buyerDocs",
    },
  };
}

const PAYMENT_PROJECTION = {
  _id: 1,
  transactionId: 1,
  orderId: 1,
  amount: "$_amount",
  currency: 1,
  paymentMethod: 1,
  method: 1,
  paymentStatus: "$_effectiveStatus",
  paymentDate: "$_paymentDate",
  createdAt: 1,
  updatedAt: 1,
  order: 1,
  buyer: 1,
  listing: 1,
};

function buildSellerMatch(sellerId: SellerPaymentsUserId) {
  const id = sellerId.toString();
  const candidates: Array<string | ObjectId> = [id];
  if (ObjectId.isValid(id)) {
    candidates.push(new ObjectId(id));
  }

  return {
    $match: {
      $or: [
        { sellerId: { $in: candidates } },
        {
          $expr: {
            $eq: [toStringExpression("$order.sellerId"), id],
          },
        },
      ],
    },
  };
}

function buildBaseMatch(query: SellerPaymentsQuery): Document {
  const match: Document = {};

  if (query.paymentStatus) {
    match._effectiveStatus = query.paymentStatus;
  }

  if (query.dateFrom || query.dateTo) {
    const transactionDate: Record<string, Date> = {};
    if (query.dateFrom) transactionDate.$gte = query.dateFrom;
    if (query.dateTo) transactionDate.$lt = query.dateTo;
    match._transactionDate = transactionDate;
  }

  return match;
}

function buildSearchMatch(search: string): Document {
  const pattern = escapeRegex(search);
  const idSearch = search.replace(/^#+/, "").trim() || search;
  const idPattern = escapeRegex(idSearch);

  const regexMatch = (input: unknown, regex: string) => ({
    $regexMatch: {
      input,
      regex,
      options: "i",
    },
  });

  return {
    $match: {
      $or: [
        {
          $expr: regexMatch(
            { $toString: { $ifNull: ["$transactionId", ""] } },
            pattern,
          ),
        },
        {
          $expr: regexMatch({ $toString: "$_id" }, idPattern),
        },
        {
          $expr: regexMatch(
            { $toString: { $ifNull: ["$orderId", ""] } },
            idPattern,
          ),
        },
        {
          $expr: regexMatch(
            { $toString: { $ifNull: ["$order._id", ""] } },
            idPattern,
          ),
        },
        {
          $expr: regexMatch(
            { $toString: { $ifNull: ["$order.orderNumber", ""] } },
            idPattern,
          ),
        },
        { "order.listingSnapshot.title": { $regex: pattern, $options: "i" } },
        { "listing.title": { $regex: pattern, $options: "i" } },
        { "buyer.name": { $regex: pattern, $options: "i" } },
        { "buyer.email": { $regex: pattern, $options: "i" } },
        { paymentMethod: { $regex: pattern, $options: "i" } },
        { method: { $regex: pattern, $options: "i" } },
      ],
    },
  };
}

export const sellerPaymentsRepository = {
  async findSellerPayments(
    sellerId: SellerPaymentsUserId,
    query: SellerPaymentsQuery,
  ): Promise<{ items: SellerPaymentAggregateDocument[]; total: number }> {
    const skip = (query.page - 1) * query.limit;

    const pipeline: Document[] = [
      {
        $addFields: {
          _effectiveStatus: EFFECTIVE_PAYMENT_STATUS,
          _paymentDate: PAYMENT_DATE_EXPRESSION,
          _transactionDate: TRANSACTION_DATE_EXPRESSION,
          _amount: AMOUNT_EXPRESSION,
        },
      },
    ];

    const baseMatch = buildBaseMatch(query);
    if (Object.keys(baseMatch).length > 0) {
      pipeline.push({ $match: baseMatch });
    }

    pipeline.push(
      buildOrderLookup(),
      {
        $addFields: {
          order: { $arrayElemAt: ["$_orderDocs", 0] },
        },
      },
      buildSellerMatch(sellerId),
      buildListingLookup(),
      buildBuyerLookup(),
      {
        $addFields: {
          buyer: { $arrayElemAt: ["$_buyerDocs", 0] },
          listing: { $arrayElemAt: ["$_listingDocs", 0] },
        },
      },
    );

    if (query.search) {
      pipeline.push(buildSearchMatch(query.search));
    }

    pipeline.push(
      { $sort: query.sort },
      {
        $facet: {
          items: [
            { $skip: skip },
            { $limit: query.limit },
            { $project: PAYMENT_PROJECTION },
          ],
          total: [{ $count: "count" }],
        },
      },
    );

    const [result] = await paymentsCollection()
      .aggregate<{
        items: SellerPaymentAggregateDocument[];
        total: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },
};
