import { POST, maxDuration } from "@/app/api/receipt-agent/route";
import { runReceiptTurn } from "@/lib/receipt-client";
import type { ReceiptMessage } from "@/store/receipt.store";
// @vitest-environment node
import { NextRequest } from "next/server";
import sharp from "sharp";
import { afterEach, expect, it, vi } from "vitest";

const payer = "00000000-0000-4000-8000-000000000001";
const shop = "00000000-0000-4000-8000-000000000002";
const food = "00000000-0000-4000-8000-000000000003";
const daily = "00000000-0000-4000-8000-000000000004";
const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/server/supabase", () => ({
  getVerifiedUserId: async () => payer,
  createRequestSession: () => ({
    supabase: { from: mocks.from },
    respond: (response: Response) => response,
  }),
}));

const modelDraft = {
  shopId: shop,
  newShop: null,
  date: "2026-11-24",
  discount: "0",
  paidTotal: "12.35",
  lines: [
    {
      label: "Tea",
      amount: "12.35",
      itemKind: "food_or_drink",
      subtypeCode: "S2",
    },
  ],
};

function mockCatalogTables(overrides?: Partial<Record<string, unknown[]>>) {
  mocks.from.mockImplementation((table: string) => {
    const query = {
      select: () => query,
      order: () => query,
      range: () => query,
      ilike: () => query,
      limit: () => query,
      abortSignal: async () => ({
        data:
          overrides?.[table] ??
          (table === "shops"
            ? [{ id: shop, name: "Market" }]
            : table === "payment_subtypes"
              ? [
                  {
                    id: daily,
                    name: "日常用品",
                    payment_types: { name: "生活" },
                  },
                  {
                    id: food,
                    name: "飲品",
                    payment_types: { name: "飲食" },
                  },
                ]
              : []),
        error: null,
      }),
    };
    return query;
  });
}

function modelResponse(
  output: string | Array<{ name: string; args: unknown }>,
  pause?: Promise<void>,
) {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      async start(controller) {
        const send = (delta: object, finishReason: string | null = null) => {
          const chunk = {
            id: "test-completion",
            object: "chat.completion.chunk",
            created: 1,
            model: "test/model",
            choices: [{ index: 0, finish_reason: finishReason, delta }],
          };
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(chunk)}\n\n`),
          );
        };
        send({ role: "assistant" });
        if (typeof output === "string") {
          const split = pause ? output.indexOf("\\udc31") : output.length;
          send({ content: output.slice(0, split) });
          if (pause) {
            await pause;
            send({ content: output.slice(split) });
          }
        } else {
          send({
            tool_calls: output.map(({ name, args }, index) => ({
              index,
              id: `call_${index}`,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            })),
          });
        }
        send({}, typeof output === "string" ? "stop" : "tool_calls");
        controller.enqueue(encoder.encode("data: [DONE]\n\n"));
        controller.close();
      },
    }),
    { headers: { "Content-Type": "text/event-stream" } },
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

/** Make native abort deadlines advance with the test clock. */
function useReceiptClock() {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException("Timeout", "TimeoutError")),
      ms,
    );
    return controller.signal;
  });
}

/** Simulate a network request that only settles on disconnect. */
function stallRequest() {
  const aborted = vi.fn();
  vi.stubGlobal(
    "fetch",
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => {
        init.signal?.addEventListener("abort", () => {
          aborted();
          reject(init.signal?.reason);
        });
      }),
  );
  return aborted;
}

it("stops a stalled model after five minutes and sends a timeout event", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_RECEIPT_MODEL", "test/model");
  mockCatalogTables();
  useReceiptClock();
  const aborted = stallRequest();
  const response = await POST(
    new NextRequest("http://localhost/api/receipt-agent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-meowpaid": "1" },
      body: JSON.stringify({
        threadId: crypto.randomUUID(),
        runId: crypto.randomUUID(),
        state: { draft: null, locale: "en" },
        messages: [{ role: "user", content: "Tea $12" }],
      }),
    }),
  );
  await vi.advanceTimersByTimeAsync(299_999);
  expect(aborted).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(aborted).toHaveBeenCalledOnce();
  expect(maxDuration).toBeGreaterThanOrEqual(300);

  // Replay the server stream before the browser's own deadline can fire.
  vi.stubGlobal("fetch", async () => response);
  const timedOut = expect(readReceipt(new AbortController())).rejects.toThrow(
    "receipt_timeout",
  );
  await vi.advanceTimersByTimeAsync(100);
  await timedOut;
});

/** Submit an image through the real receipt client against the stubbed API. */
function readReceipt(abortController: AbortController) {
  return runReceiptTurn({
    threadId: crypto.randomUUID(),
    history: [],
    message: {
      id: crypto.randomUUID(),
      role: "user",
      text: "Read this receipt",
    },
    image: { mimeType: "image/png", data: "AAAA" },
    draft: null,
    locale: "zh",
    abortController,
  });
}

it("disconnects after five minutes even when the API never responds", async () => {
  useReceiptClock();
  const aborted = stallRequest();
  const abortController = new AbortController();
  const timedOut = expect(readReceipt(abortController)).rejects.toThrow(
    "receipt_timeout",
  );
  await vi.advanceTimersByTimeAsync(299_999);
  expect(aborted).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(aborted).toHaveBeenCalledOnce();
  expect(abortController.signal.aborted).toBe(false);
  await timedOut;
});

it("streams the receipt reply before the draft is complete and applies later corrections without re-uploading the image", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_RECEIPT_MODEL", "test/model");
  vi.stubEnv("LANGSMITH_TRACING", "true");
  mockCatalogTables();
  const modelRequests: string[] = [];
  const requestBodies: string[] = [];
  let releaseDraft: (() => void) | undefined;
  const remainingDraft = new Promise<void>((resolve) => {
    releaseDraft = resolve;
  });
  vi.stubGlobal("fetch", async (resource: string, init: RequestInit) => {
    if (resource === "/api/receipt-agent") {
      requestBodies.push(String(init.body));
      return POST(
        new NextRequest(`http://localhost${resource}`, {
          ...init,
          signal: init.signal ?? undefined,
        }),
      );
    }
    expect(resource).toBe("https://openrouter.ai/api/v1/chat/completions");
    modelRequests.push(String(init.body));
    const payload = JSON.parse(String(init.body)) as {
      stream: boolean;
      temperature: number;
      messages: Array<{ role: string; content: string }>;
      tools: Array<{ function: { name: string } }>;
    };
    expect(payload.stream).toBe(true);
    expect(payload.temperature).toBe(0.1);
    expect(payload.tools.map(({ function: { name } }) => name)).toEqual([
      "list_shops",
      "list_shop_categories",
    ]);
    expect(payload.messages[0].content).toContain('"type":"飲食"');
    expect(payload.messages[0].content).toContain('"code":"S2","name":"飲品"');
    expect(payload.messages[0].content).toContain("日常用品");
    if (modelRequests.length === 1) {
      return modelResponse([
        { name: "list_shops", args: { search: "Market", offset: 0 } },
      ]);
    }
    if (modelRequests.length === 2) {
      return modelResponse(
        JSON.stringify({ reply: '收據 "茶" 🐱。', draft: modelDraft }).replace(
          "🐱",
          "\\ud83d\\udc31",
        ),
        remainingDraft,
      );
    }
    expect(payload.messages[0].content).toContain('"subtypeCode":"S2"');
    return modelResponse(
      JSON.stringify({
        draft: {
          ...modelDraft,
          date: "2026-11-25",
          lines: [{ label: "Tea", amount: "12.35", subtypeCode: "S2" }],
        },
        reply: "Updated the receipt date.",
      }),
    );
  });

  const threadId = crypto.randomUUID();
  const image = {
    mimeType: "image/png",
    data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jMHsAAAAASUVORK5CYII=",
  } as const;
  const upload: ReceiptMessage = {
    id: crypto.randomUUID(),
    role: "user",
    text: "Read my receipt",
  };
  const onReply = vi.fn();
  const firstRun = runReceiptTurn({
    threadId,
    history: [],
    message: upload,
    image,
    draft: null,
    locale: "en",
    abortController: new AbortController(),
    onReply,
  });
  void firstRun.catch(() => undefined);
  try {
    await vi.waitFor(() =>
      expect(onReply).toHaveBeenCalledWith({
        id: expect.any(String),
        role: "assistant",
        text: '收據 "茶" ',
      }),
    );
  } finally {
    releaseDraft?.();
  }
  const first = await firstRun;
  expect(onReply.mock.calls.map(([reply]) => reply.text)).toEqual([
    '收據 "茶" ',
    '收據 "茶" 🐱。',
  ]);
  expect(onReply.mock.lastCall?.[0]).toEqual(first.reply);
  expect(first.state.viewerId).toBe(payer);
  expect(first.state.draft?.shopId).toBe(shop);
  expect(first.state.draft?.lines[0].subtypeId).toBe(food);
  expect("itemKind" in (first.state.draft?.lines[0] ?? {})).toBe(false);
  expect(first.review).toMatchObject([
    { version: "1.0", createSurface: { surfaceId: "receipt-review" } },
    {
      version: "1.0",
      updateComponents: {
        surfaceId: "receipt-review",
        components: [{ component: "ReceiptReview" }],
      },
    },
  ]);
  expect(mocks.from.mock.calls.map(([table]) => table)).toEqual([
    "payment_subtypes",
    "shops",
  ]);
  expect(modelRequests[0]).toContain(`data:image/png;base64,${image.data}`);

  const change: ReceiptMessage = {
    id: crypto.randomUUID(),
    role: "user",
    text: "The date should be November 25",
  };
  const edited = await runReceiptTurn({
    threadId,
    history: [upload, first.reply],
    message: change,
    draft: first.state.draft,
    locale: "en",
    abortController: new AbortController(),
  });
  expect(edited.state.draft?.date).toBe("2026-11-25");
  expect(edited.state.draft?.lines[0].subtypeId).toBe(food);
  expect(edited.reply.text).toBe("Updated the receipt date.");
  expect(requestBodies[1]).not.toContain(image.data);
  expect(modelRequests[2]).not.toContain(image.data);
});

it("reports a failed run when the draft JSON is cut off after the reply", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_RECEIPT_MODEL", "test/model");
  mockCatalogTables();
  vi.stubGlobal("fetch", async (resource: string, init: RequestInit) => {
    if (resource === "/api/receipt-agent")
      return POST(
        new NextRequest(`http://localhost${resource}`, {
          ...init,
          signal: init.signal ?? undefined,
        }),
      );
    expect(resource).toBe("https://openrouter.ai/api/v1/chat/completions");
    return modelResponse('{"reply":"Here is the updated draft.","draft":');
  });

  const onReply = vi.fn();
  await expect(
    runReceiptTurn({
      threadId: crypto.randomUUID(),
      history: [],
      message: {
        id: crypto.randomUUID(),
        role: "user",
        text: "Update the draft",
      },
      draft: null,
      locale: "en",
      abortController: new AbortController(),
      onReply,
    }),
  ).rejects.toThrow("receipt_run_failed");
  expect(onReply).toHaveBeenCalledWith({
    id: expect.any(String),
    role: "assistant",
    text: "Here is the updated draft.",
  });
});

it.each([
  [1001, 40],
  [40, 1001],
])(
  "rejects a %i × %i receipt image before contacting OpenRouter",
  async (width, height) => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const image = await sharp({
      create: { width, height, channels: 3, background: "white" },
    })
      .png()
      .toBuffer();
    const response = await POST(
      new NextRequest("http://localhost/api/receipt-agent", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-meowpaid": "1" },
        body: JSON.stringify({
          threadId: crypto.randomUUID(),
          runId: crypto.randomUUID(),
          state: { draft: null, locale: "en" },
          messages: [
            {
              role: "user",
              content: [
                { type: "text", text: "Read this receipt" },
                {
                  type: "image",
                  source: {
                    type: "data",
                    mimeType: "image/png",
                    value: image.toString("base64"),
                  },
                },
              ],
            },
          ],
        }),
      }),
    );
    expect(response.status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  },
);

function pdfOfSize(size: number) {
  const bytes = Buffer.alloc(size, " ");
  bytes.write("%PDF-1.4\n");
  bytes.write("%%EOF", size - 5);
  return bytes.toString("base64");
}

it("forwards a 4 MB PDF to OpenRouter as an inline file and returns a review draft", async () => {
  vi.stubEnv("OPENROUTER_API_KEY", "test-key");
  vi.stubEnv("OPENROUTER_RECEIPT_MODEL", "test/model");
  mockCatalogTables();
  const pdf = pdfOfSize(4 * 1024 * 1024);
  let payload: unknown;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url === "/api/receipt-agent")
      return POST(
        new NextRequest(`http://localhost${url}`, {
          ...init,
          signal: init.signal ?? undefined,
        }),
      );
    payload = JSON.parse(String(init.body)).messages.at(-1).content;
    return modelResponse(
      JSON.stringify({ reply: "Review your receipt.", draft: modelDraft }),
    );
  });
  const result = await runReceiptTurn({
    threadId: crypto.randomUUID(),
    history: [],
    message: {
      id: crypto.randomUUID(),
      role: "user",
      text: "Read this receipt",
    },
    pdf,
    draft: null,
    locale: "en",
    abortController: new AbortController(),
  });
  expect(payload).toContainEqual({
    type: "file",
    file: {
      filename: "receipt.pdf",
      file_data: `data:application/pdf;base64,${pdf}`,
    },
  });
  expect(result.state.draft?.paidTotal).toBe("12.35");
});

it.each([0, 1, 2])(
  "resolves a named payer only for one visible match (%i matches)",
  async (count) => {
    vi.stubEnv("OPENROUTER_API_KEY", "test-key");
    vi.stubEnv("OPENROUTER_RECEIPT_MODEL", "test/model");
    const profileQuery = {
      select: () => profileQuery,
      ilike: vi.fn(() => profileQuery),
      limit: () => profileQuery,
      abortSignal: async () => ({
        data: Array.from({ length: count }, () => ({
          user_id: payer,
          display_name: "Kenny",
        })),
        error: null,
      }),
    };
    const subtypeQuery = {
      select: () => subtypeQuery,
      order: () => subtypeQuery,
      range: () => subtypeQuery,
      abortSignal: async () => ({
        data: [{ id: food, name: "飲品", payment_types: { name: "飲食" } }],
        error: null,
      }),
    };
    mocks.from.mockImplementation((table: string) =>
      table === "profiles" ? profileQuery : subtypeQuery,
    );
    const purchase = "kenny 今日喺百佳買咗 $10 早餐";
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      if (url === "/api/receipt-agent")
        return POST(
          new NextRequest(`http://localhost${url}`, {
            ...init,
            signal: init.signal ?? undefined,
          }),
        );
      const messages = JSON.parse(String(init.body)).messages;
      expect(messages[0].content).toMatch(
        /Current Hong Kong date: \d{4}-\d{2}-\d{2}/,
      );
      expect(messages.at(-1).content).toBe(purchase);
      return modelResponse(
        JSON.stringify({
          reply: "請核對草稿。",
          draft: {
            ...modelDraft,
            paidTotal: "10",
            lines: [
              {
                label: "早餐",
                amount: "10",
                itemKind: "food_or_drink",
                subtypeCode: null,
              },
            ],
          },
          payeeName: "kenny",
          newPurchase: true,
        }),
      );
    });
    const result = await runReceiptTurn({
      threadId: crypto.randomUUID(),
      history: [],
      message: { id: crypto.randomUUID(), role: "user", text: purchase },
      draft: null,
      locale: "zh",
      abortController: new AbortController(),
    });
    expect(profileQuery.ilike).toHaveBeenCalledWith("display_name", "kenny");
    expect(result.state.payeeMatch).toBe(count === 1 ? payer : null);
    expect(result.state.draft?.lines[0].amount).toBe("10");
  },
);

it.each([
  ["a non-PDF document", Buffer.from("plain text").toString("base64")],
  ["a PDF one byte over 4 MB", pdfOfSize(4 * 1024 * 1024 + 1)],
])("rejects %s before calling the model", async (_description, data) => {
  const fetch = vi.fn();
  vi.stubGlobal("fetch", fetch);
  const response = await POST(
    new NextRequest("http://localhost/api/receipt-agent", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-meowpaid": "1" },
      body: JSON.stringify({
        threadId: crypto.randomUUID(),
        runId: crypto.randomUUID(),
        state: { draft: null, locale: "en" },
        messages: [
          {
            role: "user",
            content: [
              { type: "text", text: "Read this receipt" },
              {
                type: "document",
                source: {
                  type: "data",
                  mimeType: "application/pdf",
                  value: data,
                },
              },
            ],
          },
        ],
      }),
    }),
  );
  expect(response.status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});
