import { ObjectId } from "mongodb";
import { db } from "../../config/database.js";

export type ReviewDocument = {
  _id?: ObjectId;
  userId: ObjectId;
  orderId: ObjectId;
  listingId: ObjectId | null;
  sellerId?: string;
  rating: number;
  comment: string;
  status: string;
  isDeleted?: boolean;
  deletedAt?: Date | string;
  deletedBy?: string;
  removalReason?: string | null;
  previousStatus?: string;
  createdAt: Date;
  updatedAt: Date;
};

export type ReviewOrderDocument = {
  _id: ObjectId;
  buyerId?: string | ObjectId;
  sellerId?: string | ObjectId;
  listingId?: ObjectId | string;
  amount?: number;
  status?: string;
  orderStatus?: string;
  orderNumber?: string;
  paymentStatus?: string;
  createdAt?: Date | string;
};

export type ReviewListingDocument = {
  _id: ObjectId;
  title: string;
  images?: string[];
  price?: number;
  condition?: string;
  location?: string;
  status?: string;
};

const reviewsCollection = () => db.collection<ReviewDocument>("reviews");
const ordersCollection = () => db.collection<ReviewOrderDocument>("orders");
const listingsCollection = () =>
  db.collection<ReviewListingDocument>("listings");

let indexesPromise: Promise<string[]> | null = null;

export const reviewRepository = {
  ensureIndexes() {
    if (!indexesPromise) {
      indexesPromise = Promise.all([
        reviewsCollection().createIndex(
          { userId: 1, orderId: 1 },
          { unique: true, name: "review_user_order_unique" },
        ),
        reviewsCollection().createIndex(
          { userId: 1, createdAt: -1 },
          { name: "review_user_created" },
        ),
      ]).catch((error: unknown) => {
        indexesPromise = null;
        throw error;
      });
    }
    return indexesPromise;
  },

  findByUser(userId: ObjectId) {
    return reviewsCollection()
      .find({ userId })
      .sort({ createdAt: -1 })
      .toArray();
  },

  findOne(userId: ObjectId, orderId: ObjectId) {
    return reviewsCollection().findOne({ userId, orderId });
  },

  async insert(document: ReviewDocument) {
    const result = await reviewsCollection().insertOne(document);
    return { ...document, _id: result.insertedId };
  },

  findOrderById(orderId: ObjectId) {
    return ordersCollection().findOne({ _id: orderId });
  },

  findOrdersByIds(orderIds: ObjectId[]) {
    if (!orderIds.length) return Promise.resolve([] as ReviewOrderDocument[]);
    return ordersCollection()
      .find({ _id: { $in: orderIds } })
      .toArray();
  },

  findListingsByIds(listingIds: ObjectId[]) {
    if (!listingIds.length)
      return Promise.resolve([] as ReviewListingDocument[]);
    return listingsCollection()
      .find({ _id: { $in: listingIds } })
      .toArray();
  },
};
