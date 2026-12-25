import {
  type ReceiptDraft,
  type ReceiptImage,
  receiptAgentResultSchema,
  receiptAgentSnapshotSchema,
  receiptRunTimeoutMs,
} from "@/schemas/receipt.schema";
import type { ReceiptMessage } from "@/store/receipt.store";
import { HttpAgent } from "@ag-ui/client";
import type { Message } from "@ag-ui/core";
import {
  receiptReviewEvent,
  receiptReviewMessagesSchema,
} from "./receipt-review-surface";

type ReceiptTurn = {
  threadId: string;
  history: ReceiptMessage[];
  message: ReceiptMessage;
  image?: ReceiptImage;
  pdf?: string;
  draft: ReceiptDraft | null;
  locale: "en" | "zh";
  abortController: AbortController;
  onReply?: (reply: ReceiptMessage) => void;
};

/** Sends one AG-UI turn. Follow-up messages carry only text and draft state. */
export async function runReceiptTurn(turn: ReceiptTurn) {
  const {
    threadId,
    history,
    message,
    image,
    pdf,
    draft,
    locale,
    abortController,
    onReply,
  } = turn;
  const messages: Message[] = history
    .slice(-8)
    .map((entry) => ({ id: entry.id, role: entry.role, content: entry.text }));
  const attachment =
    image ?? (pdf ? { mimeType: "application/pdf", data: pdf } : null);
  messages.push({
    id: message.id,
    role: "user",
    content: attachment
      ? [
          { type: "text", text: message.text },
          {
            type:
              attachment.mimeType === "application/pdf" ? "document" : "image",
            source: {
              type: "data",
              mimeType: attachment.mimeType,
              value: attachment.data,
            },
          },
        ]
      : message.text,
  });
  // Bound the whole request, including upload and any gaps in the event stream.
  const deadline = AbortSignal.timeout(receiptRunTimeoutMs);
  const signal = AbortSignal.any([abortController.signal, deadline]);
  const agent = new HttpAgent({
    url: "/api/receipt-agent",
    fetch: (url, init) => fetch(url, { ...init, signal }),
    headers: { "x-meowpaid": "1" },
    threadId,
    initialMessages: messages,
    initialState: { draft, locale },
  });
  let snapshot: unknown;
  let review: unknown;
  let code: string | undefined;
  let finished = false;
  const result = await agent
    .runAgent(
      { abortController },
      {
        onTextMessageContentEvent: ({ event, textMessageBuffer }) => {
          const reply = receiptAgentResultSchema.shape.reply.safeParse(
            textMessageBuffer + event.delta,
          );
          if (reply.success)
            onReply?.({
              id: event.messageId,
              role: "assistant",
              text: reply.data,
            });
        },
        onRunFinishedEvent: ({ outcome }) => {
          finished = outcome === "success";
        },
        onStateSnapshotEvent: ({ event }) => {
          snapshot = event.snapshot;
        },
        onCustomEvent: ({ event }) => {
          if (event.name === receiptReviewEvent) review = event.value;
        },
        onRunErrorEvent: ({ event }) => {
          code = event.code;
        },
      },
    )
    .catch(() => null);
  if (deadline.aborted || code === "receipt_timeout")
    throw new Error("receipt_timeout");
  if (code === "not_configured") throw new Error(code);
  const parsed = receiptAgentSnapshotSchema.safeParse(snapshot);
  const reply = result?.newMessages.find((entry) => entry.role === "assistant");
  const replyText = receiptAgentResultSchema.shape.reply.safeParse(
    reply?.content,
  );
  if (!finished || !parsed.success || !reply || !replyText.success)
    throw new Error("receipt_run_failed");
  const surface = receiptReviewMessagesSchema.safeParse(review);
  if (parsed.data.draft && !surface.success)
    throw new Error("receipt_run_failed");
  return {
    state: parsed.data,
    review: parsed.data.draft && surface.success ? surface.data : null,
    reply: {
      id: reply.id,
      role: "assistant",
      text: replyText.data,
    } satisfies ReceiptMessage,
  };
}
