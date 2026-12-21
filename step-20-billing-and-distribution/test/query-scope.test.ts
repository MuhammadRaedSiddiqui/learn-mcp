import { expect, it } from "vitest";
import {
  anomaliesSql, customerExistsSql, insertOrderItemsSql, insertOrderSql, listOrdersSql, questionSql, questions,
} from "../src/sales-queries";

it("requires explicit tenant filters on each business query", () => {
  const oneTable = [
    ["customer lookup", customerExistsSql],
    ["insert order", insertOrderSql],
    ["insert items", insertOrderItemsSql],
    ["staging anomalies", anomaliesSql],
  ];
  for (const [name, sql] of oneTable) {
    expect(sql, `${name} must constrain its source by org_id`).toMatch(
      /\bWHERE\s+(?:\w+\.)?org_id\s*=\s*\$1\b/i,
    );
  }
  expect(listOrdersSql, "list orders must constrain orders by org_id").toMatch(/\bWHERE\s+o\.org_id\s*=\s*\$1\b/i);
  expect(listOrdersSql, "list orders must constrain product matches by org_id").toMatch(/\bWHERE\s+i\.org_id\s*=\s*\$1\b/i);
  expect(listOrdersSql).toMatch(/JOIN sales\.customers c USING \(org_id, customer_id\)/);
  const questionNames = [...Object.keys(questions) as (keyof typeof questions)[], "product_revenue" as const];
  for (const question of questionNames) {
    const normalized = questionSql(question, "normalized");
    expect(normalized).toMatch(/\bWHERE\s+o\.org_id\s*=\s*\$1\b/i);
    expect(normalized.match(/JOIN sales\.\w+ \w+ USING \(org_id, \w+\)/g)).toHaveLength(4);
    expect(questionSql(question, "flat")).toMatch(/\bWHERE\s+f\.org_id\s*=\s*\$1\b/i);
  }
  expect(insertOrderSql).toMatch(/INSERT INTO sales\.orders \(org_id,.*\)\s*SELECT \$1,/);
  expect(insertOrderItemsSql).toMatch(/INSERT INTO sales\.order_items \(org_id,.*\)\s*SELECT \$1,/);
});
