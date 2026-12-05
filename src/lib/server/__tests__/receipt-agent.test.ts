// @vitest-environment node
import {
  buildPaymentSubtypeCatalog,
  formatDraftForPrompt,
  resolveSubtypeId,
} from "@/lib/server/receipt-agent";
import type { ReceiptDraft } from "@/schemas/receipt.schema";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const groceryId = "00000000-0000-4000-8000-000000000001";
const snackId = "00000000-0000-4000-8000-000000000002";
const dailyId = "00000000-0000-4000-8000-000000000003";
const foodOtherId = "00000000-0000-4000-8000-000000000004";
const lifeOtherId = "00000000-0000-4000-8000-000000000005";
const ungroupedId = "00000000-0000-4000-8000-000000000006";
const draftOnlyId = "00000000-0000-4000-8000-000000000007";
const shopId = "00000000-0000-4000-8000-000000000008";
const lineId = "00000000-0000-4000-8000-000000000009";

const sampleRows = [
  { id: dailyId, name: "日常用品", payment_types: { name: "生活" } },
  { id: snackId, name: "零食", payment_types: { name: "飲食" } },
  { id: groceryId, name: "買餸", payment_types: { name: "飲食" } },
  { id: foodOtherId, name: "其他", payment_types: { name: "飲食" } },
  { id: lifeOtherId, name: "其他", payment_types: { name: "生活" } },
  { id: ungroupedId, name: "雜項", payment_types: null },
];

describe("payment subtype catalog", () => {
  it("groups payment subtypes by parent type and assigns deterministic short codes", () => {
    const catalog = buildPaymentSubtypeCatalog(sampleRows, null);

    expect(catalog.grouped).toEqual([
      {
        type: "生活",
        subtypes: [
          { code: "S1", name: "其他" },
          { code: "S2", name: "日常用品" },
        ],
      },
      {
        type: "飲食",
        subtypes: [
          { code: "S3", name: "其他" },
          { code: "S4", name: "買餸" },
          { code: "S5", name: "零食" },
        ],
      },
      {
        type: null,
        subtypes: [{ code: "S6", name: "雜項" }],
      },
    ]);

    expect(catalog.idToCode.get(groceryId)).toBe("S4");
    expect(catalog.idToCode.get(dailyId)).toBe("S2");
  });

  it("resolves short codes, valid UUIDs, and unambiguous names while rejecting unknown or ambiguous values", () => {
    const draft: ReceiptDraft = {
      shopId,
      newShop: null,
      date: "2026-12-05",
      discount: "0",
      paidTotal: "20.00",
      lines: [
        {
          id: lineId,
          label: "Legacy",
          amount: "20.00",
          subtypeId: draftOnlyId,
        },
      ],
    };
    const catalog = buildPaymentSubtypeCatalog(sampleRows, draft);

    expect(resolveSubtypeId("S4", catalog)).toBe(groceryId);
    expect(resolveSubtypeId(" s5 ", catalog)).toBe(snackId);
    expect(resolveSubtypeId(groceryId, catalog)).toBe(groceryId);
    expect(resolveSubtypeId(draftOnlyId, catalog)).toBe(draftOnlyId);
    expect(resolveSubtypeId("買餸", catalog)).toBe(groceryId);
    expect(resolveSubtypeId("飲食 / 其他", catalog)).toBe(foodOtherId);
    expect(resolveSubtypeId("生活 / 其他", catalog)).toBe(lifeOtherId);

    // Ambiguous bare name, invented codes, and empty inputs must resolve to null.
    expect(resolveSubtypeId("其他", catalog)).toBeNull();
    expect(resolveSubtypeId("S999", catalog)).toBeNull();
    expect(
      resolveSubtypeId("00000000-0000-4000-8000-000000000999", catalog),
    ).toBeNull();
    expect(resolveSubtypeId("", catalog)).toBeNull();
    expect(resolveSubtypeId(null, catalog)).toBeNull();
  });

  it("formats an existing draft for the prompt using subtypeCode instead of line UUIDs", () => {
    const catalog = buildPaymentSubtypeCatalog(sampleRows, null);
    const draft: ReceiptDraft = {
      shopId,
      newShop: null,
      date: "2026-12-05",
      discount: "1.50",
      paidTotal: "38.50",
      lines: [
        {
          id: lineId,
          label: "明治鮮奶",
          amount: "25.00",
          subtypeId: groceryId,
        },
        { id: lineId, label: "未知貨品", amount: "15.00", subtypeId: null },
      ],
    };

    expect(formatDraftForPrompt(draft, catalog)).toEqual({
      shopId,
      newShop: null,
      date: "2026-12-05",
      discount: "1.50",
      paidTotal: "38.50",
      lines: [
        { label: "明治鮮奶", amount: "25.00", subtypeCode: "S4" },
        { label: "未知貨品", amount: "15.00", subtypeCode: null },
      ],
    });
  });
});
