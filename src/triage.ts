import type { Finding } from './gate.ts';

export type Hypothesis = { evidence: string; explanation: string };
const hypotheses = {
  RC1: 'The retry may use a new payment key after the initial acknowledgement is lost.',
  RC2: 'The quote refresh may trigger payment before the customer approves the new total.',
  RC3: 'The checkout control may ignore the read-only role when rendering the button.',
  RC4: 'The offline branch may record a payment before returning its connectivity state.',
};

const maxFindings = 20;
export function triageEvidence(findings: Finding[]) {
  return findings.slice(0, maxFindings);
}

export function replayTriage(findings: Finding[]): Hypothesis[] {
  return triageEvidence(findings).map(row => ({ evidence: row.key, explanation: hypotheses[row.criterion] }));
}

export function triageSchema(findings: Finding[]) {
  return {
    type: 'object', additionalProperties: false, required: ['hypotheses'],
    properties: { hypotheses: { type: 'array', items: {
      type: 'object', additionalProperties: false, required: ['evidence', 'explanation'],
      properties: {
        evidence: { type: 'string', enum: triageEvidence(findings).map(item => item.key) },
        explanation: { type: 'string' },
      },
    } } },
  };
}

export function validateTriage(value: unknown, findings: Finding[]): Hypothesis[] {
  const rows = (value as { hypotheses?: unknown } | null)?.hypotheses;
  if (!value || typeof value !== 'object' || Object.keys(value).length !== 1 || !Array.isArray(rows)) {
    throw new Error('Triage response has an invalid envelope.');
  }
  const allowed = new Set(triageEvidence(findings).map(item => item.key));
  if (!allowed.size || rows.length !== allowed.size) {
    throw new Error(`Triage requires exactly ${allowed.size} hypotheses, one for each supplied observation.`);
  }
  const seen = new Set<string>();
  return rows.map((row, i) => {
    const prefix = `Triage hypothesis ${i + 1}`;
    if (!row || typeof row !== 'object' || Object.keys(row).length !== 2
      || !Object.hasOwn(row, 'evidence') || !Object.hasOwn(row, 'explanation')) {
      throw new Error(`${prefix} has an invalid object shape.`);
    }
    if (typeof row.evidence !== 'string' || !allowed.has(row.evidence)) {
      throw new Error(`${prefix} refers to an unknown evidence key.`);
    }
    if (seen.has(row.evidence)) throw new Error(`${prefix} repeats an evidence key.`);
    const rawExplanation: string = typeof row.explanation === 'string' ? row.explanation : '';
    const explanation = rawExplanation.trim();
    const words = explanation.match(/\p{L}+[\p{L}\p{N}]*/gu) ?? [];
    if (explanation.length < 12 || rawExplanation.length > 350 || /[\p{C}\p{Zl}\p{Zp}]/u.test(rawExplanation)
      || new Set(words.map(word => word.toLowerCase())).size < 4) {
      throw new Error(`${prefix} needs a readable explanation of 12–350 characters and at least four distinct words.`);
    }
    seen.add(row.evidence);
    return { evidence: row.evidence, explanation };
  });
}
