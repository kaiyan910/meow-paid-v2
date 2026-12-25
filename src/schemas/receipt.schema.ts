import { idSchema } from "@/schemas/api.schema";
import { z } from "zod";

export const receiptRunTimeoutMs = 5 * 60 * 1000;
export const receiptPdfMaxBytes = 4 * 1024 * 1024;
export const receiptImageMaxBytes = 3 * 1024 * 1024;
export const receiptImageMaxDimension = 1000;
export const receiptImageTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
/** Bounds the encoded payload before the server checks its decoded size. */
function receiptBase64Schema(maxBytes: number) {
  return z
    .string()
    .min(4)
    .max(Math.ceil(maxBytes / 3) * 4)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/);
}
export const receiptPdfDataSchema = receiptBase64Schema(receiptPdfMaxBytes);
export const receiptImageSchema = z.object({
  mimeType: z.enum(receiptImageTypes),
  data: receiptBase64Schema(receiptImageMaxBytes),
});

export const receiptAmountSchema = z.string().regex(/^\d{0,9}(?:\.\d{0,2})?$/);
const newShopSchema = z.object({
  name: z.string().trim().max(120),
  categoryId: idSchema.nullable(),
});
export const receiptItemKindSchema = z.enum([
  "food_or_drink",
  "household",
  "service_or_fee",
  "other",
]);

const recognizedLineSchema = z.object({
  label: z.string().max(160),
  amount: receiptAmountSchema,
  subtypeId: idSchema.nullable(),
});
const modelRecognizedLineSchema = z.object({
  label: z.string().max(160),
  amount: receiptAmountSchema,
  itemKind: receiptItemKindSchema,
  subtypeCode: z.string().trim().max(120).nullable(),
});
const recognizedDraftSchema = z.object({
  shopId: idSchema.nullable(),
  newShop: newShopSchema.nullable(),
  date: z.union([z.iso.date(), z.literal("")]),
  discount: receiptAmountSchema,
  paidTotal: receiptAmountSchema,
  lines: recognizedLineSchema.array().max(120),
});
const modelRecognizedDraftSchema = recognizedDraftSchema.extend({
  lines: modelRecognizedLineSchema.array().max(120),
});
const modelRecognizedDraftParseSchema = recognizedDraftSchema.extend({
  lines: modelRecognizedLineSchema
    .extend({ itemKind: receiptItemKindSchema.optional() })
    .array()
    .max(120),
});

export const receiptDraftSchema = recognizedDraftSchema.extend({
  lines: recognizedLineSchema.extend({ id: idSchema }).array().max(120),
});
export type ReceiptDraft = z.infer<typeof receiptDraftSchema>;
export type ReceiptImage = z.infer<typeof receiptImageSchema>;

export const receiptAgentResultSchema = z.object({
  reply: z.string().min(1).max(1800),
  draft: recognizedDraftSchema.nullable(),
  payeeName: z.string().trim().min(1).max(120).nullable().optional(),
  newPurchase: z.boolean().optional(),
});

/** Model-facing output schema that asks for itemKind and subtypeCode before server-side UUID mapping. */
export const receiptAgentModelResultSchema = receiptAgentResultSchema.extend({
  draft: modelRecognizedDraftSchema.nullable(),
});

/** Runtime parser for model output, allowing follow-up edits to omit itemKind. */
export const receiptAgentModelParseSchema = receiptAgentResultSchema.extend({
  draft: modelRecognizedDraftParseSchema.nullable(),
});

export const receiptAgentStateSchema = z.object({
  draft: receiptDraftSchema.nullable(),
  locale: z.enum(["en", "zh"]),
});
export const receiptAgentSnapshotSchema = receiptAgentStateSchema.extend({
  viewerId: idSchema,
  payeeMatch: idSchema.nullable().optional(),
  newPurchase: z.boolean().optional(),
});

export const receiptConfirmSchema = z.object({
  draftId: idSchema,
  payeeId: idSchema,
  draft: receiptDraftSchema,
});
