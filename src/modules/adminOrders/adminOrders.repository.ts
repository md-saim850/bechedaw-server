import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type {
  AdminOrderAggregateDocument,
  AdminOrderDocument,
  AdminOrderListingDocument,
  AdminOrderPaymentDocument,
  AdminOrderRefundUpdateFields,
  AdminOrdersQuery,
  AdminOrderSellerApplicationDocument,
  AdminOrderUserDocument,
} from "./adminOrders.types.js";

const ordersCollection = () => db.collection<AdminOrderDocument>("orders");
const usersCollection = () =>
  db.collection<AdminOrderUserDocument>("user");
const applicationsCollection = () =>
  db.collection<AdminOrderSellerApplicationDocument>("sellerApplications");
const listingsCollection = () =>
  db.collection<AdminOrderListingDocument>("listings");
const paymentsCollection = () =>
  db.collection<AdminOrderPaymentDocument>("payments");

const EFFECTIVE_ORDER_STATUS = {
  $let: {
    vars: {
      status: { $trim: { input: { $ifNull: ["$status", ""] } } },
      orderStatus: { $trim: { input: { $ifNull: ["$orderStatus", ""] } } },
    },
    in: {
      $toLower: {
        $cond: [
          { $gt: [{ $strLenCP: "$$status" }, 0] },
          "$$status",
          {
            $cond: [
              { $gt: [{ $strLenCP: "$$orderStatus" }, 0] },
              "$$orderStatus",
              "pending",
            ],
          },
        ],
      },
    },
  },
};

const EFFECTIVE_PAYMENT_STATUS = {
  $let: {
    vars: {
      paymentStatus: { $trim: { input: { $ifNull: ["$paymentStatus", ""] } } },
    },
    in: {
      $toLower: {
        $cond: [
          { $gt: [{ $strLenCP: "$$paymentStatus" }, 0] },
          "$$paymentStatus",
          "unpaid",
        ],
      },
    },
  },
};

const ORDER_PROJECTION = {
  _id: 1,
  orderNumber: 1,
  buyerId: 1,
  sellerId: 1,
  listingId: 1,
  amount: 1,
  quantity: 1,
  status: 1,
  orderStatus: 1,
  paymentStatus: 1,
  shippingAddress: 1,
  stripeSessionId: 1,
  listingSnapshot: 1,
  paidAt: 1,
  shippedAt: 1,
  deliveredAt: 1,
  cancelledAt: 1,
  createdAt: 1,
  updatedAt: 1,
  refundRequested: 1,
  refundStatus: 1,
  refundRequestedAt: 1,
  refundReason: 1,
  refundAmount: 1,
  refundedAt: 1,
  refundedBy: 1,
  _effectiveOrderStatus: 1,
  _effectivePaymentStatus: 1,
  buyer: 1,
  seller: 1,
  application: 1,
  listing: 1,
  payment: 1,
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

function buildUserLookup(idExpression: string, asField: string): Document {
  return {
    $lookup: {
      from: "user",
      let: { profileId: idExpression },
      pipeline: [
        {
          $match: {
            $expr: {
              $eq: ["$_id", toObjectIdExpression("$$profileId")],
            },
          },
        },
        {
          $project: {
            name: 1,
            email: 1,
            phone: 1,
            image: 1,
            profileImage: 1,
            address: 1,
          },
        },
      ],
      as: asField,
    },
  };
}

function buildListingLookup(): Document {
  return {
    $lookup: {
      from: "listings",
      let: { listingId: "$listingId" },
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
            price: 1,
            categoryId: 1,
            condition: 1,
            location: 1,
            sellerId: 1,
            status: 1,
          },
        },
      ],
      as: "_listingDocs",
    },
  };
}

function buildSellerApplicationLookup(): Document {
  return {
    $lookup: {
      from: "sellerApplications",
      let: { sellerId: "$sellerId" },
      pipeline: [
        {
          $match: {
            $expr: {
              $and: [
                { $ne: [{ $ifNull: ["$$sellerId", ""] }, ""] },
                {
                  $eq: [
                    {
                      $convert: {
                        input: "$userId",
                        to: "string",
                        onError: null,
                        onNull: null,
                      },
                    },
                    {
                      $convert: {
                        input: "$$sellerId",
                        to: "string",
                        onError: null,
                        onNull: null,
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        { $project: { businessName: 1 } },
      ],
      as: "_applicationDocs",
    },
  };
}

function buildPaymentLookup(): Document {
  return {
    $lookup: {
      from: "payments",
      let: { orderId: "$_id", orderIdString: { $toString: "$_id" } },
      pipeline: [
        {
          $match: {
            $expr: {
              $or: [
                { $eq: ["$orderId", "$$orderId"] },
                {
                  $eq: [
                    {
                      $convert: {
                        input: "$orderId",
                        to: "string",
                        onError: null,
                        onNull: null,
                      },
                    },
                    "$$orderIdString",
                  ],
                },
              ],
            },
          },
        },
        { $sort: { updatedAt: -1, createdAt: -1, _id: -1 } },
        { $limit: 1 },
      ],
      as: "_paymentDocs",
    },
  };
}

const ORDER_ENRICHMENT_STAGES: Document[] = [
  buildUserLookup("$buyerId", "_buyerDocs"),
  buildUserLookup("$sellerId", "_sellerDocs"),
  buildSellerApplicationLookup(),
  buildListingLookup(),
  buildPaymentLookup(),
  {
    $addFields: {
      buyer: { $arrayElemAt: ["$_buyerDocs", 0] },
      seller: { $arrayElemAt: ["$_sellerDocs", 0] },
      application: { $arrayElemAt: ["$_applicationDocs", 0] },
      listing: { $arrayElemAt: ["$_listingDocs", 0] },
      payment: { $arrayElemAt: ["$_paymentDocs", 0] },
    },
  },
];

function buildOrderMatch(query: AdminOrdersQuery): Filter<Document> {
  const match: Filter<Document> = {};
  if (query.dateFrom || query.dateTo) {
    const createdAt: Record<string, Date> = {};
    if (query.dateFrom) createdAt.$gte = query.dateFrom;
    if (query.dateTo) createdAt.$lt = query.dateTo;
    match.createdAt = createdAt;
  }
  return match;
}

function buildSearchMatch(search: string): Document {
  const pattern = escapeRegex(search);
  const idSearch = search.replace(/^#+/, "").trim() || search;
  const idPattern = escapeRegex(idSearch);

  return {
    $match: {
      $or: [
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
        { "buyer.name": { $regex: pattern, $options: "i" } },
        { "buyer.email": { $regex: pattern, $options: "i" } },
        { "buyer.phone": { $regex: pattern, $options: "i" } },
        { "seller.name": { $regex: pattern, $options: "i" } },
        { "seller.email": { $regex: pattern, $options: "i" } },
        { "seller.phone": { $regex: pattern, $options: "i" } },
        { "application.businessName": { $regex: pattern, $options: "i" } },
        { "listingSnapshot.title": { $regex: pattern, $options: "i" } },
        { "listing.title": { $regex: pattern, $options: "i" } },
      ],
    },
  };
}

export const adminOrdersRepository = {
  async findOrders(query: AdminOrdersQuery) {
    const skip = (query.page - 1) * query.limit;
    const pipeline: Document[] = [
      { $match: buildOrderMatch(query) },
      {
        $addFields: {
          _effectiveOrderStatus: EFFECTIVE_ORDER_STATUS,
          _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
        },
      },
    ];

    if (query.orderStatus) {
      pipeline.push({
        $match: { _effectiveOrderStatus: query.orderStatus },
      });
    }
    if (query.paymentStatus) {
      pipeline.push({
        $match: { _effectivePaymentStatus: query.paymentStatus },
      });
    }

    pipeline.push(...ORDER_ENRICHMENT_STAGES);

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
            { $project: ORDER_PROJECTION },
          ],
          total: [{ $count: "count" }],
        },
      },
    );

    const [result] = await ordersCollection()
      .aggregate<{
        items: AdminOrderAggregateDocument[];
        total: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  async findOrderById(
    orderId: ObjectId,
  ): Promise<AdminOrderAggregateDocument | null> {
    const [order] = await ordersCollection()
      .aggregate<AdminOrderAggregateDocument>([
        { $match: { _id: orderId } },
        {
          $addFields: {
            _effectiveOrderStatus: EFFECTIVE_ORDER_STATUS,
            _effectivePaymentStatus: EFFECTIVE_PAYMENT_STATUS,
          },
        },
        ...ORDER_ENRICHMENT_STAGES,
        { $project: ORDER_PROJECTION },
        { $limit: 1 },
      ])
      .toArray();

    return order ?? null;
  },

  refundOrder(orderId: ObjectId, fields: AdminOrderRefundUpdateFields) {
    return ordersCollection().findOneAndUpdate(
      {
        _id: orderId,
        $expr: { $eq: [EFFECTIVE_PAYMENT_STATUS, "paid"] },
        refundStatus: { $ne: "processed" },
      },
      { $set: fields },
      { returnDocument: "after" },
    );
  },

  async updatePaymentRefund(
    orderId: ObjectId,
    fields: {
      refundAmount: number;
      refundReason: string;
      refundedAt: Date;
      refundedBy: string;
      updatedAt: Date;
    },
  ) {
    return paymentsCollection().updateMany(
      {
        $or: [{ orderId }, { orderId: orderId.toHexString() }],
      },
      {
        $set: {
          status: "refunded",
          refundStatus: "processed",
          refundAmount: fields.refundAmount,
          refundReason: fields.refundReason,
          refundedAt: fields.refundedAt,
          refundedBy: fields.refundedBy,
          updatedAt: fields.updatedAt,
        },
      },
    );
  },
};
