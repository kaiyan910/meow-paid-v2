"use client";

import {
  type ReceiptChatError,
  ReceiptComposer,
} from "@/components/receipt/receipt-composer";
import { ReceiptConversation } from "@/components/receipt/receipt-conversation";
import { ReceiptCropDialog } from "@/components/receipt/receipt-crop-dialog";
import { Button } from "@/components/ui/button";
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
import { ArrowLeft, ReceiptText } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useStore } from "zustand";

const ReceiptReviewSurface = dynamic(() =>
  import("@/components/receipt/receipt-review-surface").then(
    (module) => module.ReceiptReviewSurface,
  ),
);

const receiptDate = new Intl.DateTimeFormat("sv-SE", {
  dateStyle: "short",
  timeZone: "Asia/Hong_Kong",
});
type RecognitionUpload = (
  | CroppedReceiptImage
  | { blob: File; image?: undefined }
) & { name: string };

/** Only show localized messages for known receipt errors. */
function receiptError(failure: unknown): ReceiptChatError {
  if (failure instanceof Error) {
    if (failure.message === "receipt_timeout") return "runTimeout";
    if (failure.message === "not_configured") return "notConfigured";
  }
  return "runFailed";
}

/** Runs the standalone receipt conversation for the lifetime of this page. */
export function ReceiptAssistantPage() {
  const { t, i18n } = useTranslation();
  const [store] = useState(createReceiptSession);
  const running = useStore(store, (state) => state.running);
  const review = useStore(store, (state) => state.review);
  const chooseButton = useRef<HTMLButtonElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const inFlight = useRef<AbortController | null>(null);
  const saving = useRef(false);
  const [photo, setPhoto] = useState<File | null>(null);
  const [retryUpload, setRetryUpload] = useState<RecognitionUpload | null>(
    null,
  );
  const [error, setError] = useState<ReceiptChatError | null>(null);
  const confirmation = useConfirmReceipt();
  const busy = running || confirmation.isPending;

  useEffect(() => () => inFlight.current?.abort(), []);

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
    const outgoingMessages = [...before.messages, message];
    const pendingPreview = upload
      ? {
          messageId: message.id,
          blob: upload.image
            ? upload.blob
            : upload.blob.slice(0, upload.blob.size, "application/pdf"),
        }
      : null;
    store.setState({
      running: true,
      messages: outgoingMessages,
      pendingReply: reply,
      pendingPreview,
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
      const finishedMessages = {
        messages: [...outgoingMessages, finishedReply],
        pendingReply: null,
        pendingPreview: null,
      };
      if (upload && !result.state.draft) {
        store.setState(finishedMessages);
        setRetryUpload(upload);
        return false;
      }

      const newPurchase = Boolean(upload || result.state.newPurchase);
      if (newPurchase) {
        setRetryUpload(null);
        confirmation.reset();
      }

      store.setState({
        ...(newPurchase
          ? { threadId, draftId: crypto.randomUUID(), payeeId: null }
          : {}),
        ...(result.state.payeeMatch !== undefined
          ? { payeeId: result.state.payeeMatch ?? "" }
          : {}),
        ...finishedMessages,
        ...(newPurchase || !result.state.draft
          ? { preview: pendingPreview }
          : {}),
        history: [
          ...(newPurchase ? [] : history.slice(-6)),
          message,
          finishedReply,
        ],
        draft: result.state.draft,
        review: result.review
          ? { replyId: reply.id, messages: result.review }
          : null,
        viewerId: result.state.viewerId,
      });
      return true;
    } catch (failure) {
      if (abortController.signal.aborted) return false;
      store.setState({
        messages: upload ? outgoingMessages : before.messages,
        pendingReply: null,
        pendingPreview: null,
      });
      if (upload) setRetryUpload(upload);
      setError(receiptError(failure));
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
    if (!confirmReceipt(draft, payer)) return;

    saving.current = true;
    try {
      const { id, details } = await confirmation.mutateAsync({
        draftId,
        draft,
        payeeId: payer,
      });
      const recordedAt = details ? new Date(details.transaction_date) : null;
      const date =
        recordedAt && Number.isFinite(recordedAt.getTime())
          ? receiptDate.format(recordedAt)
          : null;
      if (date) {
        const [year, month] = date.split("-").map(Number);
        useTransactionStore.getState().setMonth(year, month - 1);
      }
      setRetryUpload(null);
      setError(null);
      store.setState((state) => ({
        threadId: crypto.randomUUID(),
        draftId: crypto.randomUUID(),
        draft: null,
        payeeId: null,
        review: null,
        preview: null,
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
            confirmed: {
              id,
              details:
                details && date ? { date, paidTotal: details.price } : null,
            },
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

      <ReceiptComposer
        busy={busy}
        error={error}
        chooseButton={chooseButton}
        retry={
          retryUpload && {
            name: retryUpload.name,
            run: () => {
              void send(t("receipt.readRequest"), retryUpload);
            },
          }
        }
        onSend={send}
        onChoose={(file) => {
          if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) {
            setPhoto(file);
            return;
          }
          if (!file.size || file.size > receiptPdfMaxBytes) {
            setError("badPdf");
            return;
          }
          void send(t("receipt.readRequest"), { blob: file, name: file.name });
        }}
      />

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
