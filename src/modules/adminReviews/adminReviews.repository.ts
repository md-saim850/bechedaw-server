import { ObjectId, type Document, type Filter } from "mongodb";
import { db } from "../../config/database.js";
import type { ReviewDocument } from "../reviews/review.repository.js";
import type {
  AdminReviewAggregateDocument,
  AdminReviewsQuery,
} from "./adminReviews.types.js";

const reviewsCollection = () =>
  db.collection<AdminReviewAggregateDocument>("reviews");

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

const REVIEW_ENRICHMENT_STAGES: Document[] = [
  {
    $lookup: {
      from: "orders",
      localField: "orderId",
      foreignField: "_id",
      as: "_orderDocs",
    },
  },
  {
    $lookup: {
      from: "listings",
      let: {
        listingId: {
          $ifNull: ["$listingId", { $arrayElemAt: ["$_orderDocs.listingId", 0] }],
        },
      },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$_id", toObjectIdExpression("$$listingId")] },
          },
        },
        {
          $project: {
            title: 1,
            images: 1,
            price: 1,
            condition: 1,
            location: 1,
            status: 1,
            sellerId: 1,
          },
        },
      ],
      as: "_listingDocs",
    },
  },
  {
    $lookup: {
      from: "user",
      let: { reviewerId: "$userId" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$_id", toObjectIdExpression("$$reviewerId")] },
          },
        },
        {
          $project: {
            name: 1,
            email: 1,
            phone: 1,
            image: 1,
            profileImage: 1,
            role: 1,
          },
        },
      ],
      as: "_reviewerDocs",
    },
  },
  {
    $addFields: {
      order: { $arrayElemAt: ["$_orderDocs", 0] },
      listing: { $arrayElemAt: ["$_listingDocs", 0] },
      reviewer: { $arrayElemAt: ["$_reviewerDocs", 0] },
    },
  },
  {
    $addFields: {
      _effectiveSellerId: {
        $ifNull: [
          "$sellerId",
          {
            $ifNull: [
              "$order.sellerId",
              "$listing.sellerId",
            ],
          },
        ],
      },
    },
  },
  {
    $lookup: {
      from: "user",
      let: { sellerId: "$_effectiveSellerId" },
      pipeline: [
        {
          $match: {
            $expr: { $eq: ["$_id", toObjectIdExpression("$$sellerId")] },
          },
        },
        {
          $project: {
            name: 1,
            email: 1,
            phone: 1,
            image: 1,
            profileImage: 1,
            role: 1,
          },
        },
      ],
      as: "_sellerDocs",
    },
  },
  {
    $lookup: {
      from: "sellerApplications",
      let: { sellerId: "$_effectiveSellerId" },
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
        { $limit: 1 },
      ],
      as: "_applicationDocs",
    },
  },
  {
    $addFields: {
      seller: { $arrayElemAt: ["$_sellerDocs", 0] },
      application: { $arrayElemAt: ["$_applicationDocs", 0] },
    },
  },
];

const REVIEW_PROJECTION = {
  _id: 1,
  rating: 1,
  comment: 1,
  status: 1,
  userId: 1,
  orderId: 1,
  listingId: 1,
  sellerId: 1,
  _effectiveSellerId: 1,
  createdAt: 1,
  updatedAt: 1,
  isDeleted: 1,
  deletedAt: 1,
  deletedBy: 1,
  removalReason: 1,
  previousStatus: 1,
  reviewer: 1,
  seller: 1,
  application: 1,
  listing: 1,
  order: 1,
};

function buildSearchMatch(search: string): Document {
  const pattern = escapeRegex(search);
  const idSearch = search.replace(/^#+/, "").trim() || search;
  const idPattern = escapeRegex(idSearch);

  return {
    $match: {
      $or: [
        { comment: { $regex: pattern, $options: "i" } },
        { "reviewer.name": { $regex: pattern, $options: "i" } },
        { "reviewer.email": { $regex: pattern, $options: "i" } },
        { "reviewer.phone": { $regex: pattern, $options: "i" } },
        { "seller.name": { $regex: pattern, $options: "i" } },
        { "seller.email": { $regex: pattern, $options: "i" } },
        { "seller.phone": { $regex: pattern, $options: "i" } },
        { "application.businessName": { $regex: pattern, $options: "i" } },
        { "listing.title": { $regex: pattern, $options: "i" } },
        { "order.orderNumber": { $regex: idPattern, $options: "i" } },
        {
          $expr: {
            $regexMatch: {
              input: { $toString: "$_id" },
              regex: idPattern,
              options: "i",
            },
          },
        },
      ],
    },
  };
}

export const adminReviewsRepository = {
  async findReviews(query: AdminReviewsQuery) {
    const skip = (query.page - 1) * query.limit;
    const pipeline: Document[] = [];

    if (query.rating !== undefined) {
      pipeline.push({ $match: { rating: query.rating } });
    }

    if (query.search) {
      pipeline.push(
        ...REVIEW_ENRICHMENT_STAGES,
        buildSearchMatch(query.search),
        { $sort: query.sort },
        {
          $facet: {
            items: [
              { $skip: skip },
              { $limit: query.limit },
              { $project: REVIEW_PROJECTION },
            ],
            total: [{ $count: "count" }],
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
              ...REVIEW_ENRICHMENT_STAGES,
              { $project: REVIEW_PROJECTION },
            ],
            total: [{ $count: "count" }],
          },
        },
      );
    }

    const [result] = await reviewsCollection()
      .aggregate<{
        items: AdminReviewAggregateDocument[];
        total: Array<{ count: number }>;
      }>(pipeline)
      .toArray();

    return {
      items: result?.items ?? [],
      total: result?.total[0]?.count ?? 0,
    };
  },

  async findReviewById(
    reviewId: ObjectId,
  ): Promise<AdminReviewAggregateDocument | null> {
    const [review] = await reviewsCollection()
      .aggregate<AdminReviewAggregateDocument>([
        { $match: { _id: reviewId } },
        ...REVIEW_ENRICHMENT_STAGES,
        { $project: REVIEW_PROJECTION },
        { $limit: 1 },
      ])
      .toArray();

    return review ?? null;
  },

  findRawById(reviewId: ObjectId) {
    return reviewsCollection().findOne({ _id: reviewId });
  },

  softDeleteReview(
    reviewId: ObjectId,
    actorId: string,
    reason: string,
    previousStatus: string,
    now: Date,
  ) {
    const filter: Filter<ReviewDocument> = {
      _id: reviewId,
      isDeleted: { $ne: true },
      status: { $ne: "removed" },
    };

    return reviewsCollection().findOneAndUpdate(
      filter,
      {
        $set: {
          status: "removed",
          isDeleted: true,
          deletedAt: now,
          deletedBy: actorId,
          removalReason: reason || null,
          previousStatus,
          updatedAt: now,
        },
      },
      { returnDocument: "after" },
    );
  },
};
