import type { Request, Response } from "express";
import {
  AdminCategoriesError,
  createAdminCategory,
  deleteAdminCategory,
  getAdminCategory,
  listAdminCategories,
  updateAdminCategory,
  updateAdminCategoryStatus,
} from "./adminCategories.service.js";

function handleError(res: Response, error: unknown) {
  if (error instanceof AdminCategoriesError) {
    return res.status(error.status).json({ message: error.message });
  }
  console.error("Admin categories request failed", error);
  return res
    .status(500)
    .json({ message: "Unable to process admin categories request" });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listCategoriesController(req: Request, res: Response) {
  try {
    const result = await listAdminCategories({
      q: req.query.q,
      status: req.query.status,
      page: req.query.page,
      limit: req.query.limit,
    });
    return res.json({ data: result.items, meta: result.meta });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function getCategoryDetailController(req: Request, res: Response) {
  try {
    const category = await getAdminCategory(readParam(req.params.id));
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function createCategoryController(req: Request, res: Response) {
  try {
    const category = await createAdminCategory(req.body);
    return res.status(201).json({ data: category });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateCategoryController(req: Request, res: Response) {
  try {
    const category = await updateAdminCategory(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function updateCategoryStatusController(
  req: Request,
  res: Response,
) {
  try {
    const category = await updateAdminCategoryStatus(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error);
  }
}

export async function deleteCategoryController(req: Request, res: Response) {
  try {
    const result = await deleteAdminCategory(readParam(req.params.id));
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error);
  }
}
