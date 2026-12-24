import type { Request, Response } from "express";
import {
  AdminTransactionsError,
  getAdminTransaction,
  listAdminTransactions,
} from "./adminTransactions.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminTransactionsError) {
    return res.status(error.status).json({ message: error.message });
  }

  console.error("Admin transactions request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin transactions request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listTransactionsController(req: Request, res: Response) {
  try {
    const result = await listAdminTransactions(
      req.query as Record<string, unknown>,
    );
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getTransactionDetailController(
  req: Request,
  res: Response,
) {
  try {
    const transaction = await getAdminTransaction(readParam(req.params.id));
    return res.json({ data: transaction });
  } catch (error) {
    return handleError(res, error);
  }
}
