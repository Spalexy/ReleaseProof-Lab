# ReleaseProof Lab

ReleaseProof Lab compares a fixed manual test suite with an authored replay and a Luna Medium repair on a synthetic mobile-web checkout. Playwright runs each suite against the same healthy control and eight seeded defects. A TypeScript validator checks the proposed actions and assertions before Chromium runs them.

| Suite | Scenarios | Steps | Browser executions | Defects detected | Healthy false positives |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed manual baseline | 6 | 39 | 54 | 4/8 | 0/6 |
| Authored offline replay | 6 | 40 | 54 | 8/8 | 0/6 |
| Luna Medium repair | 6 | 56 | 54 | 7/8 | 0/6 |

Luna Medium repaired a rejected plan. It caught four defects the manual suite missed, and missed an enabled Pay button for a viewer that the manual suite caught. The net gain was three defects. The release gate stayed blocked. All three suites verified 13/13 weighted risk points and had zero browser interruptions in these runs.

[Offline replay report](artifacts/replay.html) · [Luna Medium report](artifacts/live.html) · [Evidence and provenance](docs/verification.md) · [Инструкция на русском](docs/quickstart-ru.md)

## Run locally

Use Node.js 24+ and npm. The first two commands install pinned dependencies and Chromium. The tests and replay use the local browser and loopback.

```sh
npm ci
npx playwright install chromium
npm test
npm run demo
```

Open `artifacts/local/replay/report.html` in a browser. On macOS, use `open artifacts/local/replay/report.html`. On Linux, `npx playwright install --with-deps chromium` installs missing browser system dependencies. GitHub Actions runs the same tests and offline replay and uploads its HTML and JSON.

## Read the benchmark

1. **Suite quality** shows scenario and step budgets separately from browser executions. All suites cap submissions at six scenarios, 14 steps each and 72 total steps.
2. **Seed-by-seed comparison** shows each detection, miss or inconclusive result. A seed counts only when an assertion fails on that seed and the same scenario passes on the healthy control. The denominator is all eight seeded defects. Timeouts, missing or duplicate executions, and invalid evidence block readiness. Valid results from independent executions remain in the suite metrics.
3. **Scenario evidence** shows the exact action and assertion traces. Compare the viewer checks across suites. The AI plan verified zero payments after revoking access during a held payment. The manual suite also checked whether a viewer could see an enabled Pay button.
4. **Human review readiness** requires complete browser evidence, no false positives, a passing behavioral witness for each weighted risk, and no escaped seeds. Coverage weights are 5 for payment idempotency, 3 for quote consent, 3 for viewer restrictions and 2 for offline recovery. A passing witness is evidence about its tested conditions. Exact duplicate action and assertion sequences are rejected even when they use different scenario IDs.

## Optional fresh live run

```sh
npm run demo -- --live --medium
```

This makes one fresh Luna Medium planning request through an existing ChatGPT Codex CLI login and writes `artifacts/local/live/report.html` and `report.json`. Omit `--medium` to request Low. The subprocess runs read-only with shell tools, web search, memories and subagents disabled. API key variables are removed. The planner sees the synthetic business rules, atomic actions, observation vocabulary and budget. Baseline scenarios, seeded implementations and execution results stay outside the prompt.

The benchmark always runs the manual suite. A rejected candidate records its validation issues and executes zero candidate scenarios. A blocked candidate returns exit code 1 after saving both reports. Use `npm run demo -- --snapshot` to regenerate only the checked-in offline replay.

## Scope

The checkout, ledger and connectivity states are synthetic. Tests use Chromium with a Pixel 7 viewport against a loopback server. The results describe one controlled mobile-web benchmark and one recorded AI repair. See [LICENSE](LICENSE) for the original project files and the npm packages for their separate licenses.

[Playwright setup](https://playwright.dev/docs/intro) · [Playwright CI](https://playwright.dev/docs/ci) · [Codex CLI reference](https://developers.openai.com/codex/cli/reference/)
