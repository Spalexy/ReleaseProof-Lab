import { createServer } from 'node:http';
import type { ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium, devices } from 'playwright';
import type { Page } from 'playwright';
import { actionNames, isReceipt, receiptExpectation } from './spec.ts';
import type { Action, Scenario } from './spec.ts';
import { checkout, variants } from './checkout.ts';
import type { Variant } from './checkout.ts';

const labels: Record<Action, string> = {
  submit: 'Pay', doubleSubmit: 'Pay twice concurrently', retry: 'Retry', loseAck: 'Lose next acknowledgement',
  raiseQuote: 'Raise quote', approve: 'Approve current quote', viewer: 'Switch to viewer', offline: 'Disconnect',
  online: 'Reconnect', delay: 'Hold next payment', settle: 'Release held payment', reload: 'Reload',
};

function html(initial: ReturnType<ReturnType<typeof checkout>['snapshot']>) {
  const buttons = actionNames.filter(action => action !== 'reload')
    .map(action => `<button data-action="${action}">${labels[action]}</button>`).join('');
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Trailhouse checkout benchmark</title>
  <style>body{margin:24px auto;padding:0 20px;max-width:480px;background:#edf3eb;color:#18372e;font:16px system-ui}
  section{background:white;border:1px solid #c9dbd0;border-radius:12px;padding:16px}
  button{background:white;color:#1a503d;border:1px solid #558377;border-radius:8px;min-height:44px;margin:4px;padding:8px}
  output{font-weight:700}dl{display:grid;grid-template-columns:1fr auto;gap:6px}dd{margin:0}</style>
  <main><h1>Trailhouse checkout</h1><section aria-label="Order"><dl>
  <dt>Status</dt><dd><output data-field="status"></output></dd>
  <dt>Payments</dt><dd data-field="payments"></dd><dt>Charged (credits)</dt><dd data-field="charged"></dd>
  <dt>Current quote (credits)</dt><dd data-field="quote"></dd><dt>Ledger receipt</dt><dd data-field="receipt"></dd>
  </dl>${buttons}</section></main>
  <script>
  const field=name=>document.querySelector('[data-field="'+name+'"]');
  const control=name=>document.querySelector('[data-action="'+name+'"]');
  function render(state){
    for(const name of ['status','payments','charged','quote','receipt']) field(name).textContent=state[name];
    control('submit').disabled=!state.payEnabled;
    control('doubleSubmit').disabled=state.status!=='ready';
    control('retry').hidden=!['lost','offline'].includes(state.status);
    control('approve').hidden=state.status!=='quote';
    control('settle').hidden=!state.held;
  }
  render(${JSON.stringify(initial)});
  document.body.dataset.ready='true';
  async function send(action){
    const response=await fetch(location.pathname+'/'+action,{method:'POST'});
    if(!response.ok)throw new Error('Checkout request failed');
    return response.json();
  }
  document.addEventListener('click',async event=>{
    const button=event.target.closest('button');
    if(!button||document.body.dataset.busy==='true')return;
    document.body.dataset.busy='true';
    const action=button.dataset.action;
    try{
      if(action==='doubleSubmit'){
        const [, state]=await Promise.all([send('batch-submit'),send('batch-submit')]);
        render(state);
      }else{render(await send(action));}
    }catch{document.body.dataset.error='true';}
    finally{document.body.dataset.busy='false';}
  });
  </script></html>`;
}

type Trace = {step: string; outcome: 'pass' | 'fail' | 'error'; expected: string; observed: string};
export type Run = {variant: Variant; id: string; trace: Trace[]};
const errorMessage = (error: unknown) => error instanceof Error ? `${error.name}: ${error.message}` : String(error);

async function exercise(page: Page, scenario: Scenario): Promise<Trace[]> {
  const trace: Trace[] = [];
  let receipt = '';
  for (const step of scenario.steps) {
    try {
      let expected = '';
      let observed = '';
      if (step === 'reload') {
        await page.reload();
        await page.waitForFunction(() => document.body.dataset.ready === 'true');
        expected = observed = 'page reloaded';
      } else if (actionNames.includes(step as Action)) {
        const control = page.locator(`button[data-action="${step}"]`);
        expected = 'control available';
        if (await control.isVisible() && await control.isEnabled()) {
          await control.click();
          await page.waitForFunction(() => document.body.dataset.busy === 'false');
          if (await page.locator('body').getAttribute('data-error')) throw new Error('Checkout request failed');
          observed = expected;
        } else {
          observed = 'control unavailable';
        }
      } else if (step === 'captureReceipt' || step === 'sameReceipt') {
        const value = await page.locator('[data-field="receipt"]').textContent() ?? '';
        if (step === 'captureReceipt') {
          receipt = value;
          expected = receiptExpectation;
          observed = value;
        } else {
          expected = receipt || '(no captured receipt)';
          observed = value;
        }
      } else {
        const [field, value] = step.split(':');
        expected = value;
        observed = field === 'payEnabled' ? await page.getByRole('button', {name:'Pay', exact:true}).isEnabled() ? 'yes' : 'no'
          : await page.locator(`[data-field="${field}"]`).textContent() ?? '';
      }
      const matches = step === 'captureReceipt' ? isReceipt(observed) : expected === observed;
      const outcome = matches ? 'pass' : 'fail';
      trace.push({step, outcome, expected, observed});
      if (outcome === 'fail') break;
    } catch (error) {
      trace.push({step, outcome:'error', expected:'browser step completed', observed:errorMessage(error)});
      break;
    }
  }
  return trace;
}

export async function execute(suites: {name: string; scenarios: Scenario[]}[], progress: (message: string) => void = () => {}) {
  const sessions = new Map<string, {order: ReturnType<typeof checkout>; visited: boolean; batch: ServerResponse[]}>();
  const server = createServer((req, res) => {
    const [, id, action, extra] = (req.url ?? '').split('/');
    const session = sessions.get(id);
    if (!session || extra) { res.writeHead(404).end(); return; }
    const { order } = session;
    if (req.method === 'GET' && !action) {
      if (session.visited) order.dispatch('reload');
      session.visited = true;
      res.writeHead(200, {'Content-Type': 'text/html; charset=utf-8'}).end(html(order.snapshot()));
      return;
    }
    if (req.method !== 'POST') { res.writeHead(404).end(); return; }
    const respond = (response: ServerResponse) => response.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify(order.snapshot()));
    if (action === 'batch-submit') {
      session.batch.push(res);
      // Both HTTP requests must be outstanding before the shared order is processed.
      if (session.batch.length === 2) {
        order.dispatch('doubleSubmit');
        session.batch.splice(0).forEach(respond);
      }
    } else if (actionNames.includes(action as Action) && action !== 'doubleSubmit' && action !== 'reload') {
      order.dispatch(action as Action);
      respond(res);
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((finish, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', finish);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const runs: Record<string, Run[]> = {};
  const errors: string[] = [];
  let browserVersion = 'unavailable';
  let serial = 0;
  try {
    const browser = await chromium.launch(process.env.RELEASEPROOF_CHROME === '1' ? {channel:'chrome'} : {});
    try {
      browserVersion = browser.version();
      for (const suite of suites) {
        const results: Run[] = runs[suite.name] = [];
        for (const variant of variants) {
          for (const scenario of suite.scenarios) {
            const id = String(++serial);
            sessions.set(id, {order: checkout(variant), visited:false, batch:[]});
            progress(`Playwright · ${suite.name} ${results.length + 1}/${variants.length * suite.scenarios.length} · ${variant} / ${scenario.id}`);
            let context: Awaited<ReturnType<typeof browser.newContext>> | undefined;
            let trace: Trace[] = [];
            try {
              context = await browser.newContext({...devices['Pixel 7'], serviceWorkers:'block'});
              await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
              const page = await context.newPage();
              page.setDefaultTimeout(2500);
              await page.goto(`${origin}/${id}`, {timeout:5000});
              await page.waitForFunction(() => document.body.dataset.ready === 'true');
              trace = await exercise(page, scenario);
            } catch (error) {
              trace.push({step:'initialize', outcome:'error', expected:'sandbox ready', observed:errorMessage(error)});
            } finally {
              try {
                await context?.close();
              } catch (error) {
                trace.push({step:'close context', outcome:'error', expected:'browser context closed', observed:errorMessage(error)});
              }
              sessions.delete(id);
            }
            results.push({variant, id:scenario.id, trace});
          }
        }
      }
    } finally {
      try {
        await browser.close();
      } catch (error) {
        errors.push(`Closing Chromium failed: ${errorMessage(error)}`);
      }
    }
  } catch (error) {
    errors.push(`Browser execution stopped: ${errorMessage(error)}`);
  } finally {
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(error => {
      if (error) errors.push(`Closing the sandbox server failed: ${errorMessage(error)}`);
      resolve();
    }));
  }
  return {browser:browserVersion, runs, errors};
}
