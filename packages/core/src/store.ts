import type { AstonMessage } from "./types.js";

export interface Conversation {
  id: string;
  title: string | null;
  userId: string | null;
  /** Tenant that owns this conversation. Null in single-tenant deployments. */
  siteId: string | null;
  systemPrompt: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface Run {
  id: string;
  conversationId: string;
  status: "streaming" | "complete" | "error" | "aborted";
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
  error: string | null;
  createdAt: Date;
}

export interface CreateConversationInput {
  id?: string;
  userId?: string;
  /** Tenant that owns this conversation. */
  siteId?: string;
  title?: string;
  system?: string;
  metadata?: Record<string, unknown>;
}

export interface ListConversationsOptions {
  userId?: string;
  /** Restrict the listing to one tenant. */
  siteId?: string;
  limit?: number;
  cursor?: string;
}

export interface TokenUsageQuery {
  /** Restrict to one tenant. Omit to total across the whole deployment. */
  siteId?: string;
  /** Only count runs started at or after this time. */
  since: Date;
}

export interface TokenUsageTotal {
  promptTokens: number;
  completionTokens: number;
  /** promptTokens + completionTokens. Cached tokens are not counted twice. */
  totalTokens: number;
}

export interface ConversationStore {
  createConversation(input: CreateConversationInput): Promise<Conversation>;
  getConversation(id: string): Promise<Conversation | null>;
  listConversations(opts: ListConversationsOptions): Promise<Conversation[]>;
  saveMessage(msg: AstonMessage & { conversationId: string }): Promise<void>;
  listMessages(conversationId: string): Promise<AstonMessage[]>;
  startRun(input: { conversationId: string }): Promise<Run>;
  finishRun(
    id: string,
    patch: Partial<Omit<Run, "id" | "conversationId" | "createdAt">>,
  ): Promise<void>;
  /**
   * Total tokens recorded on runs, optionally for a single tenant. Backs
   * per-site spend caps without a parallel ledger — `aston_runs` already
   * stores per-run usage.
   *
   * Optional: a store that cannot aggregate may omit it, in which case
   * token-budget enforcement is unavailable and the route fails closed rather
   * than silently allowing unlimited spend.
   */
  sumTokenUsage?(query: TokenUsageQuery): Promise<TokenUsageTotal>;
}
