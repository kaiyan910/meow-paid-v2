# Receipt review date alignment

The receipt review used a padded native date input in a two-column grid. On iOS, the date control could extend beyond its column and overlap the payee selector. The receipt review now uses the app's Calendar and Popover controls with a trigger that fills its column at the same height as the payee selector. The receipt draft continues to store the selected day as `YYYY-MM-DD`.

Verified with Playwright WebKit in Traditional Chinese at 320 px, 402 px, and 1280 px. The controls had matching widths and heights with a gap between them. Selecting a new date and confirming a receipt worked with mocked API responses. All 34 tests, TypeScript, and Biome passed. [WebKit issue 301648](https://bugs.webkit.org/show_bug.cgi?id=301648)
