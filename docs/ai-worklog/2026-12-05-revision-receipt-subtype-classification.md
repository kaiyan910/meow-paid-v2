# Improve receipt item payment subtype classification

## Problem
The receipt assistant frequently classified clearly edible supermarket and grocery items as daily necessities (日常用品). Root causes in the previous implementation:
- `list_payment_subtypes` searched only `payment_subtypes.name` via `ilike`, missing parent `payment_types.name` and risking incomplete visibility of food subtypes.
- The system prompt had no item-level classification guidance, allowing merchant-type anchoring (supermarket → 日常用品) and catch-all fallback behavior.
- The model output raw subtype UUIDs directly without first classifying the item kind, increasing copy/repetition bias across receipt lines.
- `ChatOpenRouter` used default sampling temperature without pinning a low temperature for structured extraction and classification.

## Changes
1. **Grouped upfront subtype catalog ([receipt-agent.ts](../../src/lib/server/receipt-agent.ts))**: Loaded user-visible `payment_subtypes` (up to 500 rows under request RLS) once per run, grouped by `payment_types.name`, assigned deterministic short codes (`S1`, `S2`, ...), and injected the JSON catalog into the system prompt. Removed the redundant `list_payment_subtypes` tool while keeping `list_shops` and `list_shop_categories`.
2. **Explicit classification rules ([receipt-agent.ts](../../src/lib/server/receipt-agent.ts))**: Added system prompt rules instructing the assistant to classify each line by the item itself (never the merchant type), restrict 日常用品 to non-edible consumables, decode common Hong Kong brands/abbreviations, and prefer `null` over catch-all fallback when ambiguous.
3. **Structured `itemKind` + `subtypeCode` model schema ([receipt.schema.ts](../../src/schemas/receipt.schema.ts))**: Added `receiptItemKindSchema`, `receiptAgentModelResultSchema` (requiring `itemKind` before `subtypeCode` in the prompt JSON schema), and `receiptAgentModelParseSchema` (allowing follow-up edits to omit `itemKind`). Mapped `subtypeCode` back to RLS-validated UUIDs server-side via `resolveSubtypeId`, translated existing drafts to `subtypeCode` via `formatDraftForPrompt`, and stripped `itemKind` before returning `ReceiptDraft`.
4. **Low temperature ([receipt-agent.ts](../../src/lib/server/receipt-agent.ts))**: Configured `temperature: 0.1` on `ChatOpenRouter`.
5. **Tests**: Added unit tests in [receipt-agent.test.ts](../../src/lib/server/__tests__/receipt-agent.test.ts) and updated end-to-end assertions in [round-trip.test.ts](../../src/app/api/receipt-agent/__tests__/round-trip.test.ts).

## Security & Verification
- Verified RLS scoping on `payment_subtypes` load (request-scoped Supabase client, `.range(0, 499)`, `.abortSignal(signal)`), JSON encoding of untrusted catalog names, Zod boundary validation, and strict server-side ID resolution (unknown/ambiguous codes resolve to `null`).
- `biome check .`, `tsc --noEmit`, and `vitest run` (9 test files, 37 tests) all passed.
