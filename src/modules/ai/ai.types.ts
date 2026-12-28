export interface AssistantProduct {
  listingId: string;
  title: string;
  price: number;
  condition: string;
  location: string;
  image: string | null;
  detailsUrl: string;
}

export interface AssistantTurn {
  role: "user" | "assistant";
  content: string;
}

export interface AiChatResult {
  reply: string;
  products: AssistantProduct[];
}
