import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Paperclip, Send } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

export type ReceiptChatError =
  | "notConfigured"
  | "runFailed"
  | "runTimeout"
  | "badPdf";

/** Owns the local text input and actions for the receipt chat. */
export function ReceiptComposer({
  busy,
  error,
  chooseButton,
  retry,
  onChoose,
  onSend,
}: {
  busy: boolean;
  error: ReceiptChatError | null;
  chooseButton: RefObject<HTMLButtonElement | null>;
  retry: { name: string; run: () => void } | null;
  onChoose: (file: File) => void;
  onSend: (text: string) => Promise<boolean>;
}) {
  const { t } = useTranslation();
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");

  return (
    <footer className="shrink-0 border-t bg-background pb-[env(safe-area-inset-bottom)]">
      <div className="mx-auto flex max-w-3xl flex-col gap-2 px-3 py-3 sm:px-8">
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {t(`receipt.${error}`)}
          </p>
        )}
        {retry && (
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            className="max-w-full self-start"
            onClick={retry.run}
          >
            <span className="truncate">
              {t("receipt.retry", { name: retry.name })}
            </span>
          </Button>
        )}
        <form
          className="flex items-center gap-2"
          onSubmit={async (event) => {
            event.preventDefault();
            if (text.trim() && (await onSend(text.trim()))) setText("");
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
              if (file && !busy) onChoose(file);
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
  );
}
