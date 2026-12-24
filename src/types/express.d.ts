declare global {
  namespace Express {
    interface Request {
      user?: {
        id: string;
        email: string;
        name?: string;
        role: "admin" | "user" | "seller";
        sellerStatus?: "pending" | "approved" | "rejected" | "suspended";
        isBanned?: boolean;
      };
    }
  }
}
export {};
