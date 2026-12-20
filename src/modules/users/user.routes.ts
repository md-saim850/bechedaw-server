import { Router } from "express";
import { verifyToken } from "../../middleware/auth.middleware.js";
import {
  getMyProfileController,
  updateMyProfileController,
} from "./users.controller.js";

const router = Router();

router.get("/me", verifyToken, getMyProfileController);

router.patch("/me", verifyToken, updateMyProfileController);

export default router;
