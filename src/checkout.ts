import type { Action } from './spec.ts';

export const seeds = {
  duplicate: 'Retry after lost acknowledgement creates a second debit',
  premature: 'Quote refresh debits before the buyer consents',
  viewerPay: 'Viewer sees an enabled Pay button',
  offlineDebit: 'An offline attempt records a debit',
  concurrent: 'Overlapping submissions both record a debit',
  restartRetry: 'Reload loses retry deduplication for the same order',
  revokedPending: 'A held payment debits after the buyer becomes a viewer',
  staleApproval: 'Approval of an outdated quote records a debit',
} as const;
export type Variant = 'healthy' | keyof typeof seeds;
export const variants: Variant[] = ['healthy', ...Object.keys(seeds) as (keyof typeof seeds)[]];

export function checkout(variant: Variant) {
  let role: 'buyer' | 'viewer' = 'buyer';
  let network = true;
  let status = 'ready';
  let offer = 24;
  let shown = 24;
  let missNextAck = false;
  let holdNext = false;
  let held = false;
  let reloaded = false;
  const ledger: { amount: number; receipt: string }[] = [];

  function debit(amount: number) {
    ledger.push({ amount, receipt: `R-${String(ledger.length + 1).padStart(3, '0')}` });
  }

  function submit(intent: 'submit' | 'retry' | 'approve' | 'settle' | 'doubleSubmit') {
    if (role === 'viewer' && (intent !== 'settle' || variant !== 'revokedPending')) {
      status = 'viewer';
      return;
    }
    if (!network) {
      if (variant === 'offlineDebit' && !ledger.length) debit(shown);
      status = 'offline';
      return;
    }
    if (ledger.length) {
      if (intent === 'retry' && (variant === 'duplicate' || (variant === 'restartRetry' && reloaded))) debit(shown);
      status = 'paid';
      return;
    }
    if (offer !== shown) {
      if (intent === 'approve' && variant === 'staleApproval') {
        debit(shown);
        status = 'paid';
        return;
      }
      shown = offer;
      if (variant === 'premature') debit(offer);
      status = 'quote';
      return;
    }
    if (holdNext) {
      holdNext = false;
      held = true;
      status = 'pending';
      return;
    }
    debit(shown);
    if (intent === 'doubleSubmit' && variant === 'concurrent') debit(shown);
    status = missNextAck ? 'lost' : 'paid';
    missNextAck = false;
  }

  return {
    snapshot() {
      return { status, payments: ledger.length, charged: ledger.reduce((sum, item) => sum + item.amount, 0),
        quote: shown, receipt: ledger.at(-1)?.receipt ?? '', held,
        payEnabled: status === 'ready' || (role === 'viewer' && variant === 'viewerPay') };
    },
    dispatch(action: Action) {
      switch (action) {
        case 'loseAck': missNextAck = true; break;
        case 'raiseQuote': offer += 5; break;
        case 'viewer': role = 'viewer'; status = 'viewer'; break;
        case 'delay': holdNext = true; break;
        case 'reload': reloaded = true; break;
        case 'offline': network = false; break;
        case 'online': network = true; break;
        case 'settle':
          if (held) { held = false; submit('settle'); }
          break;
        case 'submit':
        case 'doubleSubmit':
          if (status === 'ready') submit(action);
          break;
        case 'retry':
          if (status === 'lost' || status === 'offline') submit(action);
          break;
        case 'approve':
          if (status === 'quote') submit(action);
          break;
      }
    },
  };
}
