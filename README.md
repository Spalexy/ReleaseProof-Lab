# ReleaseProof Lab

ReleaseProof Lab compares a fixed manual test suite with an authored replay and a Luna Medium repair on a synthetic mobile-web checkout. Playwright runs each suite against the same healthy control and eight seeded defects. A TypeScript validator checks the proposed actions and assertions before Chromium runs them.

| Suite | Scenarios | Steps | Browser executions | Defects detected | Healthy false positives |
| --- | ---: | ---: | ---: | ---: | ---: |
| Fixed manual baseline | 6 | 39 | 54 | 4/8 | 0/6 |
| Authored offline replay | 6 | 40 | 54 | 8/8 | 0/6 |
| Luna Medium repair | 6 | 56 | 54 | 7/8 | 0/6 |

Luna Medium repaired a rejected plan. It caught four defects the manual suite missed, and missed an enabled Pay button for a viewer that the manual suite caught. The net gain was three defects. The recorded repair stayed blocked for human review. All three suites verified 13/13 weighted risk points and had zero browser interruptions in these runs.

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

1. **Selected build behavior** reports the assertions observed on the selected synthetic build. It shows required assertions passed, an observed functional defect, invalid input, or inconclusive evidence. Each suite has its own build result.
2. **Suite quality** evaluates the test suite against the healthy control and eight seeded defects. A seed is detected when an assertion fails on that seed and the same scenario passes on the healthy control. A missed seed escaped that suite. Missing, duplicate, contradictory or interrupted evidence makes suite quality unknown. Independently verified detections and weighted risk observations still count.
3. **Human review gate** requires passing build checks, adequate suite quality, and a valid manual benchmark control. Adequate quality requires complete evidence, zero healthy false positives, behavioral proof for all four contract risks and detection of all eight seeds. Clearing the gate permits human review. Release approval is a separate human decision.
4. **Scenario evidence** shows the action and assertion traces. The shared plan budget is six scenarios, 14 steps per scenario and 72 total steps. Coverage weights are 5 for payment idempotency, 3 for quote consent, 3 for viewer restrictions and 2 for offline recovery.

By default the selected build is the healthy variant. To exercise a known synthetic defect through the same entry point, run `npm run demo -- --build duplicate`. The benchmark still runs both suites across all nine variants. The replay can detect 8/8 seeds and still block review because assertions failed on the selected build. The manual baseline can pass all its checks on healthy and still block review because it detects 4/8 seeds.

## Local run history

```sh
npm run history
npm run compare -- <left-run-id> <right-run-id>
```

Each run reserves a unique ID and UTC start time. Its directory under `artifacts/local/history/<run-id>/` contains `record.json`, `report.json` and `report.html`. The record becomes visible to history commands after both reports are written. Failed and inconclusive runs remain available. Incomplete, damaged and unsupported records are reported and skipped by the list command. The project ignores local history in Git. The latest replay and live paths are convenience copies. Use the run directory to retrieve the matching reports for a specific run.

Comparison shows both runs’ baseline and candidate measurements, denominators, seed sets, suite status and review gate. A delta is right minus left. Deltas are suppressed when benchmark evidence is incomplete or when the records differ in benchmark, spec, schema, policy, budget, mode, effort, build, browser or platform. Different requested models are labeled and can be compared under matching conditions. Each record describes one run; a comparison of two runs is descriptive.

Records include the run mode and plan origin, requested model and effort, version and hash information, and the shared budget. Live token and cost usage are unknown. Authored replay makes no model request. Local reports contain synthetic execution evidence, validated plan steps and locally assigned IDs for live scenarios. Provider response text and raw runtime diagnostics are kept out of the new history. Checked-in replay and live artifacts are preserved historical evidence.

## Optional fresh live run

```sh
npm run demo -- --live --medium
```

This makes one fresh Luna Medium planning request through an existing ChatGPT Codex CLI login and writes `artifacts/local/live/report.html` and `report.json`. Omit `--medium` to request Low. The subprocess runs read-only with shell tools, web search, memories and subagents disabled. API key variables are removed. The planner sees the synthetic business rules, atomic actions, observation vocabulary and budget. Baseline scenarios, seeded implementations and execution results stay outside the prompt.

The benchmark always runs the manual suite. A rejected candidate records its validation issues and executes zero candidate scenarios. A blocked candidate returns exit code 1 after saving the run record and reports.

## Scope

The checkout, ledger and connectivity states are synthetic. Tests use Chromium with a Pixel 7 viewport against a loopback server. The results describe one controlled mobile-web benchmark and one recorded AI repair. See [LICENSE](LICENSE) for the original project files and the npm packages for their separate licenses.

[Playwright setup](https://playwright.dev/docs/intro) · [Playwright CI](https://playwright.dev/docs/ci) · [Codex CLI reference](https://developers.openai.com/codex/cli/reference/)
