import type { IncomingMessage, ServerResponse } from "node:http";
import app from "../src/app.js";
import { connectDatabase } from "../src/config/database.js";

type DbState = {
  promise: Promise<void> | null;
};

const globalForDb = globalThis as typeof globalThis & {
  __bechedawDbState?: DbState;
};

const dbState: DbState = globalForDb.__bechedawDbState ?? { promise: null };
globalForDb.__bechedawDbState = dbState;

async function ensureDatabaseConnection(): Promise<void> {
  if (!dbState.promise) {
    dbState.promise = connectDatabase().catch((error: unknown) => {
      // Allow the next request to retry after a transient connection failure.
      dbState.promise = null;
      throw error;
    });
  }

  await dbState.promise;
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<void> {
  try {
    await ensureDatabaseConnection();
  } catch (error) {
    console.error("Database connection failed:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ message: "Database connection failed" }));
    return;
  }

  app(req, res as unknown as Parameters<typeof app>[1]);
}

