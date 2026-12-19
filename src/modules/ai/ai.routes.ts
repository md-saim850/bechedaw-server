import { Router } from "express";
const router = Router();
router.post("/chat", async (req, res) => {
  if (!process.env.GEMINI_API_KEY)
    return res.status(503).json({ message: "AI assistant is not configured" });
  return res
    .status(501)
    .json({
      message:
        "Connect Gemini grounding to approved listing search in the AI implementation phase",
    });
});
export default router;
