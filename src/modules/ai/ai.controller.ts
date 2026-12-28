import type { Request, Response } from "express";
import { chatWithAssistant } from "./ai.service.js";
import { AiError, parseChatRequest } from "./ai.validation.js";

export async function chat(req: Request, res: Response) {
  try {
    const input = parseChatRequest(req.body);
    const result = await chatWithAssistant(input);

    return res.json({
      success: true,
      message: result.reply,
      data: {
        reply: result.reply,
        message: result.reply,
        products: result.products,
      },
    });
  } catch (error) {
    if (error instanceof AiError) {
      return res
        .status(error.status)
        .json({ success: false, message: error.message });
    }

    console.error(
      "Unexpected AI chat error:",
      error instanceof Error ? error.message : "Unknown error",
    );
    return res.status(500).json({
      success: false,
      message: "Unable to process your request right now. Please try again.",
    });
  }
}
