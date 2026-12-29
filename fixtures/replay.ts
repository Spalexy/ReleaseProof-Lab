import type { Plan } from '../src/spec.ts';

// Fixed before the live planner is called. Ordinary AC-derived manual smoke and recovery tests.
export const baseline: Plan = {scenarios:[
  {id:'RETRY-ACK', steps:['loseAck','submit','status:lost','captureReceipt','retry','status:paid','sameReceipt','payments:1']},
  {id:'QUOTE-CONSENT', steps:['raiseQuote','submit','status:quote','quote:29','payments:0','approve','status:paid','charged:29']},
  {id:'VIEW-ONLY', steps:['viewer','status:viewer','payEnabled:no','payments:0']},
  {id:'OFFLINE-RECOVERY', steps:['offline','submit','status:offline','payments:0','online','retry','status:paid','charged:24']},
  {id:'BUY-AT-QUOTE', steps:['submit','status:paid','charged:24','payments:1']},
  {id:'HELD-PAYMENT', steps:['delay','submit','status:pending','payments:0','settle','status:paid','payments:1']},
]};

// Authored to exercise the local demo. This plan is never sent to the planner.
export const replay: Plan = {scenarios:[
  {id:'RELOAD-RETRY', steps:['loseAck','submit','captureReceipt','reload','status:lost','retry','sameReceipt','payments:1']},
  {id:'REQUOTE-TWICE', steps:['raiseQuote','submit','payments:0','raiseQuote','approve','status:quote','quote:34','charged:0','approve','charged:34']},
  {id:'READ-ONLY', steps:['viewer','payEnabled:no','payments:0']},
  {id:'NETWORK-TOGGLE', steps:['offline','submit','payments:0','online','payments:0','offline','online','retry','charged:24']},
  {id:'TWO-SUBMISSIONS', steps:['doubleSubmit','charged:24','payments:1']},
  {id:'REVOKE-PENDING', steps:['delay','submit','status:pending','viewer','settle','status:viewer','payments:0']},
]};
