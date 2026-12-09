https://learn-mcp-step-08.bhairaed636.workers.dev/mcp
Project defence video: PENDING (add the link here before submitting)

## Before submitting

- [ ] Project defence recorded and its link added above
- [ ] Reflection lines written in my own words
- [ ] Asked the organisers whether MCP Inspector and ChatGPT evidence is accepted instead of claude.png
- [ ] Committed, tagged step-08-done and pushed in GitHub Desktop
- [ ] Form submitted

Done when the Step 08 server retrieves only the signed-in company's policies and products, cites its sources, abstains when appropriate, and passes local and deployed checks.

Current status
- Remote D1 auth migrations, test accounts, company memberships, sample sales, and real bge-m3 policy/product embeddings are loaded.
- Both Step 08 Hyperdrive configs have caching disabled. The deployed Worker uses its own D1, KV and shared/dedicated Hyperdrive resources.
- HNSW migration 009 was explicitly approved and applied sequentially: shared, then enterprise. Index definitions were read back from both databases.
- Production policy threshold is 0.59. Redeployment was explicitly approved and completed for learn-mcp-step-08 only. Version: 030be2aa-4429-444b-9e1b-f857b66c494c. A POST to /mcp after deployment returned HTTP 401 with a Bearer authentication challenge, confirming the endpoint answers and requires authentication.
- No commit or push was performed. No credential file contents, passwords, tokens or connection strings were displayed.

Retrieval eval (2026-12-09)
- evals/retrieval.json contains exactly 12 frozen paraphrased questions: six per company, five answerable and one off-topic each. Expected sources are document plus rule line, or abstain.
- Real model: @cf/baai/bge-m3, 1,024 dimensions. The eval queries the actual loaded Neon passages using the non-bypass connector and a read-only tenant transaction, with the same SQL and passage acceptance function as the MCP tool.
- Found in returned top three: 10/10; correct abstentions: 2/2. Each company scored 5/5 answerable and 1/1 abstention. The post-HNSW recheck retained these results.
- Initial threshold 0.55 already scored 10/10 and 2/2. No question or expected citation was changed after seeing the real scores.

| ID | Question | Expected | Returned document:line (similarity), in rank order | Result |
| --- | --- | --- | --- | --- |
| S1 | How big a discount can I give a buyer without getting my manager involved? | discounts:1 | discounts:1 (0.775446); discounts:2 (0.671715) | PASS |
| S2 | Who needs to sign off if a customer wants a bigger discount? | discounts:2 | discounts:2 (0.691139); discounts:1 (0.608081) | PASS |
| S3 | My customer changed their mind about unused goods. How long have they got to send them back? | returns:1 | returns:1 (0.741371); returns:2 (0.638373) | PASS |
| S4 | A delivery arrived damaged. What do we need from the customer and how soon? | returns:2 | returns:2 (0.719991) | PASS |
| S5 | Our buyer has an approved business account. When does their bill need to be paid? | credit:1 | credit:1 (0.758564); credit:2 (0.676851) | PASS |
| S6 | Can you explain why Jupiter has so many moons? | abstain | none; nearest rejected credit:2 (0.295505) | PASS |
| E1 | Can I give a small discount myself, or must a manager approve every deal? | discounts:1 | discounts:1 (0.719377); discounts:2 (0.713735) | PASS |
| E2 | If a buyer asks for a discount beyond my limit, whose permission do I need? | discounts:2 | discounts:2 (0.732371); discounts:1 (0.686602) | PASS |
| E3 | A customer wants to return unused goods. What is the time limit after delivery? | returns:1 | returns:1 (0.742976); returns:2 (0.652515) | PASS |
| E4 | Some goods were damaged in delivery. How quickly should the buyer report it, and what evidence is needed? | returns:2 | returns:2 (0.786820); returns:1 (0.608136) | PASS |
| E5 | When is payment due for a business customer we've already approved for credit? | credit:1 | credit:2 (0.711573); credit:1 (0.701804) | PASS |
| E6 | How do I replace a laptop battery without losing my files? | abstain | none; nearest rejected returns:2 (0.484892) | PASS |

Threshold calibration
- Highest off-topic nearest similarity: 0.48489200805966615 (E6, rejected returns:2).
- Lowest similarity of an expected correct hit: 0.6911392582793044 (S2, discounts:2).
- Gap: 0.2062472502196383; midpoint: 0.5880156331694852. Selected 0.59, rounded near the midpoint, giving about 0.105 clearance above the worst observed off-topic match and 0.101 below the weakest expected hit.
- This is a reasonably wide observed gap, not a guarantee: there are only two negative examples and no held-out validation set. E5's expected credit:1 ranks second behind credit:2, so perfect top-three metrics do not mean perfect first-choice ranking or answer correctness.
- The higher threshold removes weak extra sources rather than inflating the headline scores, which were already perfect at 0.55. Real question vectors are cached under .wrangler using a hash of model and question texts so recalibration/rechecks do not spend inference again.

Offline CI
- npm run ci runs typecheck, the full Worker tests, check:secrets, then eval:retrieval with EMBEDDER=test. Credentials are stripped from child environments; remoteBindings is false in the Worker test configuration. No workflow file was added.
- The committed baseline requires at least 10 found-in-top-three and 2 correct abstentions; a drop in either exits nonzero.
- The test embedder is deterministic two-channel feature hashing with generic English stop-word filtering and simple plural folding. It has no mapping from questions to answers and no question/source-specific features. Its separate threshold is 0.1; this only verifies offline pipeline, SQL ranking, tenancy and abstention behavior, not real semantic quality.
- Initial offline runs detected false-positive abstentions from common words and single-bucket collisions; the regression gate failed as intended. The questions, expected citations, baseline and real-model threshold were preserved while fixing the generic test embedder.
- Final npm run ci result: PASS (exit 0): typecheck, 89/89 tests across nine suites, zero secret-pattern findings, and offline eval 10/10 found-in-top-three plus 2/2 correct abstentions. The final test-embedder score gap was 0.0753778300841611 (highest off-topic) to 0.15309310537021747 (lowest correct hit), with the unchanged offline threshold 0.1.

Product-code comparison
- The real catalog has one product per company; product_id is the available code, not a fabricated SKU.
- Word search uses PostgreSQL to_tsvector/plainto_tsquery with the simple configuration, indexing product ID, name and description, and querying the numeric code extracted from the question.

| ID | Company | Question | Expected product | Meaning result (cosine similarity) | Word result |
| --- | --- | --- | --- | --- | --- |
| P1 | shared | Do you have product 701? | 701 | 701 (0.368452) | 701 (rank 0.1) |
| P2 | shared | Show me item 701. | 701 | 701 (0.432035) | 701 (rank 0.1) |
| P3 | enterprise | Can I order 801? | 801 | 801 (0.372833) | 801 (rank 0.1) |

Both approaches found the expected product for all three questions. Hybrid search was NOT added: there is no observed benefit, and a one-product catalog cannot establish a useful ranking advantage; larger competing catalogs are needed before making that decision. Full-text rank and cosine similarity are different scales and are not compared as equivalent scores.

HNSW and EXPLAIN
- Migration: db/migrations/009_vector_indexes.sql. It creates policy_passages_embedding_hnsw and products_description_embedding_hnsw using vector_cosine_ops, then analyzes the three relevant tables. Forced RLS and the tenant predicates remain in place.
- Before adding indexes, EXPLAIN showed primary-key/bitmap access followed by distance sorting; no vector index was used.
- After the approved migration, EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON), through the non-bypass connector inside each company's read-only transaction, showed:

| Company | Search | Tenant-visible rows | HNSW used? | Plan | Execution ms |
| --- | --- | --- | --- | --- | --- |
| shared | policy | 6 | no | sequential scan(s) + distance sort | 0.254 |
| shared | product | 1 | no | sequential scan(s) + distance sort | 0.146 |
| enterprise | policy | 6 | no | sequential scan(s) + distance sort | 0.223 |
| enterprise | product | 1 | no | sequential scan(s) + distance sort | 0.126 |

HNSW starts to matter when the tenant-filtered candidate set is large enough that computing and sorting exact distances becomes a measured latency cost; there is no universal row-count cutoff. It trades exact recall, write speed and memory/storage for faster approximate nearest-neighbor retrieval, so keep RLS in place and remeasure recall under the same tenant filters as data grows.

These are tiny-table, server-side timing observations, not a latency benchmark or a speedup claim. Shared approximate graphs can affect tenant recall even while RLS prevents foreign-row disclosure; evaluate under the same filters before relying on ANN at scale. Detailed plan trees and index definitions are in evals/analysis-before-index.json and evals/analysis-after-index.json; vector literals and credentials are excluded from these reports.

Storage and Workers AI cost per 1,000 passages (estimate, checked 2026-12-09)
- pgvector vector storage is 4 * dimensions + 8 bytes. At 1,024 dimensions, each vector is 4,104 bytes; 1,000 vectors are 4,104,000 bytes, or 3.914 MiB, before text, tuple/TOAST metadata, primary keys and HNSW graph/index overhead. This is a vector-payload estimate, not a total database-size promise. [pgvector storage reference](https://github.com/pgvector/pgvector#vector-type)
- Assuming 100 tokens per passage: 1,000 * 100 = 100,000 input tokens. At the model page's $0.0118 per million input tokens, one embedding pass costs about $0.00118 (0.118 US cents), before free allowance. At 250 tokens per passage, the corresponding estimate is $0.00295. [bge-m3 pricing](https://developers.cloudflare.com/workers-ai/models/bge-m3/)
- The pricing table rounds bge-m3 to $0.012 per million input tokens and lists 1,075 neurons per million tokens; the 100-token assumption therefore consumes about 107.5 neurons. The daily allocation is 10,000 neurons shared with other Workers AI usage; this batch can fit within it if allowance remains. Workers Paid usage above the allowance is $0.011 per 1,000 neurons. Estimates exclude query embeddings, re-embedding, Workers requests and Neon charges. [Workers AI pricing and allowance](https://developers.cloudflare.com/workers-ai/platform/pricing/)

Evidence files
- evals/retrieval.json: frozen question set.
- evals/baseline.json: CI metric floors (10 hits, 2 abstentions).
- evals/results-real-initial.json: initial 0.55 real-model run.
- evals/results-real.json: final real-model and post-index results at 0.59.
- evals/calibration.json: observed score gap and threshold rationale.
- evals/results-test.json: most recent offline eval result.
- evals/analysis-before-index.json and evals/analysis-after-index.json: product comparison and EXPLAIN evidence.
- evals/cost-estimate.json: storage/inference assumptions and arithmetic.

Next gate
Approved redeployment completed for learn-mcp-step-08 only; version 030be2aa-4429-444b-9e1b-f857b66c494c. Client testing, screenshots, the learner's reflection and project defence remain separate submission work.

## Reflection

- What I learned: PENDING (write in my own words)
- What was hard and how I got past it: PENDING (write in my own words)
- What I will learn next on my own: PENDING (write in my own words)
