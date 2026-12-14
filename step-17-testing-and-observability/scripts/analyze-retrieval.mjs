import { readFile, writeFile } from 'node:fs/promises';
import { realEnvironment } from './real-retrieval.mjs';
import { withErrorReporting, setupError } from './database.mjs';
import { MODEL } from '../src/embeddings.ts';
import { policySearchSql, productSearchSql, vectorLiteral } from '../src/retrieval-queries.ts';
import { requireRemoteApproval } from './approval.mjs';

requireRemoteApproval('retrieval query-plan analysis');

function planSummary(node) {
  return {
    type: node['Node Type'], relation: node['Relation Name'], index: node['Index Name'],
    estimatedRows: node['Plan Rows'], actualRows: node['Actual Rows'],
    rowsRemovedByFilter: node['Rows Removed by Filter'], totalCost: node['Total Cost'],
    sharedHitBlocks: node['Shared Hit Blocks'], sharedReadBlocks: node['Shared Read Blocks'],
    children: (node.Plans ?? []).map(planSummary),
  };
}
function usesVectorIndex(node) {
  return /_embedding_hnsw$/.test(node.index ?? '') || node.children.some(usesVectorIndex);
}

await withErrorReporting(async () => {
  const after = process.argv[2] === '--after-index';
  if (process.argv.length > (after ? 3 : 2)) throw setupError('Usage: node scripts/analyze-retrieval.mjs [--after-index]');
  const backend = await realEnvironment();
  const productCases = [
    { id: 'P1', company: 'shared', question: 'Do you have product 701?', code: '701', expected: 701 },
    { id: 'P2', company: 'shared', question: 'Show me item 701.', code: '701', expected: 701 },
    { id: 'P3', company: 'enterprise', question: 'Can I order 801?', code: '801', expected: 801 },
  ];
  const vectors = await backend.vectors(productCases.map(row => row.question), 'product-code-real-vectors');
  const comparison = [];
  for (const [i, item] of productCases.entries()) {
    const result = await backend.read(item.company, async (client, orgId) => {
      const { rows: semantic } = await client.query(productSearchSql, [orgId, vectorLiteral(vectors[i]), MODEL, 3]);
      // Full-text indexing includes the actual code (the integer product_id).
      // The code is extracted from the user's question, not invented as a SKU.
      const { rows: words } = await client.query(`SELECT product_id AS "productId", name,
        ts_rank_cd(to_tsvector('simple', product_id::text || ' ' || name || ' ' || description), plainto_tsquery('simple', $2)) AS rank
        FROM sales.products WHERE org_id=$1 AND
        to_tsvector('simple', product_id::text || ' ' || name || ' ' || description) @@ plainto_tsquery('simple', $2)
        ORDER BY rank DESC, product_id LIMIT 3`, [orgId, item.code]);
      const { rows: [count] } = await client.query('SELECT count(*)::int AS count FROM sales.products WHERE org_id=$1', [orgId]);
      return { ...item, catalogSize: count.count,
        semantic: semantic.map(({ productId, similarity }) => ({ productId, similarity })),
        words: words.map(({ productId, rank }) => ({ productId, rank })),
        semanticHit: semantic.some(row => row.productId === item.expected), wordHit: words.some(row => row.productId === item.expected) };
    });
    comparison.push(result);
    console.log(JSON.stringify(result));
  }
  const questions = JSON.parse(await readFile('evals/retrieval.json', 'utf8'));
  const policyVectors = await backend.vectors(questions.map(row => row.question), 'retrieval-real-vectors');
  const plans = [];
  for (const company of ['shared', 'enterprise']) {
    const questionIndex = questions.findIndex(row => row.company === company);
    const productIndex = productCases.findIndex(row => row.company === company);
    await backend.read(company, async (client, orgId) => {
      const { rows: indexes } = await client.query(`SELECT indexname, indexdef FROM pg_indexes
        WHERE schemaname='sales' AND indexname IN ('policy_passages_embedding_hnsw','products_description_embedding_hnsw') ORDER BY indexname`);
      if (after && (indexes.length !== 2 || indexes.some(index => !index.indexdef.includes('USING hnsw')))) {
        throw setupError('Both approved HNSW indexes must exist before the after-index analysis.');
      }
      for (const [kind, sql, params, table] of [
        ['policy', policySearchSql, [orgId, vectorLiteral(policyVectors[questionIndex]), MODEL], 'sales.policy_passages'],
        ['product', productSearchSql, [orgId, vectorLiteral(vectors[productIndex]), MODEL, 3], 'sales.products'],
      ]) {
        const { rows: [count] } = await client.query(`SELECT count(*)::int AS count FROM ${table} WHERE org_id=$1`, [orgId]);
        const { rows } = await client.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + sql, params);
        const raw = rows[0]['QUERY PLAN'][0];
        const plan = planSummary(raw.Plan);
        const result = { company, kind, tenantRows: count.count, indexes, vectorIndexUsed: usesVectorIndex(plan),
          planningMs: raw['Planning Time'], executionMs: raw['Execution Time'], plan };
        plans.push(result);
        console.log(JSON.stringify(result));
      }
    });
  }
  const result = { stage: after ? 'after-index' : 'before-index', comparison,
    hybridAdded: false,
    hybridReason: 'No observed improvement over semantic retrieval in these three questions. Each company has only one product, so this comparison cannot establish a useful ranking advantage.', plans };
  await writeFile(`evals/analysis-${after ? 'after' : 'before'}-index.json`, JSON.stringify(result, null, 2) + '\n');
});
