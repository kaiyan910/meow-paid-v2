# Receipt PDFs and purchases described in chat

The receipt assistant accepts PDFs up to 4 MB and sends them as inline documents on the upload turn. The API checks the request size and PDF markers before contacting OpenRouter. Photos retain their existing crop step.

A purchase described in chat opens the existing transaction review form. The prompt supplies the current Hong Kong date, and the server resolves explicitly named payers against visible profiles. An ambiguous or missing match leaves the payer selector empty. All inputs use the existing confirmation endpoint.

The screen and API tests cover both new inputs, PDF transport, rejection of a mislabeled document, and missing, unique and ambiguous payer matches. Model responses and profile data are simulated.

A follow-up upload check found that the local production bundle still enforced the previous 3 MB picker limit. Rebuilding with `pnpm exec next build --webpack` updated the compiled limit from 3,145,728 to 4,194,304 bytes. A 3,171,168-byte PDF passed the current picker and API tests locally with the model transport mocked.
