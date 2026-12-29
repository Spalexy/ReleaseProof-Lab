import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { actions, checkout } from './checkout.ts';
import type { Action, Variant } from './checkout.ts';

const html = `<!doctype html><html lang="en"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Trailhouse checkout</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#edf0e7;color:#202a25;font:16px system-ui}
main{max-width:480px;margin:auto;padding:26px 20px}strong{color:#154b3d}
h1{font:700 39px Georgia;margin:20px 0 6px}p{line-height:1.5}
section,details{background:white;border:1px solid #d4ddd3;border-radius:17px;padding:18px;margin:14px 0}
dl{display:grid;grid-template-columns:1fr auto;gap:12px}dd{margin:0;font-weight:700}
button{font:inherit;padding:9px 13px;margin:3px 2px;min-height:44px;border:1px solid #558377;
border-radius:9px;background:white;color:#154b3d}button:disabled{opacity:.5}button.primary{background:#154b3d;color:white}
summary{cursor:pointer}output{font-weight:700;display:block;min-height:24px}
</style><main><strong>TRAILHOUSE · SANDBOX</strong><h1>Reserve a day pass</h1><p>North Ridge trail · 1 guest</p>
<section aria-label="Checkout">
<dl><dt>Total (credits)</dt><dd data-testid="total">24</dd><dt>Recorded payments</dt><dd data-testid="paid">0</dd>
<dt>Ledger receipt</dt><dd data-testid="receipt">—</dd></dl>
<output data-testid="status" data-state="ready" aria-live="polite">Ready to pay</output>
<button class="primary" data-action="pay">Pay now</button>
<button data-action="retry" hidden>Retry checkout</button>
<button data-action="approve" hidden>Approve new total</button>
</section>
<details open><summary>Test controls</summary>
<button data-action="loseAck">Lose next response</button><button data-action="raiseQuote">Change quote</button>
<button data-action="viewer">Use viewer account</button><button data-action="offline">Go offline</button>
<button data-action="online">Go online</button>
</details></main>
<script>
const labels={ready:'Ready to pay',lost:'Response lost. Retry checkout.',quote:'The price changed. Confirm the new total.',
viewer:'Viewer account. Checkout is unavailable.',offline:'Offline. Reconnect to continue.',paid:'Payment complete.'};
const byTest=id=>document.querySelector('[data-testid="'+id+'"]');
const byAction=id=>document.querySelector('[data-action="'+id+'"]');
document.addEventListener('click',async event=>{
  const action=event.target.dataset.action;
  if(!action||document.body.dataset.pending==='true')return;
  document.body.dataset.pending='true';
  try{
    const res=await fetch(location.pathname+'/'+action,{method:'POST'});
    if(!res.ok)throw new Error('Checkout request failed');
    const state=await res.json();
    byTest('status').textContent=labels[state.state];
    byTest('status').dataset.state=state.state;
    byTest('total').textContent=state.shownTotal;
    byTest('paid').textContent=state.paid;
    byTest('receipt').textContent=state.receipt;
    byAction('pay').disabled=state.disabled;
    byAction('pay').hidden=!['ready','viewer'].includes(state.state);
    byAction('retry').hidden=!['lost','offline'].includes(state.state);
    byAction('approve').hidden=state.state!=='quote';
  }catch{
    document.body.dataset.error='Checkout request failed';
    byTest('status').textContent='Checkout request failed.';
  }finally{document.body.dataset.pending='false';}
});
</script></html>`;

export async function startSandbox() {
  const states = new Map<string, ReturnType<typeof checkout>>();
  let serial = 0;
  const server = createServer((request, response) => {
    const [, id, step, extra] = (request.url ?? '').split('/');
    const state = states.get(id);
    if (state && !step && request.method === 'GET') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      response.end(html);
    } else if (state && !extra && request.method === 'POST' && actions.includes(step as Action)) {
      state.dispatch(step as Action);
      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(state.snapshot()));
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    open(variant: Variant) {
      const id = String(++serial);
      states.set(id, checkout(variant));
      return `${origin}/${id}`;
    },
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
    }),
  };
}
