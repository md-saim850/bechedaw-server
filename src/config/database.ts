import { MongoClient } from "mongodb";
import { env } from "./env.js";
const globalForMongo = globalThis as typeof globalThis & {
  _mongoClient?: MongoClient;
};
export const mongoClient =
  globalForMongo._mongoClient ?? new MongoClient(env.MONGODB_URI);
if (process.env.NODE_ENV !== "production")
  globalForMongo._mongoClient = mongoClient;
export const db = mongoClient.db(env.DB_NAME);
export async function connectDatabase() {
  await mongoClient.connect();
  await db.command({ ping: 1 });
  console.log(`MongoDB connected: ${env.DB_NAME}`);
}
