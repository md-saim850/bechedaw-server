import { Router, type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { verifyToken } from "../../middleware/auth.middleware.js";
import { allowRoles } from "../../middleware/authorize.middleware.js";
import {
  createApplicationController,
  getApplicationDocumentController,
  getAdminApplicationController,
  getMyApplicationController,
  listAdminApplicationsController,
  reviewApplicationController,
  updateApplicationController,
} from "./sellerApplication.controller.js";

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
});

function uploadDocument(req: Request, res: Response, next: NextFunction) {
  upload.single("document")(req, res, (error: unknown) => {
    if (error instanceof multer.MulterError) {
      const message =
        error.code === "LIMIT_FILE_SIZE"
          ? "Verification document must be 5MB or smaller"
          : error.code === "LIMIT_FILE_COUNT" ||
              error.code === "LIMIT_UNEXPECTED_FILE"
            ? "Invalid verification document upload"
            : "Unable to process verification document";
      return res.status(400).json({ message });
    }
    if (error) {
      return res
        .status(400)
        .json({ message: "Unable to process verification document" });
    }
    return next();
  });
}

const router = Router();

router.get("/me", verifyToken, getMyApplicationController);
router.get("/my-application", verifyToken, getMyApplicationController);

router.get(
  "/documents/:filename",
  verifyToken,
  getApplicationDocumentController,
);

router.get("/", verifyToken, allowRoles("admin"), listAdminApplicationsController);
router.get("/:id", verifyToken, allowRoles("admin"), getAdminApplicationController);

router.patch(
  "/:id/approve",
  verifyToken,
  allowRoles("admin"),
  (req, res) => {
    req.body = { status: "approved" };
    return reviewApplicationController(req, res);
  },
);
router.patch(
  "/:id/reject",
  verifyToken,
  allowRoles("admin"),
  (req, res) => {
    req.body = {
      status: "rejected",
      rejectionReason: (req.body as { rejectionReason?: string } | undefined)
        ?.rejectionReason,
    };
    return reviewApplicationController(req, res);
  },
);

router.post(
  "/",
  verifyToken,
  allowRoles("user"),
  uploadDocument,
  createApplicationController,
);

router.patch(
  "/:id/status",
  verifyToken,
  allowRoles("admin"),
  reviewApplicationController,
);

router.patch(
  "/:id",
  verifyToken,
  allowRoles("user"),
  uploadDocument,
  updateApplicationController,
);

export default router;
