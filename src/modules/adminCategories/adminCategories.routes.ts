import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createCategoryController,
  deleteCategoryController,
  getCategoryDetailController,
  listCategoriesController,
  updateCategoryController,
  updateCategoryStatusController,
} from "./adminCategories.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listCategoriesController);

router.post("/", verifyToken, allowRoles("admin"), createCategoryController);

router.patch(
  "/:id/status",
  verifyToken,
  allowRoles("admin"),
  updateCategoryStatusController,
);

router
  .route("/:id")
  .all(verifyToken, allowRoles("admin"))
  .get(getCategoryDetailController)
  .patch(updateCategoryController)
  .put(updateCategoryController)
  .delete(deleteCategoryController);

export default router;
