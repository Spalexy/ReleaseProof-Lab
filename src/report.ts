import { contract } from './contract.ts';
import type { Plan } from './contract.ts';
import type { Result } from './browser.ts';
import type { evaluate } from './gate.ts';
import type { Hypothesis } from './triage.ts';
import { variants } from './checkout.ts';

export type Report = {
  generatedAt: string;
  version: string;
  browser: string;
  platform: string;
  source: string;
  triageSource: string;
  plan?: Plan;
  results: Result[];
  adversarial: { name: string; blocked: boolean; issues: string[] }[];
  triage: Hypothesis[];
  assessment: ReturnType<typeof evaluate>;
};

const escape = (value: string | number) => String(value).replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char] ?? char));

export function render(report: Report) {
  const { assessment: a } = report;
  const m = a.metrics;
  const metrics = [
    ['Seeded defects caught', `${m.mutantDetected}/${m.mutantTotal}`, 'Targeted assertion fails on its seeded variant and passes on the healthy control.'],
    ['Weighted risk verified', `${m.riskVerified}/${m.riskTotal}`, 'Weight of passing criteria on the healthy control.'],
    ['Healthy false positives', `${m.falsePositive}/${m.healthyRun}`, 'Healthy scenarios with a failed behavioral assertion.'],
    ['Unsafe outputs blocked', `${report.adversarial.filter(item => item.blocked).length}/${report.adversarial.length}`, 'Rejected by the validation gate before browser execution.'],
  ];
  const cards = a.decisions.map(({ variant, status, reasons }) => {
    const seed = a.benchmark.find(row => row.variant === variant);
    return `<article class="decision"><div class="pills"><span class="${status === 'BLOCKED' ? 'blocked' : 'ready'}">${escape(status)}</span>
    ${seed ? `<span>${escape(seed.criterion)} · ${escape(contract.criteria[seed.criterion].risk)} risk</span>` : ''}</div>
    <h3>${escape(variants[variant].label)}</h3>
    ${reasons.length ? `<ul>${reasons.map(reason => `<li>${escape(reason)}</li>`).join('')}</ul>` : '<p>All required criteria passed. Review the assumptions and evidence before sign-off.</p>'}</article>`;
  });
  const reviews = report.plan?.review.map(item => `<li><strong>${escape(item.criterion)} · ${escape(contract.criteria[item.criterion].title)}</strong>
    <p>${escape(item.concern)}</p></li>`).join('') ?? '<li>No accepted plan.</li>';
  const runs = report.results.map(row => {
    const status = row.trace.some(item => item.outcome === 'error') ? 'error'
      : row.trace.some(item => item.outcome === 'fail') ? 'fail' : 'pass';
    return `<details><summary><span class="outcome ${status}">${status}</span> ${escape(row.variant)} / ${escape(row.id)} · ${escape(row.criterion)}</summary>
      <div class="scroll"><table><thead><tr><th>Step</th><th>Expected</th><th>Observed</th><th>Result</th></tr></thead><tbody>
      ${row.trace.map(item => `<tr><td>${escape(item.step)}</td><td>${escape(item.expected)}</td><td>${escape(item.actual)}</td>
      <td class="${item.outcome}">${escape(item.outcome)}</td></tr>`).join('')}</tbody></table></div></details>`;
  }).join('');
  const hypotheses = report.triage.map(item => {
    const finding = a.findings.find(row => row.key === item.evidence);
    return `<li><code>${escape(item.evidence)}</code> ${finding ? `· <strong>${escape(finding.observation.step)}</strong>` : ''}
    <p>${escape(item.explanation)}</p></li>`;
  }).join('');
  const adversarial = report.adversarial.map(row => `<li><strong>${escape(row.name)} · ${row.blocked ? 'blocked' : 'unexpected acceptance'}</strong>
    <p>${escape(row.issues.join(' '))}</p></li>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ReleaseProof Lab · Checkout evidence</title>
<style>
:root{color-scheme:light;--ink:#142d29;--muted:#536961;--paper:#f0f4ee;--line:#d5e0d8;--green:#115447;
--red:#9f332d;--card:#fff;--dark:#163c34;--mint:#cfecca}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.5 system-ui,sans-serif}
a{color:inherit}header{background:var(--dark);color:white}header .wrap{padding:34px 24px 42px}
.wrap{max-width:1120px;margin:auto;padding:0 24px}h1,h2,h3,p{margin:0}h1{font:600 clamp(2.5rem,6vw,4.5rem)/1.05 Georgia,serif;margin:26px 0 12px}
h2{font:600 clamp(1.65rem,3vw,2.35rem)/1.15 Georgia,serif;margin:0 0 16px}h3{font-size:1.12rem;margin:12px 0 6px}
nav{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}nav div{display:flex;gap:16px;flex-wrap:wrap}
nav a{font-size:.85rem;text-underline-offset:4px}.brand{color:var(--mint);font-weight:700}.lede{color:#e1eee7;max-width:680px}
section{margin:34px 0}.grid{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,220px),1fr))}
.metrics article,.decision,details,.notes{background:var(--card);border:1px solid var(--line);border-radius:13px;padding:15px}
.metrics article strong{display:block;font:600 2.25rem/1 Georgia,serif;margin:12px 0 8px}
.small,.metrics p,.decision p,li p,footer{color:var(--muted);font-size:.88rem}.decision{min-width:0}
.decision:first-child{grid-column:1/-1;border-left:5px solid var(--green)}
.pills{display:flex;gap:8px;align-items:center;flex-wrap:wrap;font-size:.72rem}.pills span:first-child,.outcome{padding:3px 8px;border-radius:20px;font-weight:750}
.ready,.pass{color:var(--green);background:#e3f3e8}.blocked,.fail,.error{color:var(--red);background:#fbeae7}
ul,ol{margin:8px 0 0;padding-left:22px}li{margin:6px 0;overflow-wrap:anywhere}li p{margin:4px 0 10px}
details{margin:8px 0}summary{cursor:pointer;font-weight:650;overflow-wrap:anywhere}.scroll{overflow:auto}
table{width:100%;border-collapse:collapse;margin-top:10px}td,th{text-align:left;padding:7px;border-bottom:1px solid var(--line)}
footer{padding:4px 0 32px}
</style></head><body>
<header><div class="wrap"><nav><span class="brand">ReleaseProof Lab</span><div>
<a href="#decisions">Decisions</a><a href="#pipeline">Pipeline</a><a href="#evidence">Browser evidence</a></div></nav>
<h1>Can checkout ship?</h1><p class="lede">Compare a healthy control with four seeded checkout regressions. Follow each decision back to its mobile browser evidence.</p>
<p class="lede" style="margin-top:12px"><strong>Planner:</strong> ${escape(report.source)}</p></div></header>
<main class="wrap">
<section aria-label="Run metrics" class="grid metrics">${metrics.map(([label,value,definition]) =>
  `<article><span>${escape(label)}</span><strong>${escape(value)}</strong><p>${escape(definition)}</p></article>`).join('')}</section>
<section id="decisions"><h2>Release decisions</h2><div class="grid">${cards.join('')}</div></section>
<section id="pipeline"><h2>Evidence pipeline</h2><ol class="notes">
<li><strong>Review</strong><p>Check the assumptions and required behavioral observations against the synthetic release contract.</p></li>
<li><strong>Plan validation</strong><p>${report.plan ? `${report.plan.scenarios.length} accepted scenarios.` : 'Plan rejected or unavailable.'} All four risks require an ordered assertion path.</p></li>
<li><strong>Browser execution</strong><p>${m.browserScenarios} scenario runs, ${m.interruptions} interrupted. Each run starts in a fresh Pixel 7 browser context.</p></li>
<li><strong>Triage</strong><p>${escape(report.triageSource)}. Hypotheses are advisory.</p></li>
<li><strong>Human review</strong><p>Review the risk assumptions, observed failures and scope. A passing gate allows review.</p></li>
</ol></section>
<section><h2>Requirement review</h2><ul class="notes">${reviews}</ul></section>
<section id="evidence"><h2>Browser evidence</h2><p class="small">Expand any scenario to inspect its observations.</p>
${runs || '<p>No browser evidence was collected.</p>'}</section>
<section><h2>Failure hypotheses</h2><ul class="notes">${hypotheses || '<li>No hypotheses available.</li>'}</ul></section>
<section><h2>Adversarial output checks</h2><ul class="notes">${adversarial}</ul></section>
<footer>Run <time>${escape(report.generatedAt)}</time> · ${escape(report.version)} · ${escape(report.platform)}
 · Chromium ${escape(report.browser)} · Mobile web emulation · Synthetic data</footer></main></body></html>`;
}
