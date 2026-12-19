import type { Request, Response } from "express";
import { browseListings } from "./listing.service.js";

export async function getListings(req: Request, res: Response) {
  try {
    const result = await browseListings(req.query as Record<string, unknown>);
    res.json({
      data: result.items,
      meta: { page: result.page, limit: result.limit },
    });
  } catch (e) {
    console.error(e);
    res.status(500).json({ message: "Unable to load listings" });
  }
}
