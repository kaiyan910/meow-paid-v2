import type { ReceiptReviewMessages } from "@/lib/receipt-review-surface";
import type { ReceiptDraft } from "@/schemas/receipt.schema";
import { createStore } from "zustand";

export type ReceiptMessage = {
  id: string;
  role: "assistant" | "user";
  text: string;
  sentAt?: number;
  attachment?: { name: string; kind: "photo" | "pdf" };
  confirmed?: {
    id: string;
    details: { date: string; paidTotal: number } | null;
  };
};
export type ReceiptPreview = { messageId: string; blob: Blob };
type ReceiptSession = {
  threadId: string;
  draftId: string;
  draft: ReceiptDraft | null;
  viewerId: string | null;
  payeeId: string | null;
  messages: ReceiptMessage[];
  history: ReceiptMessage[];
  review: { replyId: string; messages: ReceiptReviewMessages } | null;
  preview: ReceiptPreview | null;
  pendingPreview: ReceiptPreview | null;
  pendingReply: ReceiptMessage | null;
  running: boolean;
  updateDraft: (change: (draft: ReceiptDraft) => ReceiptDraft) => void;
};

/** Creates an in-memory store per visit to the receipt assistant page. */
export function createReceiptSession() {
  return createStore<ReceiptSession>((set) => ({
    threadId: crypto.randomUUID(),
    draftId: crypto.randomUUID(),
    draft: null,
    viewerId: null,
    payeeId: null,
    messages: [],
    history: [],
    review: null,
    preview: null,
    pendingPreview: null,
    pendingReply: null,
    running: false,
    updateDraft: (change) =>
      set((state) => (state.draft ? { draft: change(state.draft) } : state)),
  }));
}

export type ReceiptSessionStore = ReturnType<typeof createReceiptSession>;
