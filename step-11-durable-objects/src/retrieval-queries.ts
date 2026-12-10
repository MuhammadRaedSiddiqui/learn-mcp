import type { Client } from 'pg';
import type { Passage } from './policy';
import { validateVectors } from './embeddings.ts';

// Keep the distance expression in ORDER BY so pgvector can use an index later.
export const policySearchSql = `SELECT p.document_id AS document, d.title, p.line, p.content,
  1 - (p.embedding <=> $2::vector) AS similarity
  FROM sales.policy_passages p
  JOIN sales.policy_documents d USING (org_id, document_id)
  WHERE p.org_id = $1 AND d.embedding_model = $3
  ORDER BY p.embedding <=> $2::vector LIMIT 3`;
export const productSearchSql = `SELECT product_id AS "productId", name, description,
  1 - (description_embedding <=> $2::vector) AS similarity
  FROM sales.products
  WHERE org_id = $1 AND description_embedding IS NOT NULL AND description_embedding_model = $3
  ORDER BY description_embedding <=> $2::vector LIMIT $4`;

export function vectorLiteral(vector: number[]): string {
  validateVectors([vector], 1);
  return JSON.stringify(vector);
}

// Caller owns the tenant transaction. Lock the document row before replacing
// passages so concurrent replacements cannot interleave rules from two versions.
export async function replaceDocument(client: Pick<Client, 'query'>, orgId: string,
  document: string, title: string, passages: Passage[], vectors: number[][], model: string) {
  validateVectors(vectors, passages.length);
  await client.query(`INSERT INTO sales.policy_documents (org_id, document_id, title, embedding_model)
    VALUES ($1, $2, $3, $4) ON CONFLICT (org_id, document_id)
    DO UPDATE SET title = EXCLUDED.title, embedding_model = EXCLUDED.embedding_model, updated_at = now()`,
    [orgId, document, title, model]);
  await client.query('DELETE FROM sales.policy_passages WHERE org_id = $1 AND document_id = $2', [orgId, document]);
  for (const [index, passage] of passages.entries()) {
    await client.query(`INSERT INTO sales.policy_passages (org_id, document_id, line, content, embedding)
      VALUES ($1, $2, $3, $4, $5::vector)`, [orgId, document, passage.line, passage.content, vectorLiteral(vectors[index])]);
  }
}
