import { expect, it, vi } from 'vitest';
import { embed, MODEL, validateVectors, testEmbedding } from '../src/embeddings';
import { splitRules } from '../src/policy';

it('uses deterministic 1024 dimensional vectors offline without invoking AI', async () => {
  const run = vi.fn();
  const vectors = await embed({ EMBEDDER: 'test', AI: { run } }, ['discount approval', 'discount approval']);
  expect(vectors[0]).toHaveLength(1024);
  expect(vectors[0]).toEqual(vectors[1]);
  expect(run).not.toHaveBeenCalled();
});

it('calls the same Workers AI model for questions and passages and validates the response', async () => {
  const texts = ['Can I offer a discount?', 'Discounts require approval.'];
  const run = vi.fn().mockResolvedValue({ data: texts.map(testEmbedding) });
  await embed({ EMBEDDER: 'workers-ai', AI: { run } }, texts);
  expect(run).toHaveBeenCalledWith(MODEL, { text: texts });
  for (const data of [[], [[1]], [Array(1024).fill(0)], [Array(1024).fill(NaN)], [Array(1024).fill('1')]]) {
    expect(() => validateVectors(data, 1)).toThrow('1,024 finite numbers');
  }
  expect(() => validateVectors([Object.assign(Array(1024), { 0: 1 })], 1)).toThrow('1,024 finite numbers');
  expect(() => validateVectors(Array(1), 1)).toThrow('1,024 finite numbers');
  await expect(embed({ EMBEDDER: 'workers-ai', AI: { run: vi.fn().mockResolvedValue({ data: [[1]] }) } }, ['question']))
    .rejects.toThrow('1,024 finite numbers');
  await expect(embed({ EMBEDDER: 'invalid' }, ['question'])).rejects.toThrow('EMBEDDER');
});

it('preserves explicit rule line numbers and rejects malformed or oversized documents', () => {
  expect(splitRules('1. First rule.\r\n\r\n3) Third rule.')).toEqual([{ line: 1, content: 'First rule.' }, { line: 3, content: 'Third rule.' }]);
  for (const content of ['', 'Unnumbered', '1. First\n1. Duplicate', '1. ' + 'x'.repeat(2001),
    'x'.repeat(32001), Array.from({ length: 65 }, (_, i) => `${i + 1}. Rule`).join('\n')]) {
    expect(() => splitRules(content)).toThrow();
  }
});
