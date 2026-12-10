-- Cosine-distance HNSW indexes. Tenant predicates and forced RLS still apply.
-- These graphs are approximate; measure recall with the same tenant filters.
CREATE INDEX policy_passages_embedding_hnsw
  ON sales.policy_passages USING hnsw (embedding vector_cosine_ops);

CREATE INDEX products_description_embedding_hnsw
  ON sales.products USING hnsw (description_embedding vector_cosine_ops);

ANALYZE sales.policy_documents;
ANALYZE sales.policy_passages;
ANALYZE sales.products;
