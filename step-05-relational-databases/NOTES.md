Live MCP URL: https://learn-mcp-step-05.bhairaed636.workers.dev/mcp

# Step 05 — Sales data in Neon

## First normal form

Each cell holds one value. In `staging.flat_sales`, the bundle rows put pipe-separated values in `product_ids`, `product_names`, `category_ids`, `category_names`, `catalog_prices`, and `unit_prices`. Migration 002 splits these columns together by position and numbers the resulting lines within each order. The 400 source rows become 403 atomic order lines. Each product in a bundle takes the source line's quantity.

## Second normal form

Every non-key fact depends on the whole key. In `sales_1nf.lines`, the key is `(org_id, order_id, line_no)`, but `ordered_on`, `customer_id`, `customer_name`, `customer_email`, and `customer_city` depend on `(org_id, order_id)`. Migration 003 stores those facts once per order. The order item keeps its product, quantity, and sale price.

## Third normal form

A non-key fact should describe the row's key directly. In `sales_2nf.orders`, `customer_name`, `customer_email`, and `customer_city` depend on `customer_id`. In `sales_2nf.order_items`, `product_name`, `catalog_price`, and `category_id` depend on `product_id`, and `category_name` depends on `category_id`. Migration 004 moves those facts to `customers`, `products`, and `categories`. When older imports disagree, the most recent order supplies the current customer details. The comparison tool can still show the original city values and their effect on the spreadsheet's totals.

The line keeps `unit_price` as the price charged for that sale, including any discount. A catalog price change leaves past revenue intact. Every relationship carries `org_id` through its foreign key, so product and customer IDs can repeat across companies.

`db/anomalies.sql` demonstrates a partial city update, an attempted customer insert without a sale, and the loss of customer details when the final sale is removed. Its transaction rolls back the examples.

## Sales ER diagram

```mermaid
erDiagram
    customers ||--o{ orders : places
    categories ||--o{ products : groups
    orders ||--o{ order_items : contains
    products ||--o{ order_items : appears_on

    customers {
        text org_id PK
        integer customer_id PK
        text name
        text email
        text city
    }
    categories {
        text org_id PK
        integer category_id PK
        text name
    }
    products {
        text org_id PK, FK
        integer product_id PK
        integer category_id FK
        text name
        decimal catalog_price
    }
    orders {
        text org_id PK, FK
        integer order_id PK
        integer customer_id FK
        date ordered_on
    }
    order_items {
        text org_id PK, FK
        integer order_id PK, FK
        integer line_no PK
        integer product_id FK
        integer quantity
        decimal unit_price
    }
```

## How to test

Run `npm run typecheck` from this folder. For `npm test`, set `DATABASE_URL` to the `step-05` connection URL and `TEST_DATABASE_URL` to the direct connection URL for the separate, disposable `step-05-test` branch in the test process environment. The suite resets the Step 05 tables on the test database, rebuilds them from the migrations, and calls the MCP tools through verified auth in the Workers runtime.

After deploying, sign in with the MCP Inspector and seed the resulting company. Run `describe_schema` with no arguments, `answer_business_question` with `monthly_revenue`, and `compare_designs` with `revenue_by_city`. The comparison should report one customer with conflicting cities and three bundled lines.

## Reflection

- What I learned: Keeping each fact in one place stops mix-ups like one customer having two cities, but unit_price stays on the order line so old sales don't change.

- What was hard and how I got past it: Bundle rows packed several products into one cell, so I split the pipe-separated columns by position and turned 400 rows into 403 order lines.

- What I will learn on my own next: How to use Hyperdrive with Neon, add writes safely, and use row-level security to keep each company's data apart.
