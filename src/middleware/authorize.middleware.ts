import type { Request, Response, NextFunction } from "express";
export const allowRoles =
  (...roles: Array<"admin" | "user" | "seller">) =>
  (req: Request, res: Response, next: NextFunction) => {
    if (!req.user)
      return res.status(401).json({ message: "Authentication required" });
    if (!roles.includes(req.user.role))
      return res
        .status(403)
        .json({ message: "You are not allowed to access this resource" });
    if (req.user.role === "seller" && req.user.sellerStatus !== "approved")
      return res.status(403).json({ message: "Seller approval is pending" });
    next();
  };
