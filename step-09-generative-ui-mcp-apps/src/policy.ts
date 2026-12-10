export const MAX_DOCUMENT_CHARACTERS = 32_000;
export const MAX_RULES = 64;
export type Passage = { line: number; content: string };

export function splitRules(document: string): Passage[] {
  if (document.length > MAX_DOCUMENT_CHARACTERS) throw new Error('Document too large: maximum 32,000 characters.');
  const passages: Passage[] = [];
  const seen = new Set<number>();
  for (const raw of document.replace(/\r\n?/g, '\n').split('\n')) {
    if (!raw.trim()) continue;
    const match = raw.match(/^\s*([1-9]\d{0,5})[.)]\s+(\S.*)$/);
    if (!match) throw new Error('Use one numbered rule per line, for example: 1. Discounts require approval.');
    const line = Number(match[1]);
    if (seen.has(line)) throw new Error('Rule numbers must be unique within a document.');
    const content = match[2].trim();
    if (content.length > 2000) throw new Error('Rule too large: maximum 2,000 characters per rule.');
    passages.push({ line, content });
    seen.add(line);
  }
  if (!passages.length || passages.length > MAX_RULES) throw new Error('Provide 1–64 numbered rules.');
  return passages;
}
