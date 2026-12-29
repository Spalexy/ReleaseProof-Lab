# Benchmark evidence

The fixed manual suite, authored replay, and live repair use the same synthetic checkout, action budget, and Playwright matrix. Each measured suite runs six independent scenarios on the healthy control and eight single-defect variants, for 54 browser executions. The archived runs used Chromium 161.0.8219.4 on macOS arm64.

- **Manual baseline:** 4/8 defects detected, 13/13 weighted risk, 0/6 healthy false positives, zero interruptions.
- **Authored replay:** 8/8 detected, 13/13 weighted risk, 0/6 healthy false positives, zero interruptions. [HTML](../artifacts/replay.html) · [JSON](../artifacts/replay.json)
- **Luna Medium repair:** 7/8 detected, 13/13 weighted risk, 0/6 healthy false positives, zero interruptions. It uniquely detected overlapping submissions, reload plus retry, access revoked during a held payment, and stale approval. The baseline uniquely detected the enabled viewer Pay button. Net difference was three defects. [HTML](../artifacts/live.html) · [JSON](../artifacts/live.json)

## Model provenance

The initial Luna Low plan failed validation. Its first repair also failed because one scenario exceeded the 14-step cap and another tried to approve an order already paid. A separately authorized Low follow-up shortened the long scenario and repeated the approval error. None of those rejected candidates had browser metrics.

Luna Medium received the same pinned prior repair, prompt and validation findings used for the Low follow-up. The unchanged validator accepted its revision. The browser matrix still found one missed seed, so the release gate returned Blocked. Sol was reserved for an unsuccessful Luna Medium plan and was not called.

1. [Initial rejected submission](../artifacts/history/initial-rejected.json)
2. [First rejected repair](../artifacts/history/repair-rejected.json)
3. [Rejected Low follow-up](../artifacts/history/followup-low-rejected.json)
4. [Measured Medium repair](../artifacts/live.json)

The archived JSON files preserve their original bytes, timestamps, prompt IDs, and captured source paths. The automated evidence test verifies their SHA-256 checksums and the link between each repair and its input. The checked-in live HTML is rendered from the archived Medium JSON. The rebuilt replay generates fresh browser evidence without calling a model.
