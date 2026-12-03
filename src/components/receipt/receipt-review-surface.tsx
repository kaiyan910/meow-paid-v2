import { A2uiSurface, createComponentImplementation } from "@a2ui/react";
import { Catalog, MessageProcessor } from "@a2ui/web_core";
import { CommonSchemas } from "@a2ui/web_core/v1_0";
import {
  type ComponentProps,
  createContext,
  useContext,
  useEffect,
  useMemo,
} from "react";
import { z } from "zod3";

import {
  type ReceiptReviewMessages,
  receiptConfirmAction,
  receiptReviewCatalog,
  receiptReviewComponent,
  receiptReviewId,
} from "@/lib/receipt-review-surface";
import { ReceiptReview } from "./receipt-review";

type ReviewProps = ComponentProps<typeof ReceiptReview>;
const ReviewContext = createContext<Omit<ReviewProps, "onConfirm"> | null>(
  null,
);

const ReviewComponent = createComponentImplementation(
  {
    name: receiptReviewComponent,
    schema: z.object({ confirm: CommonSchemas.Action }),
  },
  function BoundReview({ props }) {
    const review = useContext(ReviewContext);
    return review && <ReceiptReview {...review} onConfirm={props.confirm} />;
  },
);

const catalog = new Catalog(receiptReviewCatalog, "1.0", [ReviewComponent], []);

/** Mounts the agent's A2UI surface and routes confirmation through the existing save flow. */
export function ReceiptReviewSurface({
  messages,
  onConfirm,
  ...review
}: ReviewProps & { messages: ReceiptReviewMessages }) {
  const surface = useMemo(() => {
    const processor = new MessageProcessor([catalog]);
    processor.processMessages(messages);
    return processor.model.surfacesMap.get(receiptReviewId);
  }, [messages]);

  useEffect(() => {
    const subscription = surface?.onAction.subscribe((action) => {
      if (
        action.name === receiptConfirmAction &&
        action.sourceComponentId === "root"
      ) {
        onConfirm();
      }
    });
    return () => subscription?.unsubscribe();
  }, [surface, onConfirm]);

  if (!surface) return null;
  return (
    <ReviewContext.Provider value={review}>
      <A2uiSurface surface={surface} />
    </ReviewContext.Provider>
  );
}
