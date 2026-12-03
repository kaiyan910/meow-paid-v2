import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ReceiptSessionStore } from "@/store/receipt.store";
import { CheckCheck, FileText, ReceiptText } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";

export type ReceiptPreview = { messageId: string; url: string };

/** Shows incoming replies, outgoing attachments and the active review in the transcript. */
export function ReceiptConversation({
  store,
  preview,
  review,
}: {
  store: ReceiptSessionStore;
  preview: ReceiptPreview | null;
  review: ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const messages = useStore(store, (state) => state.messages);
  const pendingReply = useStore(store, (state) => state.pendingReply);
  const reviewReplyId = useStore(store, (state) => state.review?.replyId);
  const scrollPane = useRef<HTMLDivElement>(null);
  const latestReply = useRef<HTMLLIElement>(null);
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

  useEffect(() => {
    const pane = scrollPane.current;
    if (!pane || !last) return;
    if (last.confirmed) {
      pane.scrollTop = pane.scrollHeight;
      latestReply.current?.focus({ preventScroll: true });
      return;
    }
    if (!followLatest.current) return;
    pane.scrollTop =
      lastHasReview && latestReply.current
        ? latestReply.current.offsetTop - 12
        : pane.scrollHeight;
  }, [last, lastHasReview]);

  return (
    <main
      ref={scrollPane}
      className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain bg-muted/45 [background-image:radial-gradient(var(--border)_1px,transparent_1px)] [background-size:18px_18px]"
      onScroll={({ currentTarget: pane }) => {
        followLatest.current =
          pane.scrollHeight - pane.scrollTop - pane.clientHeight <= 24;
      }}
    >
      <ol
        aria-label={t("receipt.conversation")}
        className="mx-auto flex w-full max-w-3xl flex-col gap-3.5 px-3 py-6 sm:px-8"
      >
        <li className="max-w-[88%] self-start rounded-[1rem] rounded-tl-sm border bg-background px-3.5 py-2.5 text-sm leading-relaxed shadow-xs">
          {t("receipt.uploadHint")}
        </li>
        {visibleMessages.map((message) => {
          const outgoing = message.role === "user";
          const url =
            preview?.messageId === message.id ? preview.url : undefined;
          const file = message.attachment;
          const hasReview = message.id === reviewReplyId;
          const { confirmed } = message;
          return (
            <li
              key={message.id}
              ref={message.id === last?.id ? latestReply : undefined}
              tabIndex={confirmed ? -1 : undefined}
              className={cn(
                "min-w-0",
                outgoing ? "max-w-[85%] self-end" : "max-w-[92%] self-start",
                hasReview && "w-full sm:w-[35rem]",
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
                {file ? (
                  <div className="flex flex-col gap-2">
                    {url && file.kind === "photo" && (
                      <img
                        src={url}
                        alt={t("receipt.preview")}
                        className="max-h-48 max-w-full rounded-md object-contain"
                      />
                    )}
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-background/80 text-primary">
                        {file.kind === "pdf" ? (
                          <FileText className="size-4" aria-hidden />
                        ) : (
                          <ReceiptText className="size-4" aria-hidden />
                        )}
                      </span>
                      <div className="flex min-w-0 flex-col">
                        <span className="font-semibold wrap-anywhere">
                          {file.name}
                        </span>
                        {url && file.kind === "pdf" && (
                          <a
                            href={url}
                            download={
                              /\.pdf$/i.test(file.name)
                                ? file.name
                                : `${file.name}.pdf`
                            }
                            className="text-xs underline"
                          >
                            {t("receipt.downloadPdf")}
                          </a>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <p
                    aria-live={outgoing ? "off" : "polite"}
                    className="whitespace-pre-wrap wrap-anywhere"
                  >
                    {confirmed
                      ? t("receipt.saved", {
                          date: confirmed.date,
                          amount: amount.format(confirmed.paidTotal),
                        })
                      : message.text || (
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
                  <Button
                    variant="link"
                    size="sm"
                    className="h-auto px-0"
                    asChild
                  >
                    <Link
                      href={`/main/transactions/${encodeURIComponent(confirmed.id)}/edit`}
                    >
                      {t("receipt.viewTransaction")}
                    </Link>
                  </Button>
                )}
                {message.sentAt !== undefined && (
                  <div className="mt-1 flex items-center justify-end gap-1 text-[0.65rem] text-muted-foreground">
                    <time dateTime={new Date(message.sentAt).toISOString()}>
                      {time.format(message.sentAt)}
                    </time>
                    {outgoing && (
                      <CheckCheck
                        className="size-3.5 text-primary"
                        aria-hidden
                      />
                    )}
                  </div>
                )}
              </div>
              {hasReview && <div className="mt-2">{review}</div>}
            </li>
          );
        })}
      </ol>
    </main>
  );
}
