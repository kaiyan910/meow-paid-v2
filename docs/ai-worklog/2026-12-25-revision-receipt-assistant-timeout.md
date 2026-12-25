# Five-minute receipt assistant timeout

The browser now limits each receipt request to five minutes, including upload and streamed replies. The API declares a 300-second duration and gives the agent a five-minute deadline shared by model calls and lookups. Both paths report `receipt_timeout`. The English and Traditional Chinese alerts explain why the connection closed. An unsuccessful upload keeps its retry action and the previous draft.

The client distinguishes the deadline from navigation cancellation. It only displays translated messages for recognized errors. Authentication, upload limits, RLS and receipt storage are unchanged. The timers do not update React state while waiting.

All 40 Vitest tests, TypeScript and Biome checks on changed files passed. Simulated time verified the client and server abort at 300 seconds. The client also recognized a replayed server timeout event. UI tests covered retry and ordinary connection failures. The live host, proxy and OpenRouter were not exercised.

Repository lint passed. Turbopack could not bind its worker port on either attempt. The Webpack production build passed and its functions manifest lists `maxDuration` of 300 for `/api/receipt-agent`.
