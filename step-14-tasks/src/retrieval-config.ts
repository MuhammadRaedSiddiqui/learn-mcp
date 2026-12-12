// Calibrated with the separately approved real-model eval; see NOTES.md.
export const POLICY_SIMILARITY_THRESHOLD = 0.59;
// Feature hashing has a different score distribution. This only checks offline
// ranking/abstention plumbing; it is never a calibration of bge-m3 quality.
export const TEST_POLICY_SIMILARITY_THRESHOLD = 0.1;

export function policyThreshold(env: { EMBEDDER: string }): number {
  if (env.EMBEDDER === 'test') return TEST_POLICY_SIMILARITY_THRESHOLD;
  if (env.EMBEDDER === 'workers-ai') return POLICY_SIMILARITY_THRESHOLD;
  throw new Error('EMBEDDER must be workers-ai or test.');
}

export function acceptedPassages<T extends { similarity: number }>(rows: T[], threshold: number): T[] {
  return rows.slice(0, 3).filter(row => row.similarity >= threshold);
}
