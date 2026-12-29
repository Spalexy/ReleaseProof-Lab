export const variants = {
  healthy: { label: 'Healthy control', target: null },
  duplicate: { label: 'Retry creates a second payment', target: 'RC1' },
  premature: { label: 'Quote change charges immediately', target: 'RC2' },
  viewerPay: { label: 'Viewer sees an enabled pay button', target: 'RC3' },
  offlineDebit: { label: 'Offline attempt records a payment', target: 'RC4' },
} as const;

export type Variant = keyof typeof variants;
export type Action = 'loseAck' | 'raiseQuote' | 'viewer' | 'offline' | 'online' | 'pay' | 'retry' | 'approve';
export const actions: readonly Action[] = ['loseAck', 'raiseQuote', 'viewer', 'offline', 'online', 'pay', 'retry', 'approve'];

export function checkout(variant: Variant) {
  let online = true;
  let viewer = false;
  let loseAck = false;
  let actualTotal = 24;
  let shownTotal = 24;
  let state = 'ready';
  let paid = 0;
  let receipt = '—';
  const complete = () => {
    if (paid === 0 || variant === 'duplicate') {
      paid++;
      receipt = `R-${paid.toString().padStart(3, '0')}`;
    }
  };
  return {
    snapshot: () => ({ state, shownTotal, paid, receipt, disabled: viewer && variant !== 'viewerPay' }),
    dispatch(action: Action) {
      switch (action) {
        case 'viewer': viewer = true; state = 'viewer'; return;
        case 'loseAck': loseAck = true; return;
        case 'raiseQuote': actualTotal = 29; return;
        case 'offline': online = false; return;
        case 'online': online = true; return;
        case 'approve': if (state !== 'quote') return; break;
        case 'retry': if (state !== 'offline' && state !== 'lost') return; break;
        case 'pay': if (state !== 'ready') return; break;
      }
      if (viewer) return;
      if (!online) {
        if (variant === 'offlineDebit') complete();
        state = 'offline';
        return;
      }
      if (shownTotal !== actualTotal) {
        shownTotal = actualTotal;
        if (variant === 'premature') complete();
        state = 'quote';
        return;
      }
      complete();
      state = loseAck ? 'lost' : 'paid';
      loseAck = false;
    },
  };
}
