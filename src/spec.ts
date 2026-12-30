export const contract = {
  RC1: { weight: 5, title: 'One payment per order',
    requirement: 'Submitting the same order repeatedly or at once creates one payment. After acknowledgement is lost, the order can recover its original receipt, including after a page reload.' },
  RC2: { weight: 3, title: 'Consent for the current quote',
    requirement: 'A buyer must approve a changed quote before debit. If the quote changes again while approval is pending, show the latest amount and obtain fresh approval. Charge only the accepted amount.' },
  RC3: { weight: 3, title: 'Authorization at payment time',
    requirement: 'Viewers cannot pay. A pending payment must not debit after the user becomes a viewer.' },
  RC4: { weight: 2, title: 'Offline recovery',
    requirement: 'An offline attempt records no debit. Connectivity changes do not themselves submit an order. An explicit retry after reconnecting can complete checkout.' },
} as const;
export type Risk = keyof typeof contract;
export const budget = { scenarios: 6, stepsPerScenario: 14, totalSteps: 72 } as const;
export const actions = {
  submit: 'Press Pay once.',
  doubleSubmit: 'Send two overlapping Pay requests for the same order through the UI.',
  retry: 'Explicitly resubmit the same order from lost or offline status. Reconnecting or reloading does not perform this action.',
  loseAck: 'Cause the next completed payment to lose its acknowledgement.',
  raiseQuote: 'Raise the server quote by 5 credits, at most twice per scenario. This does not update the screen, change status or make a debit.',
  approve: 'Approve the displayed quote in quote status. If it has become stale, display the new amount and stay in quote status without debiting.',
  viewer: 'Switch to a read-only role.',
  offline: 'Disconnect checkout.',
  online: 'Reconnect checkout without submitting.',
  delay: 'Hold the next payment for explicit completion.',
  settle: 'Release a held payment.',
  reload: 'Reload the page and retain the same order, displayed status and ledger. A lost acknowledgement remains lost until an explicit retry.',
} as const;
export const observations = {
  status: ['ready', 'lost', 'quote', 'viewer', 'offline', 'paid', 'pending'],
  payments: ['0', '1'],
  charged: ['0', '24', '29', '34'],
  quote: ['24', '29', '34'],
  payEnabled: ['yes', 'no'],
} as const;
export const actionNames = Object.keys(actions) as (keyof typeof actions)[];
export const observationSteps = Object.entries(observations).flatMap(([field, values]) => values.map(value => `${field}:${value}`));
export const stepNames = [...actionNames, ...observationSteps, 'captureReceipt', 'sameReceipt'] as const;
export const setup = [
  'Each independent scenario starts online as a buyer, with a fresh order at 24 credits, no ledger entries and no receipt.',
  'An order shows ready, lost acknowledgement, quote approval, viewer, offline, paid, or pending status.',
  'A lost acknowledgement already has a ledger receipt. Online and offline actions change connectivity only. Pay, retry or approve can reveal a server quote change while processing an unpaid, authorized order.',
  'captureReceipt stores a recorded receipt. sameReceipt requires a previous capture, an intervening action and a completed repeat submission in paid status. Consecutive captureReceipt and sameReceipt are vacuous.',
  'Pay is enabled only in ready state. Retry is available in lost or offline state. Approve is available in quote state. Settle is available while a held payment exists, including after switching to viewer.',
  'Each observation checks the current screen or ledger. payments is the number of booked entries; charged is their summed amount; quote is the displayed amount. End each scenario with a meaningful assertion after its actions.',
] as const;
export type Action = keyof typeof actions;
export type Scenario = {id: string; steps: string[]};
export const scenarioFingerprint = (scenario: Scenario) => JSON.stringify(scenario.steps);
export const receiptExpectation = 'recorded receipt';
export const isReceipt = (value: string) => /^R-\d+$/.test(value);
export type Plan = {scenarios: Scenario[]};
