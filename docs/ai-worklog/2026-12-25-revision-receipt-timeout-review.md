# Receipt image analysis timeout review

Traced the receipt route, agent, AG-UI client and assistant page. The route declares a 60-second maximum duration. After request validation and message preparation, the agent shares a single 55-second abort signal across model calls and catalog lookups. Streamed content does not reset that timer.

The UI has no separate inactivity timer. A failed run, interrupted connection or invalid result can all trigger `receipt.runFailed`. This review covered the local source only. No runtime settings or application code changed.
