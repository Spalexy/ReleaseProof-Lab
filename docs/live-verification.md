# Live Codex evidence

The [original live report](../artifacts/live-plan-rejected-triage.html) was captured on macOS arm64 with Chromium 161.0.8219.4. It preserves the output of `npm run demo -- --live --live-triage` from 29 December 2026 at 20:14 UTC. Codex CLI 0.180.0 used an existing ChatGPT login and requested `gpt-6-luna` at low effort.

The model produced a requirement review and a valid four-scenario plan. Playwright executed it against the control and four seeded variants. It detected 4/4 seeds, verified 13/13 weighted risk points, and reported 0/4 healthy false positives and zero interruptions across 20 scenario runs. All four seeded variants were blocked. The healthy control reached human review.

Then the triage model produced a response which the original validator rejected with `Triage response has an invalid or duplicate evidence reference`. The command returned exit code 1. That message covered evidence keys and explanation validation in the original implementation. The rejected response body was not retained, so the precise cause remains unknown. The browser evidence and release decision remain available in the [original JSON](../artifacts/live-plan-rejected-triage.json).

The triage-only command uses the exact preserved report, checked against its pinned SHA-256. The updated prompt and output schema enumerate the evidence keys. The validator requires each key once and bounds and checks the explanation. The command creates an exclusive local receipt, so an existing receipt blocks another request from the same checkout. This command may use one response from the existing ChatGPT allowance.

```sh
npm run triage:retry
```

Source SHA-256: `21494dfdcb5c89d0085b0b3058c7019e5c6f6418f2470692bfb7f84e6ac18c15`.

## Retry result

The one triage-only retry exited successfully and returned five hypotheses for the five captured observations. Its [validated response and provenance](../artifacts/live-triage-retry.json) record Luna low and prompt version `releaseproof-triage/2`. The [combined live dashboard](../artifacts/live-report.html) shows that response alongside the original browser evidence. Browser tests and release decisions in this dashboard come from the original live plan run.

The offline scenario is a useful human-review example. The model mentioned a debit after reconnection, but the failed `paymentCount:0` assertion was observed before the `online` action. The cited evidence is authentic and the hypothesis needs revision. Shape and citation validation cannot verify a causal explanation.
