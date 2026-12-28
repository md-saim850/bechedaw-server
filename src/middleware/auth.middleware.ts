import type { Request, Response, NextFunction } from "express";
import { createRemoteJWKSet, jwtVerify } from "jose";
import { ObjectId } from "mongodb";
import { env } from "../config/env.js";
import { db } from "../config/database.js";
const authOrigin = new URL(env.BETTER_AUTH_URL).origin;
const jwks = createRemoteJWKSet(
  new URL(`${authOrigin}/api/auth/jwks`),
);
export async function verifyToken(
  req: Request,
  res: Response,
  next: NextFunction,
) {
  try {
    const header = req.headers.authorization;
    const token = header?.startsWith("Bearer ") ? header.slice(7) : undefined;
    if (!token) return res.status(401).json({ message: "Please log in first" });
    const { payload } = await jwtVerify(token, jwks, {
      issuer: authOrigin,
      audience: authOrigin,
      algorithms: ["EdDSA"],
    });
    const userId = String(payload.sub || "");
    if (!ObjectId.isValid(userId))
      return res.status(401).json({ message: "Invalid user token" });
    const user = await db
      .collection("user")
      .findOne({ _id: new ObjectId(userId) });
    if (!user || user.isBanned)
      return res.status(401).json({ message: "Account unavailable" });
    const role = user.role;
    if (!["admin", "user", "seller"].includes(role))
      return res.status(403).json({ message: "Invalid account role" });
    req.user = {
      id: String(user._id),
      email: String(user.email),
      name: String(user.name || ""),
      role: role as "admin" | "user" | "seller",
      sellerStatus: user.sellerStatus as
        | "pending"
        | "approved"
        | "rejected"
        | "suspended"
        | undefined,
      isBanned: Boolean(user.isBanned),
    };
    next();
  } catch (error) {
    console.error("Token verification failed", error);
    return res.status(401).json({ message: "Invalid or expired token" });
  }
}
