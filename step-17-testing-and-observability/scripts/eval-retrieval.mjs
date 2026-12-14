import { readFile, writeFile } from 'node:fs/promises';
import { z } from 'zod';
import { policySearchSql, vectorLiteral } from '../src/retrieval-queries.ts';
import { acceptedPassages, policyThreshold } from '../src/retrieval-config.ts';
import { embeddingModel } from '../src/embeddings.ts';
import { setupError, withErrorReporting } from './database.mjs';
import { requireRemoteApproval } from './approval.mjs';

export async function cases() {
  const rows = z.array(z.strictObject({ id: z.string(), company: z.enum(['shared', 'enterprise']), question: z.string().min(10).max(1000),
    expected: z.union([z.literal('abstain'), z.strictObject({ document: z.enum(['discounts', 'returns', 'credit']), line: z.number().int().positive() })]) }))
    .length(12).parse(JSON.parse(await readFile('evals/retrieval.json', 'utf8')));
  for (const company of ['shared', 'enterprise']) {
    const own = rows.filter(row => row.company === company);
    if (own.length !== 6 || own.filter(row => row.expected === 'abstain').length !== 1) throw setupError('Each company needs five answerable questions and one abstention.');
  }
  if (new Set(rows.map(row => row.id)).size !== 12) throw setupError('Eval IDs must be unique.');
  return rows;
}

await withErrorReporting(async () => {
  const mode = process.env.EMBEDDER ?? 'test';
  if (mode === 'workers-ai') requireRemoteApproval('real retrieval evaluation');
  if (!['test', 'workers-ai'].includes(mode)) throw setupError('EMBEDDER must be test or workers-ai.');
  const questions = await cases();
  const backend = mode === 'test' ? await (await import('./eval-test-db.mjs')).testEnvironment()
    : await (await import('./real-retrieval.mjs')).realEnvironment();
  try {
    const vectors = await backend.vectors(questions.map(row => row.question), 'retrieval-real-vectors');
    const threshold = policyThreshold({ EMBEDDER: mode });
    const model = embeddingModel({ EMBEDDER: mode });
    const results = [];
    for (const [i, question] of questions.entries()) {
      const raw = await backend.read(question.company, async (client, orgId) => (
        await client.query(policySearchSql, [orgId, vectorLiteral(vectors[i]), model])).rows);
      const nearest = raw.map(({ document, line, similarity }) => ({ document, line, similarity }));
      const returned = acceptedPassages(nearest, threshold);
      const pass = question.expected === 'abstain' ? returned.length === 0 : returned.some(row => row.document === question.expected.document && row.line === question.expected.line);
      const expectedScore = question.expected === 'abstain' ? null : nearest.find(row => row.document === question.expected.document && row.line === question.expected.line)?.similarity ?? null;
      const result = { ...question, nearest, returned, expectedScore, abstained: returned.length === 0, pass };
      results.push(result);
      console.log(JSON.stringify({ id: question.id, company: question.company, expected: question.expected, returned,
        nearestSimilarity: nearest[0]?.similarity ?? null, pass }));
    }
    const answerable = results.filter(row => row.expected !== 'abstain');
    const offTopic = results.filter(row => row.expected === 'abstain');
    const foundInTopThree = answerable.filter(row => row.pass).length;
    const correctAbstentions = offTopic.filter(row => row.pass).length;
    const summary = { mode, model, threshold, foundInTopThree, answerable: answerable.length, correctAbstentions, offTopic: offTopic.length,
      rawFoundInTopThree: answerable.filter(row => row.expectedScore !== null).length,
      highestOffTopicSimilarity: Math.max(...offTopic.map(row => row.nearest[0]?.similarity ?? -1)),
      lowestCorrectHitSimilarity: answerable.every(row => row.expectedScore !== null) ? Math.min(...answerable.map(row => row.expectedScore)) : null };
    await writeFile(`evals/results-${mode === 'test' ? 'test' : 'real'}.json`, JSON.stringify({ summary, results }, null, 2) + '\n');
    console.log(JSON.stringify(summary));
    const baseline = JSON.parse(await readFile('evals/baseline.json', 'utf8'));
    if (foundInTopThree < baseline.foundInTopThree || correctAbstentions < baseline.correctAbstentions) {
      throw setupError('Retrieval regression: found-in-top-three or correct abstentions fell below the committed baseline.');
    }
  } finally { await backend.close?.(); }
});
