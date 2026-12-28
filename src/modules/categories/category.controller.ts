import type { Request, Response } from "express";
import {
  CategoryError,
  createCategory,
  deleteCategory,
  getPublicCategoryById,
  getPublicCategoryBySlug,
  isDatabaseUnavailableError,
  listPublicCategories,
  updateCategory,
  updateCategoryStatus,
} from "./category.service.js";

function handleError(res: Response, error: unknown, action: string) {
  if (error instanceof CategoryError) {
    return res.status(error.status).json({ message: error.message });
  }
  if (isDatabaseUnavailableError(error)) {
    console.error(`Category database unavailable while trying to ${action}`, error);
    return res
      .status(503)
      .json({ message: "Category service is temporarily unavailable" });
  }
  console.error(`Unable to ${action}`, error);
  return res.status(500).json({ message: `Unable to ${action}` });
}

function readParam(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0] ?? "";
  return value ?? "";
}

export async function listCategoriesController(_req: Request, res: Response) {
  try {
    const items = await listPublicCategories();
    return res.json({ data: items });
  } catch (error) {
    return handleError(res, error, "load categories");
  }
}

export async function getCategoryController(req: Request, res: Response) {
  try {
    const category = await getPublicCategoryById(readParam(req.params.id));
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error, "load category");
  }
}

export async function getCategoryBySlugController(req: Request, res: Response) {
  try {
    const category = await getPublicCategoryBySlug(
      readParam(req.params.slug),
    );
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error, "load category");
  }
}

export async function createCategoryController(req: Request, res: Response) {
  try {
    const category = await createCategory(req.body);
    return res.status(201).json({ data: category });
  } catch (error) {
    return handleError(res, error, "create category");
  }
}

export async function updateCategoryController(req: Request, res: Response) {
  try {
    const category = await updateCategory(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error, "update category");
  }
}

export async function updateCategoryStatusController(
  req: Request,
  res: Response,
) {
  try {
    const category = await updateCategoryStatus(
      readParam(req.params.id),
      req.body,
    );
    return res.json({ data: category });
  } catch (error) {
    return handleError(res, error, "update category status");
  }
}

export async function deleteCategoryController(req: Request, res: Response) {
  try {
    const result = await deleteCategory(readParam(req.params.id));
    return res.json({ data: result });
  } catch (error) {
    return handleError(res, error, "delete category");
  }
}
