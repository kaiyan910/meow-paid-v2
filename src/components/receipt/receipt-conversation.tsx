import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type {
  ReceiptMessage,
  ReceiptSessionStore,
} from "@/store/receipt.store";
import { CheckCheck, FileText, ReceiptText } from "lucide-react";
import Link from "next/link";
import { type ReactNode, type Ref, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";

/** Previews the local attachment while its receipt is being read or reviewed. */
function ReceiptAttachment({
  store,
  id,
  file,
}: {
  store: ReceiptSessionStore;
  id: string;
  file: NonNullable<ReceiptMessage["attachment"]>;
}) {
  const { t } = useTranslation();
  const blob = useStore(store, ({ preview, pendingPreview }) =>
    pendingPreview?.messageId === id
      ? pendingPreview.blob
      : preview?.messageId === id
        ? preview.blob
        : null,
  );
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!blob) {
      setUrl(null);
      return;
    }
    const previewUrl = URL.createObjectURL(blob);
    setUrl(previewUrl);
    return () => URL.revokeObjectURL(previewUrl);
  }, [blob]);
  const isPdf = file.kind === "pdf";
  const Icon = isPdf ? FileText : ReceiptText;
  return (
    <div className="flex flex-col gap-2">
      {blob && url && !isPdf && (
        <img
          src={url}
          alt={t("receipt.preview")}
          className="max-h-48 max-w-full rounded-md object-contain"
        />
      )}
      <div className="flex items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background/80 text-primary">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="font-semibold wrap-anywhere">{file.name}</span>
          {blob && url && isPdf && (
            <a
              href={url}
              download={
                /\.pdf$/i.test(file.name) ? file.name : `${file.name}.pdf`
              }
              className="text-xs underline"
            >
              {t("receipt.downloadPdf")}
            </a>
          )}
        </div>
      </div>
    </div>
  );
}

/** Renders one conversation message and any review anchored to that reply. */
function ReceiptBubble({
  store,
  message,
  text,
  timestamp,
  review,
  itemRef,
}: {
  store: ReceiptSessionStore;
  message: ReceiptMessage;
  text: string;
  timestamp?: string;
  review?: ReactNode;
  itemRef?: Ref<HTMLLIElement>;
}) {
  const { t } = useTranslation();
  const outgoing = message.role === "user";
  const { attachment, confirmed, sentAt } = message;
  return (
    <li
      ref={itemRef}
      tabIndex={confirmed ? -1 : undefined}
      className={cn(
        "min-w-0",
        outgoing ? "max-w-[85%] self-end" : "max-w-[92%] self-start",
        review && "w-full sm:w-[35rem]",
      )}
    >
      <div
        className={cn(
          "w-fit max-w-full rounded-[1rem] border px-3.5 py-2.5 text-sm leading-relaxed shadow-xs",
          outgoing
            ? "ml-auto rounded-tr-sm bg-background bg-linear-to-br from-primary/15 to-primary/10"
            : "rounded-tl-sm bg-background",
        )}
      >
        <span className="sr-only">
          {t(outgoing ? "receipt.you" : "receipt.title")}
        </span>
        {attachment ? (
          <ReceiptAttachment store={store} id={message.id} file={attachment} />
        ) : (
          <p className="whitespace-pre-wrap wrap-anywhere">
            {text || (
              <span className="text-muted-foreground">
                {t("receipt.working")}
                <span
                  aria-hidden="true"
                  className="inline-block motion-safe:animate-receipt-reply-dots"
                >
                  ...
                </span>
              </span>
            )}
          </p>
        )}
        {confirmed && (
          <Button variant="link" size="sm" className="h-auto px-0" asChild>
            <Link
              href={`/main/transactions/${encodeURIComponent(confirmed.id)}/edit`}
            >
              {t("receipt.viewTransaction")}
            </Link>
          </Button>
        )}
        {sentAt !== undefined && (
          <div className="mt-1 flex items-center justify-end gap-1 text-[0.65rem] text-muted-foreground">
            <time dateTime={new Date(sentAt).toISOString()}>{timestamp}</time>
            {outgoing && (
              <CheckCheck className="size-3.5 text-primary" aria-hidden />
            )}
          </div>
        )}
      </div>
      {review && <div className="mt-2">{review}</div>}
    </li>
  );
}

/** Keeps the chat at the live reply until the user scrolls up. */
export function ReceiptConversation({
  store,
  review,
}: { store: ReceiptSessionStore; review: ReactNode }) {
  const { t, i18n } = useTranslation();
  const messages = useStore(store, (state) => state.messages);
  const pendingReply = useStore(store, (state) => state.pendingReply);
  const reviewReplyId = useStore(store, (state) => state.review?.replyId);
  const scrollPane = useRef<HTMLDivElement>(null);
  const latestReply = useRef<HTMLLIElement>(null);
  const activeReply = useRef<string | undefined>(undefined);
  const followLatest = useRef(true);
  const time = new Intl.DateTimeFormat(i18n.language, {
    hour: "numeric",
    minute: "2-digit",
  });
  const amount = new Intl.NumberFormat(i18n.language, {
    style: "currency",
    currency: "HKD",
  });
  const visibleMessages = pendingReply ? [...messages, pendingReply] : messages;
  const last = visibleMessages.at(-1);
  const lastHasReview = Boolean(last && last.id === reviewReplyId);
  const pendingId = pendingReply?.id;

  function messageText(message: ReceiptMessage) {
    if (!message.confirmed) return message.text;
    const { details } = message.confirmed;
    return details
      ? t("receipt.saved", {
          date: details.date,
          amount: amount.format(details.paidTotal),
        })
      : t("receipt.savedWithoutDetails");
  }

  useEffect(() => {
    const pane = scrollPane.current;
    if (!pane || !last) return;
    if (pendingId && activeReply.current !== pendingId)
      followLatest.current = true;
    activeReply.current = pendingId;
    if (last.confirmed) {
      pane.scrollTop = pane.scrollHeight;
      latestReply.current?.focus({ preventScroll: true });
    } else if (followLatest.current) {
      pane.scrollTop =
        lastHasReview && latestReply.current
          ? latestReply.current.offsetTop - 12
          : pane.scrollHeight;
    }
  }, [last, lastHasReview, pendingId]);

  return (
    <main
      ref={scrollPane}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/45 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:18px_18px]"
      onScroll={({ currentTarget: pane }) => {
        followLatest.current =
          pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 24;
      }}
    >
      <output className="sr-only">
        {pendingReply
          ? t("receipt.working")
          : last?.role === "assistant"
            ? messageText(last)
            : ""}
      </output>
      <ol
        aria-label={t("receipt.conversation")}
        className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3 py-6 sm:px-8"
      >
        <li className="max-w-[88%] self-start rounded-[1rem] rounded-tl-sm border bg-background px-3.5 py-2.5 text-sm leading-relaxed shadow-xs">
          {t("receipt.uploadHint")}
        </li>
        {visibleMessages.map((message) => (
          <ReceiptBubble
            key={message.id}
            store={store}
            message={message}
            text={messageText(message)}
            timestamp={
              message.sentAt !== undefined
                ? time.format(message.sentAt)
                : undefined
            }
            review={message.id === reviewReplyId ? review : undefined}
            itemRef={message.id === last?.id ? latestReply : undefined}
          />
        ))}
      </ol>
    </main>
  );
}
