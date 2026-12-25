import "@/i18n";
import type { runReceiptTurn } from "@/lib/receipt-client";
import { openReceiptPhoto, prepareReceiptImage } from "@/lib/receipt-image";
import { receiptReviewMessages } from "@/lib/receipt-review-surface";
import { ReceiptAssistantPage } from "@/screens/receipt-assistant-page";
import type { ReceiptSessionStore } from "@/store/receipt.store";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useStore } from "zustand";

const { recognize, saveReceipt } = vi.hoisted(() => ({
  recognize: vi.fn<typeof runReceiptTurn>(),
  saveReceipt: vi.fn(),
}));

vi.mock("@/lib/receipt-client", async (load) => ({
  ...(await load<typeof import("@/lib/receipt-client")>()),
  runReceiptTurn: recognize,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/hooks/use-transactions", () => ({
  useConfirmReceipt: () => ({
    reset: vi.fn(),
    isPending: false,
    mutateAsync: saveReceipt,
  }),
}));
vi.mock("@/components/receipt/receipt-review", () => ({
  ReceiptReview: ({
    store,
    onConfirm,
  }: { store: ReceiptSessionStore; onConfirm: () => void }) => {
    const date = useStore(store, (state) => state.draft?.date);
    return date ? (
      <>
        <p>Draft for {date}</p>
        <button type="button" onClick={onConfirm}>
          Confirm transaction
        </button>
      </>
    ) : null;
  },
}));

const transcript = () =>
  within(screen.getByRole("list", { name: "Conversation" }));

const encodedSizes: number[][] = [];
const drawImage = vi.fn();

beforeEach(() => {
  encodedSizes.length = 0;
  recognize.mockReset();
  saveReceipt.mockReset();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(
      async (
        _source: File | ImageBitmap,
        _x?: number | ImageBitmapOptions,
        _y?: number,
        width = 1200,
        height = 3000,
      ) => ({ width, height, close: vi.fn() }),
    ),
  );
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = vi.fn(() => "blob:cropped-receipt");
      static revokeObjectURL = vi.fn();
    },
  );
  const context = {
    fillRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    scale: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    drawImage,
  };
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    context as unknown as CanvasRenderingContext2D,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (
    this: HTMLCanvasElement,
    callback,
  ) {
    encodedSizes.push([this.width, this.height]);
    callback(new Blob(["cropped image"], { type: "image/jpeg" }));
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function recognized(date: string): Awaited<ReturnType<typeof runReceiptTurn>> {
  return {
    review: receiptReviewMessages,
    state: {
      locale: "en",
      viewerId: "00000000-0000-4000-8000-000000000001",
      draft: {
        shopId: null,
        newShop: null,
        date,
        discount: "0",
        paidTotal: "0",
        lines: [],
      },
    },
    reply: { id: date, role: "assistant", text: "Review your receipt." },
  };
}

it("uploads the cropped receipt and replaces the waiting text in the same reply bubble", async () => {
  const user = userEvent.setup();
  const result = recognized("2026-11-24");
  let finish:
    | ((result: Awaited<ReturnType<typeof runReceiptTurn>>) => void)
    | undefined;
  let startReply: (() => void) | undefined;
  const completion = new Promise<typeof result>((resolve) => {
    finish = resolve;
  });
  recognize.mockImplementation(({ onReply }) => {
    startReply = () => onReply?.({ ...result.reply, text: "Review your" });
    return completion;
  });
  render(<ReceiptAssistantPage />);

  await user.upload(
    screen.getByLabelText("Choose receipt photo or PDF"),
    new File(["original"], "receipt.png", { type: "image/png" }),
  );
  expect(
    await screen.findByRole("dialog", { name: "Crop receipt" }),
  ).toBeVisible();
  expect(recognize).not.toHaveBeenCalled();
  expect(encodedSizes).toEqual([]);
  await user.click(screen.getByRole("button", { name: "Rotate 90°" }));
  expect(recognize).not.toHaveBeenCalled();

  await user.click(screen.getByRole("button", { name: "Read receipt" }));
  const conversation = await screen.findByRole("list", {
    name: "Conversation",
  });
  const waiting = await within(conversation).findByText(
    "Reviewing your receipt",
  );
  const replyBubble = waiting.closest("li");
  expect(replyBubble).toHaveTextContent("Reviewing your receipt...");
  expect(screen.getByText("receipt.png").closest("li")).not.toBe(replyBubble);
  expect(screen.getByRole("img", { name: "Receipt preview" })).toBeVisible();
  await act(async () => startReply?.());
  expect(screen.getByText("Review your").closest("li")).toBe(replyBubble);
  expect(waiting).not.toBeInTheDocument();
  expect(screen.queryByText("Draft for 2026-11-24")).not.toBeInTheDocument();
  expect(
    screen.getByRole("textbox", { name: "Message to the receipt assistant" }),
  ).toBeDisabled();
  await act(async () => finish?.(result));
  expect(transcript().getByText(result.reply.text).closest("li")).toBe(
    replyBubble,
  );
  expect(await screen.findByText("Draft for 2026-11-24")).toBeVisible();
  expect(replyBubble).toHaveTextContent("Draft for 2026-11-24");
  expect(encodedSizes).toEqual([[1000, 400]]);
  expect(recognize).toHaveBeenCalledOnce();
  expect(recognize.mock.calls[0][0].image).toEqual({
    mimeType: "image/jpeg",
    data: btoa("cropped image"),
  });
});

it("isolates the selected source rectangle before rotating and keeps a smaller crop at its original size", async () => {
  const photo = await openReceiptPhoto(
    new File(["original"], "receipt.png", { type: "image/png" }),
  );
  await prepareReceiptImage(
    photo,
    { unit: "%", x: 25, y: 0, width: 25, height: 50 },
    1,
  );
  expect(createImageBitmap).toHaveBeenLastCalledWith(photo, 0, 1500, 600, 750);
  expect(encodedSizes).toEqual([[750, 600]]);
});

it.each([
  ["connection lost", "The assistant could not finish. Try again."],
  [
    "receipt_timeout",
    "The assistant took longer than 5 minutes, so the connection was closed. Try again.",
  ],
])("keeps the draft and retries after %s", async (reason, alert) => {
  const user = userEvent.setup();
  let fail: ((reason: Error) => void) | undefined;
  const failedRun = new Promise<Awaited<ReturnType<typeof runReceiptTurn>>>(
    (_, reject) => {
      fail = reject;
    },
  );
  recognize
    .mockResolvedValueOnce(recognized("2026-11-24"))
    .mockImplementationOnce(({ onReply }) => {
      onReply?.({
        id: "unfinished",
        role: "assistant",
        text: "Reading the replacement",
      });
      return failedRun;
    })
    .mockResolvedValueOnce(recognized("2026-11-25"));
  render(<ReceiptAssistantPage />);
  const picker = screen.getByLabelText("Choose receipt photo or PDF");
  await user.upload(
    picker,
    new File(["original"], "original.png", { type: "image/png" }),
  );
  await user.click(await screen.findByRole("button", { name: "Read receipt" }));
  expect(await screen.findByText("Draft for 2026-11-24")).toBeVisible();

  const replacement = new File(["replacement"], "new.png", {
    type: "image/png",
  });
  await user.upload(picker, replacement);
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText("Draft for 2026-11-24")).toBeVisible();
  expect(recognize).toHaveBeenCalledOnce();

  await user.upload(picker, replacement);
  await user.click(await screen.findByRole("button", { name: "Read receipt" }));
  expect(await screen.findByText("Reading the replacement")).toBeVisible();
  expect(screen.getByText("Draft for 2026-11-24")).toBeVisible();
  await act(async () => fail?.(new Error(reason)));
  expect(screen.getByRole("alert")).toHaveTextContent(alert);
  const retry = await screen.findByRole("button", {
    name: "Retry reading new.png",
  });
  expect(screen.queryByText("Reading the replacement")).not.toBeInTheDocument();
  expect(screen.getByText("new.png")).toBeVisible();
  expect(screen.getByText("Draft for 2026-11-24")).toBeVisible();
  await user.click(retry);
  expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  expect(await screen.findByText("Draft for 2026-11-25")).toBeVisible();
  await waitFor(() =>
    expect(screen.queryByText("Draft for 2026-11-24")).toBeNull(),
  );
  expect(encodedSizes).toEqual([
    [400, 1000],
    [400, 1000],
  ]);
  const [, [failed], [retried]] = recognize.mock.calls;
  expect(failed.image).toBe(retried.image);
  expect(failed.history).toEqual([]);
  expect(retried.history).toEqual([]);
});

it("reads a PDF without opening the photo cropper", async () => {
  const user = userEvent.setup();
  recognize.mockResolvedValue(recognized("2026-12-02"));
  render(<ReceiptAssistantPage />);
  await user.upload(
    screen.getByLabelText("Choose receipt photo or PDF"),
    new File(["%PDF-1.4\n%%EOF"], "breakfast.pdf", { type: "application/pdf" }),
  );
  expect(await screen.findByText("Draft for 2026-12-02")).toBeVisible();
  expect(recognize.mock.calls[0][0].pdf).toBe(btoa("%PDF-1.4\n%%EOF"));
  expect(createImageBitmap).not.toHaveBeenCalled();
});

it("shows an unreadable PDF reply in the conversation and offers a retry", async () => {
  const user = userEvent.setup();
  const result = recognized("2026-12-02");
  recognize.mockResolvedValue({
    state: { ...result.state, draft: null },
    review: null,
    reply: { ...result.reply, text: "I couldn't read this receipt." },
  });
  render(<ReceiptAssistantPage />);
  await user.upload(
    screen.getByLabelText("Choose receipt photo or PDF"),
    new File(["%PDF-1.4\n%%EOF"], "unreadable.pdf", {
      type: "application/pdf",
    }),
  );

  expect(
    (await transcript().findByText("I couldn't read this receipt.")).closest(
      "li",
    ),
  ).toBeVisible();
  expect(screen.getByText("unreadable.pdf")).toBeVisible();
  expect(
    screen.getByRole("button", { name: "Retry reading unreadable.pdf" }),
  ).toBeVisible();
});

it("opens a review draft from a purchase described in chat", async () => {
  const user = userEvent.setup();
  recognize.mockResolvedValue(recognized("2026-12-02"));
  render(<ReceiptAssistantPage />);
  const purchase = "kenny 今日喺百佳買咗 $10 早餐";
  await user.type(screen.getByRole("textbox"), purchase);
  await user.click(screen.getByRole("button", { name: "Send" }));
  expect(await screen.findByText("Draft for 2026-12-02")).toBeVisible();
  expect(recognize.mock.calls[0][0].message.text).toBe(purchase);
});

it("saves from the inline review and shows the recorded transaction in the same conversation", async () => {
  const user = userEvent.setup();
  const result = recognized("2026-12-02");
  const draft = {
    date: "2026-12-02",
    newShop: null,
    discount: "0",
    shopId: "00000000-0000-4000-8000-000000000002",
    paidTotal: "10.00",
    lines: [
      {
        id: "00000000-0000-4000-8000-000000000003",
        label: "Tea",
        amount: "10.00",
        subtypeId: "00000000-0000-4000-8000-000000000004",
      },
    ],
  };
  recognize.mockResolvedValueOnce({
    ...result,
    state: { ...result.state, draft },
  });
  saveReceipt.mockResolvedValueOnce({
    id: "00000000-0000-4000-8000-000000000005",
    details: { transaction_date: "2026-11-30T16:30:00.000Z", price: 8 },
  });
  render(<ReceiptAssistantPage />);
  await user.type(screen.getByRole("textbox"), "Tea for $10");
  await user.click(screen.getByRole("button", { name: "Send" }));
  await user.click(
    await screen.findByRole("button", { name: "Confirm transaction" }),
  );

  const link = await screen.findByRole("link", { name: "View transaction" });
  expect(link).toHaveAttribute(
    "href",
    "/main/transactions/00000000-0000-4000-8000-000000000005/edit",
  );
  expect(screen.getByText("Tea for $10")).toBeVisible();
  expect(
    transcript().getByText(/Transaction saved for 2026-12-01.*8\.00/),
  ).toBeVisible();
  expect(
    screen.queryByRole("button", { name: "Confirm transaction" }),
  ).toBeNull();
  expect(saveReceipt).toHaveBeenCalledWith({
    draft,
    payeeId: result.state.viewerId,
    draftId: expect.any(String),
  });
});
