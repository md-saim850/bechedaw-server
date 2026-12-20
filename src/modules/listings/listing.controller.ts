import type { Request, Response } from "express";
import { browseListing, browseListings } from "./listing.service.js";
import { string } from "zod/v4";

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

export const getListing = async(req: Request, res: Response) =>{
  try{
    const result = await browseListing(req.params.id);

    res.json({
      data: result,
      meta: { page: result.page, limit: result.limit },
    });

  }catch(e){
    console.error(e);
    res.status(500).json({ message: "Unable to load listings" });

  }
}
