export const MODEL = '@cf/baai/bge-m3' as const;
export const DIMENSIONS = 1024;
export const TEST_MODEL = 'test-v1';
export type EmbedEnvironment = { EMBEDDER: string; AI?: Pick<Ai, 'run'> };

export function embeddingModel(env: Pick<EmbedEnvironment, 'EMBEDDER'>): string {
  if (env.EMBEDDER === 'test') return TEST_MODEL;
  if (env.EMBEDDER === 'workers-ai') return MODEL;
  throw new Error('EMBEDDER must be workers-ai or test.');
}

export function validateVectors(value: unknown, count: number): number[][] {
  if (!Array.isArray(value) || value.length !== count || Array.from(value).some(vector =>
    !Array.isArray(vector) || vector.length !== DIMENSIONS ||
    Array.from(vector).some(n => typeof n !== 'number' || !Number.isFinite(n)) ||
    !vector.some(n => n !== 0))) {
    throw new Error('Embedding response must contain one nonzero vector of exactly 1,024 finite numbers per text.');
  }
  return value as number[][];
}

// Offline feature hashing exercises plumbing and ranking, not model quality.
// It has no knowledge of the eval questions or expected citations.
const stopWords = new Set(('a an and are as at be been being but by can could did do does for from had has have how i if in into is it its may me might most must my no nor not of on once only or other our out over own same should so some such than that the their them then there these they this those through to too under up us very was we were what when where which while who whom why will with without would you your').split(' '));
export function testEmbedding(text: string): number[] {
  const vector = Array<number>(DIMENSIONS).fill(0);
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  for (const token of words) {
    if (stopWords.has(token)) continue;
    // Basic plural folding, not a semantic model or a question/source lookup.
    const word = token.length > 3 && token.endsWith('s') && !token.endsWith('ss') ? token.slice(0, -1) : token;
    let hash = 2166136261;
    for (const char of word) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0;
    // Two independent hash channels reduce accidental whole-word collisions.
    // Both preserve exact lexical overlap; this is still not a semantic model.
    let second = hash ^ (hash >>> 16);
    second = Math.imul(second, 0x85ebca6b);
    second ^= second >>> 13;
    second = Math.imul(second, 0xc2b2ae35);
    second ^= second >>> 16;
    vector[hash % (DIMENSIONS / 2)] += 1;
    vector[DIMENSIONS / 2 + ((second >>> 0) % (DIMENSIONS / 2))] += 1;
  }
  if (!vector.some(Boolean)) vector[0] = 1;
  const norm = Math.hypot(...vector);
  return vector.map(n => n / norm);
}

export async function embed(env: EmbedEnvironment, texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  if (texts.length > 64 || texts.some(t => !t.trim() || t.length > 2000)) {
    throw new Error('Embed 1–64 nonempty texts of at most 2,000 characters per batch.');
  }
  if (embeddingModel(env) === TEST_MODEL) return validateVectors(texts.map(testEmbedding), texts.length);
  if (!env.AI) throw new Error('Workers AI binding is required.');
  const response = await env.AI.run(MODEL, { text: texts });
  return validateVectors('data' in response ? response.data : undefined, texts.length);
}
