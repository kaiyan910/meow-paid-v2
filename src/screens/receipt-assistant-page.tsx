"use client";

import {
  ReceiptConversation,
  type ReceiptPreview,
} from "@/components/receipt/receipt-conversation";
import { ReceiptCropDialog } from "@/components/receipt/receipt-crop-dialog";
import { ReceiptReviewSurface } from "@/components/receipt/receipt-review-surface";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useConfirmReceipt } from "@/hooks/use-transactions";
import { confirmReceipt } from "@/lib/receipt";
import { runReceiptTurn } from "@/lib/receipt-client";
import { type CroppedReceiptImage, receiptBase64 } from "@/lib/receipt-image";
import { receiptPdfMaxBytes } from "@/schemas/receipt.schema";
import {
  type ReceiptMessage,
  createReceiptSession,
} from "@/store/receipt.store";
import { useTransactionStore } from "@/store/transaction.store";
import { ArrowLeft, Paperclip, ReceiptText, Send } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";

type ChatError = "notConfigured" | "runFailed" | "badPdf";
type RecognitionUpload = (
  | CroppedReceiptImage
  | { blob: File; image?: undefined }
) & { name: string };

/** Runs the standalone receipt conversation for the lifetime of this page. */
export function ReceiptAssistantPage() {
  const { t, i18n } = useTranslation();
  const [store] = useState(createReceiptSession);
  const running = useStore(store, (state) => state.running);
  const review = useStore(store, (state) => state.review);
  const fileInput = useRef<HTMLInputElement>(null);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const [preview, setPreview] = useState<ReceiptPreview | null>(null);
  const [photo, setPhoto] = useState<File | null>(null);
  const [retryUpload, setRetryUpload] = useState<RecognitionUpload | null>(
    null,
  );
  const [text, setText] = useState("");
  const [error, setError] = useState<ChatError | null>(null);
  const confirmation = useConfirmReceipt();
  const busy = running || confirmation.isPending;

  useEffect(() => () => inFlight.current?.abort(), []);
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview.url);
    },
    [preview],
  );

  /** Keeps the existing draft open until a replacement has finished successfully. */
  async function send(messageText: string, upload?: RecognitionUpload) {
    const before = store.getState();
    if (before.running || saving.current) return false;
    const abortController = new AbortController();
    inFlight.current = abortController;
    setError(null);
    if (upload) setRetryUpload(null);

    const threadId = upload ? crypto.randomUUID() : before.threadId;
    const history = upload ? [] : before.history;
    const message: ReceiptMessage = {
      id: crypto.randomUUID(),
      role: "user",
      text: messageText,
      sentAt: Date.now(),
      ...(upload && {
        attachment: { name: upload.name, kind: upload.image ? "photo" : "pdf" },
      }),
    };
    const reply: ReceiptMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      text: "",
    };
    store.setState({
      running: true,
      messages: [...before.messages, message],
      pendingReply: reply,
    });

    try {
      const result = await runReceiptTurn({
        threadId,
        history,
        message,
        draft: upload ? null : before.draft,
        image: upload?.image,
        pdf:
          upload && !upload.image
            ? await receiptBase64(upload.blob)
            : undefined,
        abortController,
        locale: i18n.language.startsWith("zh") ? "zh" : "en",
        onReply: ({ text }) => {
          if (!abortController.signal.aborted)
            store.setState({ pendingReply: { ...reply, text } });
        },
      });
      if (abortController.signal.aborted) return false;

      const finishedReply = {
        ...reply,
        text: result.reply.text,
        sentAt: Date.now(),
      };
      if (upload && !result.state.draft) {
        store.setState({
          messages: [...before.messages, message, finishedReply],
          pendingReply: null,
        });
        setRetryUpload(upload);
        return false;
      }

      const newPurchase = Boolean(upload || result.state.newPurchase);
      if (newPurchase || !result.state.draft) {
        setPreview(
          upload
            ? {
                messageId: message.id,
                url: URL.createObjectURL(
                  upload.image
                    ? upload.blob
                    : upload.blob.slice(0, upload.blob.size, "application/pdf"),
                ),
              }
            : null,
        );
        if (newPurchase) {
          setRetryUpload(null);
          confirmation.reset();
        }
      }

      store.setState({
        ...(newPurchase
          ? { threadId, draftId: crypto.randomUUID(), payeeId: null }
          : {}),
        ...(result.state.payeeMatch !== undefined
          ? { payeeId: result.state.payeeMatch ?? "" }
          : {}),
        messages: [...before.messages, message, finishedReply],
        history: [
          ...(newPurchase ? [] : history.slice(-6)),
          message,
          finishedReply,
        ],
        pendingReply: null,
        draft: result.state.draft,
        review: result.review
          ? { replyId: reply.id, messages: result.review }
          : null,
        viewerId: result.state.viewerId,
      });
      return true;
    } catch (failure) {
      if (abortController.signal.aborted) return false;
      store.setState({ messages: before.messages, pendingReply: null });
      if (upload) setRetryUpload(upload);
      setError(
        failure instanceof Error && failure.message === "not_configured"
          ? "notConfigured"
          : "runFailed",
      );
      return false;
    } finally {
      if (!abortController.signal.aborted) store.setState({ running: false });
      inFlight.current = null;
    }
  }

  /** Writes the reconciled draft and leaves the saved transaction in the conversation. */
  async function save() {
    const { draft, draftId, payeeId, viewerId, running } = store.getState();
    const payer = payeeId ?? viewerId;
    if (!draft || !payer || running || saving.current) return;
    const values = confirmReceipt(draft, payer);
    if (!values) return;

    saving.current = true;
    try {
      const id = await confirmation.mutateAsync({
        draftId,
        draft,
        payeeId: payer,
      });
      const [year, month] = draft.date.split("-").map(Number);
      useTransactionStore.getState().setMonth(year, month - 1);
      setPreview(null);
      setRetryUpload(null);
      setError(null);
      store.setState((state) => ({
        threadId: crypto.randomUUID(),
        draftId: crypto.randomUUID(),
        draft: null,
        payeeId: null,
        review: null,
        history: [],
        messages: [
          ...state.messages,
          {
            id: crypto.randomUUID(),
            role: "user",
            text: t("receipt.confirm"),
            sentAt: Date.now(),
          },
          {
            id: crypto.randomUUID(),
            role: "assistant",
            text: "",
            sentAt: Date.now(),
            confirmed: { id, date: draft.date, paidTotal: values.paidTotal },
          },
        ],
      }));
    } catch {
      // The draft ID stays the same for a retry after a failed response.
    } finally {
      saving.current = false;
    }
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-background font-sans">
      <header className="shrink-0 border-b bg-background">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-3 py-3 sm:px-8">
          <Button
            asChild
            variant="ghost"
            size="icon-lg"
            aria-label={t("receipt.back")}
          >
            <Link href="/main/transactions">
              <ArrowLeft aria-hidden="true" />
            </Link>
          </Button>
          <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
            <ReceiptText className="size-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <h1 ref={heading} tabIndex={-1} className="text-base font-bold">
              {t("receipt.title")}
            </h1>
            <p className="text-xs text-muted-foreground">
              {t("receipt.subtitle")}
            </p>
          </div>
        </div>
      </header>

      <ReceiptConversation
        store={store}
        preview={preview}
        review={
          review && (
            <ReceiptReviewSurface
              messages={review.messages}
              store={store}
              busy={busy}
              saving={confirmation.isPending}
              saveError={confirmation.isError}
              onConfirm={() => {
                void save();
              }}
            />
          )
        }
      />

      <footer className="shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex max-w-3xl flex-col gap-2 px-3 py-3 sm:px-8">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(`receipt.${error}`)}
            </p>
          )}
          {retryUpload && (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              className="max-w-full self-start"
              onClick={() => {
                void send(t("receipt.readRequest"), retryUpload);
              }}
            >
              <span className="truncate">
                {t("receipt.retry", { name: retryUpload.name })}
              </span>
            </Button>
          )}
          <form
            className="flex items-center gap-2"
            onSubmit={async (event) => {
              event.preventDefault();
              if (text.trim() && (await send(text.trim()))) setText("");
            }}
          >
            <input
              ref={fileInput}
              type="file"
              accept="image/*,application/pdf,.pdf"
              className="hidden"
              aria-label={t("receipt.upload")}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (!file || busy) return;
                if (
                  file.type === "application/pdf" ||
                  /\.pdf$/i.test(file.name)
                ) {
                  if (!file.size || file.size > receiptPdfMaxBytes) {
                    setError("badPdf");
                    return;
                  }
                  void send(t("receipt.readRequest"), {
                    blob: file,
                    name: file.name,
                  });
                } else {
                  setPhoto(file);
                }
              }}
            />
            <Button
              ref={chooseButton}
              type="button"
              variant="outline"
              size="icon-lg"
              aria-label={t("receipt.attach")}
              disabled={busy}
              onClick={() => fileInput.current?.click()}
            >
              <Paperclip aria-hidden="true" />
            </Button>
            <Input
              className="h-10"
              aria-label={t("receipt.message")}
              placeholder={t("receipt.messagePlaceholder")}
              value={text}
              maxLength={2000}
              disabled={busy}
              onChange={(event) => setText(event.target.value)}
            />
            <Button
              type="submit"
              size="icon-lg"
              aria-label={t("receipt.send")}
              disabled={busy || !text.trim()}
            >
              <Send aria-hidden="true" />
            </Button>
          </form>
        </div>
      </footer>

      {photo && (
        <ReceiptCropDialog
          file={photo}
          onCancel={() => setPhoto(null)}
          onRead={(prepared) => {
            setPhoto(null);
            void send(t("receipt.readRequest"), {
              ...prepared,
              name: photo.name,
            });
          }}
          onCloseFocus={() => {
            const target = chooseButton.current?.disabled
              ? heading.current
              : chooseButton.current;
            target?.focus();
          }}
        />
      )}
    </div>
  );
}
