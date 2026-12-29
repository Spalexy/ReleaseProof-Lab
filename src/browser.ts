import { chromium, devices } from 'playwright';
import type { Page } from 'playwright';
import { actions, variants } from './checkout.ts';
import type { Action, Variant } from './checkout.ts';
import type { Scenario, Step } from './contract.ts';
import { startSandbox } from './server.ts';

export type Observation = { step: Step; expected: string; actual: string; outcome: 'pass' | 'fail' | 'error' };
export type Result = { variant: Variant; id: string; criterion: Scenario['criterion']; trace: Observation[] };

async function runScenario(page: Page, scenario: Scenario): Promise<Observation[]> {
  const trace: Observation[] = [];
  let originalReceipt: string | undefined;
  for (const step of scenario.steps) {
    try {
      let expected: string;
      let actual: string;
      if (actions.includes(step as Action)) {
        await page.locator(`button[data-action="${step}"]`).click();
        await page.waitForFunction(() => document.body.dataset.pending === 'false');
        if (await page.locator('body').getAttribute('data-error')) throw new Error('Checkout transport failed');
        expected = actual = 'Action completed';
      } else if (step === 'paymentDisabled') {
        expected = 'disabled';
        actual = await page.getByRole('button', { name: 'Pay now', exact: true }).isDisabled() ? 'disabled' : 'enabled';
      } else if (step === 'receiptCaptured' || step === 'receiptSame') {
        actual = (await page.getByTestId('receipt').textContent()) ?? '';
        if (step === 'receiptCaptured') {
          expected = 'A recorded receipt';
          if (/^R-\d{3}$/.test(actual)) originalReceipt = actual;
          trace.push({ step, expected, actual, outcome: originalReceipt ? 'pass' : 'fail' });
          continue;
        }
        expected = originalReceipt ?? '(missing receipt from first payment)';
      } else {
        const [field, value] = step.split(':');
        expected = value;
        if (field === 'status') {
          actual = (await page.getByTestId('status').getAttribute('data-state')) ?? '';
        } else {
          actual = (await page.getByTestId(field === 'total' ? 'total' : 'paid').textContent()) ?? '';
        }
      }
      trace.push({ step, expected, actual, outcome: expected === actual ? 'pass' : 'fail' });
      // Subsequent actions may become invalid after an unmet state precondition.
      if (step.startsWith('status:') && expected !== actual) break;
    } catch (error) {
      const kind = error instanceof Error ? error.name : 'Unknown error';
      trace.push({ step, expected: 'Executable browser step', actual: kind, outcome: 'error' });
      break;
    }
  }
  return trace;
}

export async function execute(scenarios: Scenario[]) {
  const server = await startSandbox();
  try {
    const browser = await chromium.launch(process.env.RELEASEPROOF_CHROME === '1' ? { channel: 'chrome' } : {});
    try {
      const results: Result[] = [];
      for (const variant of Object.keys(variants) as Variant[]) {
        for (const scenario of scenarios) {
          const context = await browser.newContext({ ...devices['Pixel 7'], serviceWorkers: 'block' });
          try {
            await context.route('**/*', route =>
              new URL(route.request().url()).origin === server.origin ? route.continue() : route.abort());
            const page = await context.newPage();
            page.setDefaultTimeout(2500);
            await page.goto(server.open(variant));
            const trace = await runScenario(page, scenario);
            results.push({ variant, id: scenario.id, criterion: scenario.criterion, trace });
          } finally {
            await context.close();
          }
        }
      }
      return { browser: browser.version(), results };
    } finally {
      await browser.close();
    }
  } finally {
    await server.close();
  }
}
