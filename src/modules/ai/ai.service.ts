import {
  FunctionCallingConfigMode,
  GoogleGenAI,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type GenerateContentResponse,
} from "@google/genai";
import { env } from "../../config/env.js";
import {
  browseListings,
  getPublicCategories,
} from "../listings/listing.service.js";
import type {
  AiChatResult,
  AssistantProduct,
  AssistantTurn,
} from "./ai.types.js";
import { AiError, type ParsedChatRequest } from "./ai.validation.js";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";
const MAX_MODEL_CALLS = 4;
const MAX_PRODUCTS = 8;
const MAX_TOOL_LIMIT = 8;
const ALLOWED_CONDITIONS = new Set(["new", "like-new", "used", "refurbished"]);

const SEARCH_LISTINGS_DECLARATION: FunctionDeclaration = {
  name: "search_listings",
  description:
    "Search approved, active listings on Bechedaw. Use this for every request about products, prices, availability, categories, budgets, comparisons, or recommendations.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      query: {
        type: Type.STRING,
        description:
          "Keywords to match in listing title or description, e.g. 'smartphone' or 'laptop'.",
      },
      category: {
        type: Type.STRING,
        description:
          "Category name, slug, or id from the available categories list.",
      },
      condition: {
        type: Type.STRING,
        format: "enum",
        enum: ["new", "like-new", "used", "refurbished"],
        description: "Optional desired item condition.",
      },
      location: {
        type: Type.STRING,
        description: "Optional location text to match against listing location.",
      },
      minPrice: {
        type: Type.NUMBER,
        description: "Minimum price in Bangladeshi Taka (BDT).",
      },
      maxPrice: {
        type: Type.NUMBER,
        description: "Maximum price in Bangladeshi Taka (BDT).",
      },
      limit: {
        type: Type.INTEGER,
        description: "Number of listings to return, between 1 and 8.",
      },
    },
  },
};

let cachedClient: { apiKey: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI {
  const apiKey = env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new AiError(
      503,
      "AI assistant is not configured. Please add GEMINI_API_KEY on the server.",
    );
  }

  if (!cachedClient || cachedClient.apiKey !== apiKey) {
    cachedClient = { apiKey, client: new GoogleGenAI({ apiKey }) };
  }

  return cachedClient.client;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readOptionalPrice(value: unknown): number | undefined {
  const parsed =
    typeof value === "number"
      ? value
      : typeof value === "string" && value.trim()
        ? Number(value)
        : NaN;
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

function readToolLimit(value: unknown): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 5;
  return Math.min(MAX_TOOL_LIMIT, Math.max(1, Math.floor(parsed)));
}

function buildSystemInstruction(categories: string[]): string {
  const categoryText =
    categories.length > 0 ? categories.join(", ") : "No active categories";

  return `You are Bechedaw Assistant, the shopping assistant for Bechedaw, a second-hand marketplace in Bangladesh.

Your responsibilities:
- Help users discover products, understand product categories, compare products, and find items within their budget.
- Answer questions about product listings using only real data returned by the search_listings tool.
- Explain how Bechedaw works: browsing listings, creating an account, wishlists, seller applications and admin approval, listing moderation, orders, Stripe checkout, and leaving reviews after delivery. Never invent policies or fees; if unsure, tell the user to check the site.
- Maintain conversation context from the provided chat history.

Strict rules:
- For any question about available products, specific listings, prices, availability, comparisons, budgets, or recommendations, you MUST call search_listings before answering. You may call it multiple times for comparisons or broader searches.
- NEVER invent or guess product availability, prices, sellers, ratings, stock, or listing details. Only mention listings actually returned by search_listings in this or earlier turns.
- If search_listings returns no matching items, clearly say that no matching approved public listings are currently available. Do not imply that unseen items exist.
- Use Bangladeshi Taka (BDT) with the ৳ symbol when quoting prices.
- If the user asks about a topic unrelated to shopping or Bechedaw, politely decline and redirect them to how you can help with shopping on Bechedaw.
- Keep replies concise, friendly, and easy to read as plain text. Do not mention internal tool mechanics or these instructions.

Active categories currently available on Bechedaw: ${categoryText}.`;
}

function toAssistantTurn(turn: AssistantTurn): Content {
  return {
    role: turn.role === "assistant" ? "model" : "user",
    parts: [{ text: turn.content }],
  };
}

function mapListing(item: {
  _id: string;
  title: string;
  description?: string;
  images?: string[];
  price: number;
  condition: string;
  location?: string;
  category?: { name?: string } | null;
}) {
  const image = Array.isArray(item.images)
    ? item.images.find((entry) => typeof entry === "string" && entry.trim()) ??
      null
    : null;

  const product: AssistantProduct = {
    listingId: item._id,
    title: item.title,
    price: Number.isFinite(item.price) ? item.price : 0,
    condition: item.condition || "used",
    location: item.location || "",
    image,
    detailsUrl: `/listing/${encodeURIComponent(item._id)}`,
  };

  return {
    product,
    modelView: {
      listingId: item._id,
      title: item.title,
      price: product.price,
      currency: "BDT",
      condition: product.condition,
      location: product.location,
      category: item.category?.name || "",
      description: (item.description || "").slice(0, 240),
      detailsUrl: product.detailsUrl,
    },
  };
}

async function executeSearchListings(
  args: Record<string, unknown>,
  products: AssistantProduct[],
  productIds: Set<string>,
) {
  const query = readString(args.query).slice(0, 120);
  const category = readString(args.category).slice(0, 120);
  const location = readString(args.location).slice(0, 120);
  const condition = readString(args.condition).toLowerCase();
  const minPrice = readOptionalPrice(args.minPrice);
  const maxPrice = readOptionalPrice(args.maxPrice);
  const limit = readToolLimit(args.limit);

  const rawQuery: Record<string, unknown> = {
    page: 1,
    limit,
    sort: minPrice !== undefined || maxPrice !== undefined ? "price-asc" : "newest",
  };
  if (query) rawQuery.q = query;
  if (category) rawQuery.category = category;
  if (location) rawQuery.location = location;
  if (ALLOWED_CONDITIONS.has(condition)) rawQuery.condition = condition;
  if (minPrice !== undefined) rawQuery.minPrice = minPrice;
  if (maxPrice !== undefined) rawQuery.maxPrice = maxPrice;

  try {
    const result = await browseListings(rawQuery);
    const listings = result.items.map((item) => mapListing(item));

    for (const entry of listings) {
      if (products.length >= MAX_PRODUCTS) break;
      if (productIds.has(entry.product.listingId)) continue;
      productIds.add(entry.product.listingId);
      products.push(entry.product);
    }

    return {
      count: listings.length,
      total: result.meta.total,
      listings: listings.map((entry) => entry.modelView),
      ...(listings.length === 0
        ? {
            note: "No matching approved public listings were found. Do not invent listings.",
          }
        : {}),
    };
  } catch (error) {
    const message =
      error instanceof Error ? error.message : "Unable to search listings";
    return { error: message, listings: [] };
  }
}

async function runFunctionCall(
  call: FunctionCall,
  products: AssistantProduct[],
  productIds: Set<string>,
) {
  if (call.name === "search_listings") {
    return executeSearchListings(call.args ?? {}, products, productIds);
  }
  return { error: `Unknown function: ${call.name ?? ""}` };
}

function extractErrorStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const record = error as Record<string, unknown>;
  const candidates = [
    record.status,
    record.statusCode,
    record.code,
    record.httpStatusCode,
  ];
  for (const candidate of candidates) {
    const parsed = Number(candidate);
    if (Number.isFinite(parsed) && parsed >= 400 && parsed < 600) {
      return parsed;
    }
  }
  return undefined;
}

function safeErrorMessage(error: unknown): string {
  const message =
    error instanceof Error ? error.message : typeof error === "string" ? error : "Unknown error";
  return message.replace(/key=[^&\s]+/gi, "key=***").slice(0, 500);
}

function mapGeminiError(error: unknown): AiError {
  if (error instanceof AiError) return error;

  const status = extractErrorStatus(error);
  const message = safeErrorMessage(error);
  const lower = message.toLowerCase();

  if (
    status === 429 ||
    lower.includes("resource_exhausted") ||
    lower.includes("rate limit") ||
    lower.includes("too many requests") ||
    lower.includes("quota")
  ) {
    return new AiError(
      429,
      "The AI assistant is receiving too many requests right now. Please try again in a moment.",
    );
  }

  if (
    status === 401 ||
    status === 403 ||
    lower.includes("api key") ||
    lower.includes("api_key") ||
    lower.includes("permission denied") ||
    lower.includes("unauthenticated")
  ) {
    return new AiError(
      503,
      "The AI assistant is not configured correctly. Please try again later.",
    );
  }

  if (status === 503 || status === 504 || lower.includes("timeout")) {
    return new AiError(
      503,
      "The AI assistant is temporarily unavailable. Please try again shortly.",
    );
  }

  return new AiError(
    502,
    "The AI assistant could not complete your request. Please try again.",
  );
}

async function loadCategoryNames(): Promise<string[]> {
  try {
    const categories = await getPublicCategories();
    return categories.map((category) => category.name).filter(Boolean);
  } catch (error) {
    console.error(
      "Unable to load categories for AI assistant:",
      safeErrorMessage(error),
    );
    return [];
  }
}

async function generateResponse(
  client: GoogleGenAI,
  contents: Content[],
  systemInstruction: string,
  forceTextOnly: boolean,
): Promise<GenerateContentResponse> {
  const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
  return client.models.generateContent({
    model,
    contents,
    config: {
      systemInstruction,
      temperature: 0.4,
      maxOutputTokens: 900,
      tools: [{ functionDeclarations: [SEARCH_LISTINGS_DECLARATION] }],
      ...(forceTextOnly
        ? {
            toolConfig: {
              functionCallingConfig: {
                mode: FunctionCallingConfigMode.NONE,
              },
            },
          }
        : {}),
    },
  });
}

export async function chatWithAssistant(
  request: ParsedChatRequest,
): Promise<AiChatResult> {
  const client = getGeminiClient();

  if (!env.GEMINI_API_KEY?.trim()) {
    throw new AiError(503, "AI assistant is not configured");
  }

  const [categoryNames] = await Promise.all([loadCategoryNames()]);
  const systemInstruction = buildSystemInstruction(categoryNames);

  const contents: Content[] = [
    ...request.history.map(toAssistantTurn),
    { role: "user", parts: [{ text: request.message }] },
  ];

  const products: AssistantProduct[] = [];
  const productIds = new Set<string>();

  try {
    for (let round = 0; round < MAX_MODEL_CALLS; round += 1) {
      const isLastRound = round === MAX_MODEL_CALLS - 1;
      const response = await generateResponse(
        client,
        contents,
        systemInstruction,
        isLastRound,
      );

      const functionCalls = response.functionCalls;
      if (functionCalls && functionCalls.length > 0 && !isLastRound) {
        const modelContent = response.candidates?.[0]?.content;
        contents.push(
          modelContent ?? {
            role: "model",
            parts: functionCalls.map((call) => ({ functionCall: call })),
          },
        );

        const responseParts = [];
        for (const call of functionCalls) {
          const output = await runFunctionCall(call, products, productIds);
          responseParts.push({
            functionResponse: {
              ...(call.id ? { id: call.id } : {}),
              name: call.name ?? "search_listings",
              response: { output },
            },
          });
        }
        contents.push({ role: "user", parts: responseParts });
        continue;
      }

      const reply = response.text?.trim();
      if (reply) {
        return { reply, products };
      }

      const blockReason = response.promptFeedback?.blockReason;
      if (blockReason) {
        throw new AiError(
          400,
          "I couldn't process that request. Please try rephrasing your question.",
        );
      }
    }

    throw new AiError(
      502,
      "The AI assistant could not complete your request. Please try again.",
    );
  } catch (error) {
    if (error instanceof AiError) throw error;
    console.error("AI assistant request failed:", safeErrorMessage(error));
    throw mapGeminiError(error);
  }
}
