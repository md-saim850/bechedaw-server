import { ObjectId } from "mongodb";
import { db } from "../../config/database.js";
import type {
  BuyerDocument,
  ListingDocument,
  ListingStatsAggregate,
  OrderDocument,
  OrderStatsAggregate,
  SellerIdCandidate,
} from "./sellerDashboard.types.js";

const listingsCollection = () => db.collection<ListingDocument>("listings");
const ordersCollection = () => db.collection<OrderDocument>("orders");
const usersCollection = () => db.collection<BuyerDocument>("user");

const EFFECTIVE_ORDER_STATUS = {
  $ifNull: ["$status", { $ifNull: ["$orderStatus", "pending"] }],
};

const EFFECTIVE_PAYMENT_STATUS = {
  $ifNull: ["$paymentStatus", "unpaid"],
};

function buildLookupCandidates(ids: Array<string | ObjectId>) {
  const candidates: SellerIdCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (key: string, value: SellerIdCandidate) => {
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

export const sellerDashboardRepository = {
  async getListingStats(
    sellerIds: SellerIdCandidate[],
  ): Promise<ListingStatsAggregate> {
    const [result] = await listingsCollection()
      .aggregate<ListingStatsAggregate>([
        {
          $match: {
            sellerId: { $in: sellerIds },
            isDeleted: { $ne: true },
            status: { $ne: "deleted" },
          },
        },
        {
          $addFields: {
            _effectiveStatus: { $ifNull: ["$status", "pending"] },
          },
        },
        {
          $group: {
            _id: null,
            totalListings: { $sum: 1 },
            activeListings: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $in: ["$_effectiveStatus", ["approved", "active"]] },
                      { $ne: ["$isActive", false] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            pendingListings: {
              $sum: {
                $cond: [{ $eq: ["$_effectiveStatus", "pending"] }, 1, 0],
              },
            },
            soldListings: {
              $sum: {
                $cond: [{ $eq: ["$_effectiveStatus", "sold"] }, 1, 0],
              },
            },
          },
        },
      ])
      .toArray();

    return (
      result ?? {
        totalListings: 0,
        activeListings: 0,
        pendingListings: 0,
        soldListings: 0,
      }
    );
  },

  async getOrderStats(
    sellerIds: SellerIdCandidate[],
  ): Promise<OrderStatsAggregate> {
    const [result] = await ordersCollection()
      .aggregate<OrderStatsAggregate>([
        { $match: { sellerId: { $in: sellerIds } } },
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
            _amount: {
              $convert: {
                input: "$amount",
                to: "double",
                onError: 0,
                onNull: 0,
              },
            },
          },
        },
        {
          $group: {
            _id: null,
            totalOrdersReceived: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                      { $ne: ["$_effectivePaymentStatus", "failed"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            totalSalesRevenue: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$_effectivePaymentStatus", "paid"] },
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                    ],
                  },
                  "$_amount",
                  0,
                ],
              },
            },
            pendingShipments: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$_effectivePaymentStatus", "paid"] },
                      {
                        $in: [
                          "$_effectiveStatus",
                          ["confirmed", "processing"],
                        ],
                      },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            completedSales: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      { $eq: ["$_effectivePaymentStatus", "paid"] },
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            pendingPayments: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      {
                        $in: [
                          "$_effectivePaymentStatus",
                          ["unpaid", "pending"],
                        ],
                      },
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                      { $ne: ["$_effectiveStatus", "failed"] },
                    ],
                  },
                  1,
                  0,
                ],
              },
            },
            pendingPaymentsAmount: {
              $sum: {
                $cond: [
                  {
                    $and: [
                      {
                        $in: [
                          "$_effectivePaymentStatus",
                          ["unpaid", "pending"],
                        ],
                      },
                      { $ne: ["$_effectiveStatus", "cancelled"] },
                      { $ne: ["$_effectiveStatus", "failed"] },
                    ],
                  },
                  "$_amount",
                  0,
                ],
              },
            },
          },
        },
      ])
      .toArray();

    return (
      result ?? {
        totalOrdersReceived: 0,
        totalSalesRevenue: 0,
        pendingShipments: 0,
        completedSales: 0,
        pendingPayments: 0,
        pendingPaymentsAmount: 0,
      }
    );
  },

  findRecentListings(sellerIds: SellerIdCandidate[], limit: number) {
    return listingsCollection()
      .find({
        sellerId: { $in: sellerIds },
        isDeleted: { $ne: true },
        status: { $ne: "deleted" },
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
  },

  findRecentOrders(sellerIds: SellerIdCandidate[], limit: number) {
    return ordersCollection()
      .find({
        sellerId: { $in: sellerIds },
        $expr: {
          $and: [
            { $ne: [EFFECTIVE_ORDER_STATUS, "cancelled"] },
            { $ne: [EFFECTIVE_PAYMENT_STATUS, "failed"] },
          ],
        },
      })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
  },

  findRecentPaidOrders(sellerIds: SellerIdCandidate[], limit: number) {
    return ordersCollection()
      .find({
        sellerId: { $in: sellerIds },
        $expr: {
          $and: [
            { $eq: [EFFECTIVE_PAYMENT_STATUS, "paid"] },
            { $ne: [EFFECTIVE_ORDER_STATUS, "cancelled"] },
          ],
        },
      })
      .sort({ paidAt: -1, updatedAt: -1, createdAt: -1, _id: -1 })
      .limit(limit)
      .toArray();
  },

  findListingsByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    if (!candidates.length) return Promise.resolve([] as ListingDocument[]);

    return listingsCollection()
      .find({ _id: { $in: candidates.filter((id): id is ObjectId => id instanceof ObjectId) } })
      .toArray();
  },

  findBuyersByIds(ids: Array<string | ObjectId>) {
    const candidates = buildLookupCandidates(ids);
    if (!candidates.length) return Promise.resolve([] as BuyerDocument[]);

    return usersCollection()
      .find({ _id: { $in: candidates } })
      .toArray();
  },
};
