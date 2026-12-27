import { ObjectId, type Document } from "mongodb";
import { db } from "../../config/database.js";
import type {
  AdminTransactionAggregateDocument,
  AdminTransactionPaymentDocument,
  AdminTransactionStatsAggregate,
  AdminTransactionsQuery,
} from "./adminTransactions.types.js";

const paymentsCollection = () =>
  db.collection<AdminTransactionPaymentDocument>("payments");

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
            status: 1,
            orderStatus: 1,
            paymentStatus: 1,
            listingSnapshot: 1,
            createdAt: 1,
            paidAt: 1,
          },
        },
      ],
      as: "_orderDocs",
    },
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
          },
        },
      ],
      as: asField,
    },
  };
}

function buildSellerApplicationLookup(): Document {
  return {
    $lookup: {
      from: "sellerApplications",
      let: { sellerId: "$order.sellerId" },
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

const TRANSACTION_ENRICHMENT_STAGES: Document[] = [
  buildOrderLookup(),
  {
    $addFields: {
      order: { $arrayElemAt: ["$_orderDocs", 0] },
    },
  },
  buildUserLookup("$order.buyerId", "_buyerDocs"),
  buildUserLookup("$order.sellerId", "_sellerDocs"),
  buildSellerApplicationLookup(),
  {
    $addFields: {
      buyer: { $arrayElemAt: ["$_buyerDocs", 0] },
      seller: { $arrayElemAt: ["$_sellerDocs", 0] },
      application: { $arrayElemAt: ["$_applicationDocs", 0] },
    },
  },
];

/**
 * Explicit allow-list projection. Gateway payloads, payment intent details and
 * checkout session identifiers are deliberately excluded.
 */
const TRANSACTION_PROJECTION = {
  _id: 1,
  transactionId: 1,
  orderId: 1,
  amount: "$_amount",
  paymentMethod: 1,
  method: 1,
  paymentStatus: "$_effectiveStatus",
  transactionDate: "$_transactionDate",
  createdAt: 1,
  updatedAt: 1,
  order: 1,
  buyer: 1,
  seller: 1,
  application: 1,
};

function buildBaseMatch(query: AdminTransactionsQuery): Document {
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
        { "buyer.name": { $regex: pattern, $options: "i" } },
        { "buyer.email": { $regex: pattern, $options: "i" } },
        { "seller.name": { $regex: pattern, $options: "i" } },
        { "seller.email": { $regex: pattern, $options: "i" } },
        { "application.businessName": { $regex: pattern, $options: "i" } },
        { "order.listingSnapshot.title": { $regex: pattern, $options: "i" } },
      ],
    },
  };
}

export const adminTransactionsRepository = {
  async findTransactions(query: AdminTransactionsQuery): Promise<{
    items: AdminTransactionAggregateDocument[];
    total: number;
    stats: Required<Omit<AdminTransactionStatsAggregate, "_id">>;
  }> {
    const skip = (query.page - 1) * query.limit;
    const pipeline: Document[] = [
      {
        $addFields: {
          _effectiveStatus: EFFECTIVE_PAYMENT_STATUS,
          _transactionDate: TRANSACTION_DATE_EXPRESSION,
          _amount: AMOUNT_EXPRESSION,
        },
      },
    ];

    const baseMatch = buildBaseMatch(query);
    if (Object.keys(baseMatch).length > 0) {
      pipeline.push({ $match: baseMatch });
    }

    const statsStage = {
      $group: {
        _id: null,
        totalTransactions: { $sum: 1 },
        paidTransactions: {
          $sum: {
            $cond: [{ $eq: ["$_effectiveStatus", "paid"] }, 1, 0],
          },
        },
        pendingTransactions: {
          $sum: {
            $cond: [
              { $in: ["$_effectiveStatus", ["pending", "unpaid"]] },
              1,
              0,
            ],
          },
        },
        refundedTransactions: {
          $sum: {
            $cond: [{ $eq: ["$_effectiveStatus", "refunded"] }, 1, 0],
          },
        },
        failedTransactions: {
          $sum: {
            $cond: [{ $eq: ["$_effectiveStatus", "failed"] }, 1, 0],
          },
        },
        collectedRevenue: {
          $sum: {
            $cond: [{ $eq: ["$_effectiveStatus", "paid"] }, "$_amount", 0],
          },
        },
      },
    };

    if (query.search) {
      pipeline.push(
        ...TRANSACTION_ENRICHMENT_STAGES,
        buildSearchMatch(query.search),
        { $sort: query.sort },
        {
          $facet: {
            items: [
              { $skip: skip },
              { $limit: query.limit },
              { $project: TRANSACTION_PROJECTION },
            ],
            total: [{ $count: "count" }],
            stats: [statsStage],
          },
        },
      );
    } else {
      pipeline.push(
        { $sort: query.sort },
        {
          $facet: {
            items: [
              { $skip: skip },
              { $limit: query.limit },
              ...TRANSACTION_ENRICHMENT_STAGES,
              { $project: TRANSACTION_PROJECTION },
            ],
            total: [{ $count: "count" }],
            stats: [statsStage],
          },
        },
      );
    }

    const [result] = await paymentsCollection()
      .aggregate<{
        items: AdminTransactionAggregateDocument[];
        total: Array<{ count: number }>;
        stats: AdminTransactionStatsAggregate[];
      }>(pipeline)
      .toArray();

    const stats = result?.stats[0];

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
      stats: {
        totalTransactions: Number(stats?.totalTransactions) || 0,
        paidTransactions: Number(stats?.paidTransactions) || 0,
        pendingTransactions: Number(stats?.pendingTransactions) || 0,
        refundedTransactions: Number(stats?.refundedTransactions) || 0,
        failedTransactions: Number(stats?.failedTransactions) || 0,
        collectedRevenue: Number(stats?.collectedRevenue) || 0,
      },
    };
  },

  async findTransactionById(
    transactionId: ObjectId,
  ): Promise<AdminTransactionAggregateDocument | null> {
    const [transaction] = await paymentsCollection()
      .aggregate<AdminTransactionAggregateDocument>([
        { $match: { _id: transactionId } },
        {
          $addFields: {
            _effectiveStatus: EFFECTIVE_PAYMENT_STATUS,
            _transactionDate: TRANSACTION_DATE_EXPRESSION,
            _amount: AMOUNT_EXPRESSION,
          },
        },
        ...TRANSACTION_ENRICHMENT_STAGES,
        { $project: TRANSACTION_PROJECTION },
        { $limit: 1 },
      ])
      .toArray();

    return transaction ?? null;
  },
};
