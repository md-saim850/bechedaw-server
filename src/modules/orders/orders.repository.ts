import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  BuyerOrderDocument,
  BuyerOrderListingDocument,
  BuyerOrderPaymentDocument,
  BuyerOrderSellerDocument,
  BuyerOrderUserId,
} from "./orders.types.js";

const ordersCollection = () =>
  db.collection<BuyerOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<BuyerOrderListingDocument>("listings");
const usersCollection = () =>
  db.collection<BuyerOrderSellerDocument>("user");
const paymentsCollection = () =>
  db.collection<BuyerOrderPaymentDocument>("payments");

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

export const buyerOrdersRepository = {
  findOrdersByBuyer(buyerIds: BuyerOrderUserId[]) {
    const match: Filter<Document> = { buyerId: { $in: buyerIds } };
    return ordersCollection()
      .find(match)
      .sort({ createdAt: -1, _id: -1 })
      .limit(500)
      .toArray();
  },

  findOrderById(orderId: ObjectId) {
    return ordersCollection().findOne({ _id: orderId });
  },

  async findListingsByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    const objectIds = candidates.filter(
      (candidate): candidate is ObjectId => candidate instanceof ObjectId,
    );
    if (!objectIds.length) return [] as BuyerOrderListingDocument[];

    return listingsCollection()
      .find({ _id: { $in: objectIds } })
      .toArray();
  },

  async findSellersByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    if (!candidates.length) return [] as BuyerOrderSellerDocument[];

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

  markOrderDelivered(
    orderId: ObjectId,
    buyerIds: BuyerOrderUserId[],
    now: Date,
  ) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        buyerId: { $in: buyerIds },
        $expr: {
          $and: [
            { $eq: [EFFECTIVE_PAYMENT_STATUS, "paid"] },
            { $eq: [EFFECTIVE_ORDER_STATUS, "shipped"] },
          ],
        },
      },
      {
        $set: {
          status: "delivered",
          deliveredAt: now,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
  },
};
