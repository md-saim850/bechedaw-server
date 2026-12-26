import type { ClientSession } from "mongodb";
import { mongoClient } from "../../config/database.js";

const TRANSACTION_UNSUPPORTED_CODES = new Set([20, 263]);
let transactionsSupported: boolean | null = null;

function isTransactionUnsupportedError(error: unknown): boolean {
  if (error && typeof error === "object") {
    const code =
      "code" in error ? (error as { code?: unknown }).code : undefined;
    if (typeof code === "number" && TRANSACTION_UNSUPPORTED_CODES.has(code)) {
      return true;
    }
  }
  const message = error instanceof Error ? error.message : "";
  return /transaction numbers are only allowed|transactions are not supported|not a replica set/i.test(
    message,
  );
}

/**
 * Runs a webhook state transition inside a MongoDB transaction when the
 * deployment supports it (replica set / sharded cluster). Standalone MongoDB
 * deployments fall back to running the same operation without a transaction.
 */
export async function runPaymentTransaction<T>(
  operation: (session?: ClientSession) => Promise<T>,
): Promise<T> {
  if (transactionsSupported === false) {
    return operation(undefined);
  }

  const session = mongoClient.startSession();
  try {
    const result = await session.withTransaction(
      async () => operation(session),
      {
        readConcern: { level: "snapshot" },
        writeConcern: { w: "majority" },
      },
    );
    transactionsSupported = true;
    return result;
  } catch (error) {
    if (transactionsSupported !== true && isTransactionUnsupportedError(error)) {
      transactionsSupported = false;
      return operation(undefined);
    }
    throw error;
  } finally {
    await session.endSession().catch(() => undefined);
  }
}
