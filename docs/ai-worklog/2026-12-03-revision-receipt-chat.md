# Receipt assistant chat

Variant A was selected. The receipt assistant occupies a standalone page at its existing authenticated route. Uploaded photos and PDFs appear as outgoing messages, the assistant streams its reply on the left, and the draft is reviewed and confirmed in the conversation.

The receipt agent sends the A2UI review declaration over AG-UI after its validated draft. The A2UI catalog renders the existing receipt review controls. Confirming saves through the existing receipt endpoint and shows a link to the recorded transaction in the chat. The summary reads back the saved values so retries report the transaction recorded by the server. The message transcript stays in the page session and is separate from the assistant's current purchase context. Receipt previews are released when their review finishes or is replaced.

The comparison prototype is preserved on the local `prototype/receipt-chat` branch at `76d2fcc`.

Verified the integrated flow in Chrome at desktop and mobile widths with mocked API responses. All 34 tests, TypeScript, Biome, and the Webpack production build passed. The sandboxed Turbopack build could not bind its worker port.
