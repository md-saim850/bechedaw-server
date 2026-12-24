import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  getUserDetailController,
  getUserOrdersController,
  listUsersController,
  promoteUserController,
  updateUserBanController,
} from "./adminUsers.controller.js";

const router = Router();

router.get("/", verifyToken, allowRoles("admin"), listUsersController);

router.get("/:id", verifyToken, allowRoles("admin"), getUserDetailController);

router.get(
  "/:id/orders",
  verifyToken,
  allowRoles("admin"),
  getUserOrdersController,
);

router.patch(
  "/:id/ban",
  verifyToken,
  allowRoles("admin"),
  updateUserBanController,
);

router.patch(
  "/:id/promote",
  verifyToken,
  allowRoles("admin"),
  promoteUserController,
);

export default router;
