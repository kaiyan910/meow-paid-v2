import { z } from "zod";

export const receiptReviewEvent = "meowpaid.receipt.a2ui";
export const receiptReviewCatalog =
  "https://meowpaid.app/catalogs/receipt-review";
export const receiptReviewId = "receipt-review";
export const receiptReviewComponent = "ReceiptReview";
export const receiptConfirmAction = "confirm_receipt";

// Only the built-in review and its explicit confirmation action can be streamed.
export const receiptReviewMessagesSchema = z.tuple([
  z.strictObject({
    version: z.literal("1.0"),
    createSurface: z.strictObject({
      surfaceId: z.literal(receiptReviewId),
      catalogId: z.literal(receiptReviewCatalog),
    }),
  }),
  z.strictObject({
    version: z.literal("1.0"),
    updateComponents: z.strictObject({
      surfaceId: z.literal(receiptReviewId),
      components: z.tuple([
        z.strictObject({
          id: z.literal("root"),
          component: z.literal(receiptReviewComponent),
          confirm: z.strictObject({
            event: z.strictObject({ name: z.literal(receiptConfirmAction) }),
          }),
        }),
      ]),
    }),
  }),
]);
export type ReceiptReviewMessages = z.infer<typeof receiptReviewMessagesSchema>;

export const receiptReviewMessages: ReceiptReviewMessages = [
  {
    version: "1.0",
    createSurface: {
      surfaceId: receiptReviewId,
      catalogId: receiptReviewCatalog,
    },
  },
  {
    version: "1.0",
    updateComponents: {
      surfaceId: receiptReviewId,
      components: [
        {
          id: "root",
          component: receiptReviewComponent,
          confirm: { event: { name: receiptConfirmAction } },
        },
      ],
    },
  },
];
