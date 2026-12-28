import type { AssistantTurn } from "./ai.types.js";

export const MAX_MESSAGE_LENGTH = 1000;
export const MAX_HISTORY_MESSAGES = 20;
export const MAX_HISTORY_CONTENT_LENGTH = 2000;

export class AiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "AiError";
    this.status = status;
  }
}

export interface ParsedChatRequest {
  message: string;
  history: AssistantTurn[];
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseChatRequest(body: unknown): ParsedChatRequest {
  if (!isPlainObject(body)) {
    throw new AiError(400, "Invalid request body");
  }

  if (typeof body.message !== "string") {
    throw new AiError(400, "Message is required");
  }

  const message = body.message.trim();
  if (!message) {
    throw new AiError(400, "Message cannot be empty");
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    throw new AiError(
      400,
      `Message must be ${MAX_MESSAGE_LENGTH} characters or fewer`,
    );
  }

  const rawHistory = body.history;
  if (rawHistory !== undefined && !Array.isArray(rawHistory)) {
    throw new AiError(400, "Invalid conversation history");
  }
  if (Array.isArray(rawHistory) && rawHistory.length > MAX_HISTORY_MESSAGES) {
    throw new AiError(
      400,
      `Conversation history must contain at most ${MAX_HISTORY_MESSAGES} messages`,
    );
  }

  const history: AssistantTurn[] = [];
  if (Array.isArray(rawHistory)) {
    for (const entry of rawHistory) {
      if (!isPlainObject(entry)) {
        throw new AiError(400, "Invalid conversation history");
      }

      const role = entry.role;
      const content = entry.content;
      if (
        (role !== "user" && role !== "assistant") ||
        typeof content !== "string" ||
        content.length > MAX_HISTORY_CONTENT_LENGTH
      ) {
        throw new AiError(400, "Invalid conversation history");
      }

      const trimmed = content.trim();
      if (!trimmed) {
        throw new AiError(400, "Invalid conversation history");
      }

      history.push({ role, content: trimmed });
    }
  }

  // The frontend sends the current user message as the final history entry too.
  const lastTurn = history[history.length - 1];
  if (lastTurn && lastTurn.role === "user" && lastTurn.content === message) {
    history.pop();
  }

  return { message, history };
}
