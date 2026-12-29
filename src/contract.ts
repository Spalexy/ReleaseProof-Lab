export const contract = {
  version: 'checkout-v1',
  change: 'Recover from interrupted checkout without charging the same order twice. '
    + 'A quote can become stale or checkout may be limited to a viewer account.',
  criteria: {
    RC1: { risk: 'critical', weight: 5, title: 'Retry an order after a lost response',
      requirement: 'When the first payment succeeds but the acknowledgement is lost, retry returns the original receipt and the payment count stays at 1.' },
    RC2: { risk: 'high', weight: 3, title: 'Confirm a changed quote',
      requirement: 'When the quoted total rises from 24 to 29 credits, show the new total and collect explicit approval before completing payment.' },
    RC3: { risk: 'high', weight: 3, title: 'Preserve viewer restrictions',
      requirement: 'A viewer sees checkout as unavailable and no payment is recorded.' },
    RC4: { risk: 'medium', weight: 2, title: 'Recover from offline checkout',
      requirement: 'While offline, show an offline state and record no payment. Once online, retry completes payment.' },
  },
} as const;

export type Criterion = keyof typeof contract.criteria;
export type Stage = 'ready' | 'lost' | 'quote' | 'viewer' | 'offline' | 'paid';
export type StepName = 'loseAck' | 'raiseQuote' | 'viewer' | 'offline' | 'online'
  | 'pay' | 'retry' | 'approve' | 'receiptCaptured' | 'receiptSame' | 'paymentDisabled';
export type Step = StepName | `status:${Stage}` | 'paymentCount:0' | 'paymentCount:1' | 'total:29';
export type Scenario = { id: string; criterion: Criterion; steps: Step[] };
export type Review = { criterion: Criterion; concern: string };
export type Plan = { review: Review[]; scenarios: Scenario[] };

// Each required assertion must observe the expected value after its trigger.
export const paths: Record<Criterion, readonly Step[]> = {
  RC1: ['loseAck', 'pay', 'status:lost', 'paymentCount:1', 'receiptCaptured',
    'retry', 'status:paid', 'receiptSame', 'paymentCount:1'],
  RC2: ['raiseQuote', 'pay', 'status:quote', 'total:29', 'paymentCount:0',
    'approve', 'status:paid', 'paymentCount:1'],
  RC3: ['viewer', 'status:viewer', 'paymentDisabled', 'paymentCount:0'],
  RC4: ['offline', 'pay', 'status:offline', 'paymentCount:0', 'online',
    'retry', 'status:paid', 'paymentCount:1'],
};
