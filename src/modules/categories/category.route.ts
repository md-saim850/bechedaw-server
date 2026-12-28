import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createCategoryController,
  deleteCategoryController,
  getCategoryBySlugController,
  getCategoryController,
  listCategoriesController,
  updateCategoryController,
  updateCategoryStatusController,
} from "./category.controller.js";

const router = Router();

router.get("/", listCategoriesController);
router.get("/slug/:slug", getCategoryBySlugController);
router.get("/:id", getCategoryController);

router.post(
  "/",
  verifyToken,
  allowRoles("admin"),
  createCategoryController,
);

router.patch(
  "/:id/status",
  verifyToken,
  allowRoles("admin"),
  updateCategoryStatusController,
);

router
  .route("/:id")
  .all(verifyToken, allowRoles("admin"))
  .patch(updateCategoryController)
  .delete(deleteCategoryController);

export default router;
