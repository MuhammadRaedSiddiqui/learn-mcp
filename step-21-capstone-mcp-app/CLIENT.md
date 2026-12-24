# Stockroom Inventory

## Discovery notes

Interviewee: a friend playing the owner of a small stationery shop in Gulshan-e-Iqbal, Karachi. Interview date: 12-21-2026. Interview was in Roman Urdu and is summarised in English by me.

### Current process and pain points

- Sells pens, pencils, registers, notebooks, printing paper, files and school supplies: about 250 to 300 items.
- Tracks stock in a register and some Excel. Not every sale is recorded and much is remembered.
- Staff tell the owner when something runs low, and the owner checks stock every Saturday. There is no fixed reorder number per product.
- Orders mostly by WhatsApp list, sometimes by phone to suppliers in Saddar. Staff prepare the list and the owner approves before it is sent.
- Last problem: A4 paper ran out in school season. Staff and owner each thought the other had ordered. A customer wanted 10 reams and went elsewhere. Paper bought locally the same day cost about PKR 1,500 more.

### Users and approval responsibilities

- Users: owner (checks stock, approves orders), a senior salesman (updates stock, makes order lists, receives deliveries), a helper (counts stock, reports low stock). Only the owner may send the final order to a supplier.

### Data sources and constraints

- Must work easily on a mobile phone. If staff must open a laptop they will not use it.
- Wants a separate login per person to see who changed what. Purchase prices, supplier details and stock must never be visible to other shops. Staff should have only the access their job needs.

### Success measures

- Would pay PKR 2,000 to 3,000 a month if it really saves time and reduces mistakes. $99 a month is far too much for one shop. Would consider up to PKR 4,000 with WhatsApp support and initial setup included.

## One-page proposal

### Objective

Problem: stock and orders are tracked by memory, a register and WhatsApp. Staff and owner can both think an order was placed, which caused a lost sale and about PKR 1,500 extra cost.

Solution: Stockroom Inventory, used from ChatGPT or Claude. Ask what is low, prepare an order for one supplier, let the owner approve it, see what is on order, and record a delivery. Each shop's data is kept separate from every other shop, with separate sign-ins.

### Scope and exclusions

In scope (v1): low-stock check with quantities; staff prepare a private draft order for one supplier; only the owner/manager issues or cancels an order after confirmation; list of open orders to avoid double orders; record a full delivery and add it to stock; separate sign-in per person; separate data per shop.

Out of scope (next phase): partial deliveries (20 ordered, 15 arrive, 5 still pending); bulk import of the 250 to 300 existing products; hiding purchase prices from staff; sending orders to suppliers by WhatsApp from the app (the owner sends them himself); Urdu product names and screens; a dedicated mobile app (v1 uses the ChatGPT or Claude app on a phone, which I must test).

### Deliverables and timeline

Deliverables: the production connector for the shop; one sign-in per person (the owner as manager, the senior salesman and the helper as staff); the owner's main products and suppliers entered by hand (bulk import is next phase); a 30-minute training; WhatsApp support.

Proposed timeline: week 1, set up the shop, the sign-ins and the first products. Week 2, training, and the one-month free trial begins. End of month 1, review the results with the owner and decide whether to continue.

### Client and operator responsibilities

Owner: sets the reorder level for each product, approves every order, and sends the final order to the supplier himself. Staff: prepare draft orders, record deliveries and confirm actions in chat. Operator (me): hosting, sign-ins, support, fixes, and keeping each shop's data separate.

Risks: the AI can misread a request, so every consequential action asks for confirmation; reorder levels must be set per product by the owner.

## Price
PKR 3,500 a month including setup, training and WhatsApp support, with a one-month free trial.

### Setup fee
Included in the monthly price for this shop.

### Monthly fee and included support

The client's range is PKR 2,000 to 3,000 a month, up to PKR 4,000 with WhatsApp support and setup. My international list price of $99 a month does not fit one small Karachi shop. Proposed price for this client: PKR 3,500 a month including setup, training and WhatsApp support, with a one-month free trial. Cost behind it: see the hosting estimate in NOTES.md. Hosting is shared across shops on the same server, so this price is sustainable only with multiple shops. Honest note: with one shop the margin is thin.

### Additional costs
Partial deliveries, bulk import and Urdu screens are priced in a next phase.

## Demo feedback

### Observations

Demo date: 12-24-2026. Demo host: ChatGPT (owner prod_a and staff prod_b in Shop A). Feedback below is in my friend's own words (Roman Urdu), said during the demo. My friend played the owner of a small stationery shop, so this is a role-play client and not a real shop.

- First use: "Sabse pehle low stock wala feature use karunga. Roz shelf check karne ka time bach jayega."
- Mobile use: "Haan, phone par use kar lenge. Bas app simple honi chahiye. Mujhe fikar hai ke staff ghalat quantity enter na kar de ya stock update karna bhool na jaye."
- Price after demo: "2,500 PKR monthly reasonable hai. Agar setup, training aur technical support bhi mile toh 4,000 PKR tak consider kar sakta hoon. Pehle free trial chahiye hoga."
- Unexpected: the saved draft was confirmed in chat, but the form still displayed $0.00; staff cancellation returned a generic server error; one open order did not show its line items.
- Three acceptance tests passed (1, 2 and 4), test 3 is partial (staff cancellation was refused and the owner placed an order, but staff issuing an order was not tried), and test 5 failed as predicted.

### Requested changes

- "Partial delivery ka option, supplier ko WhatsApp par order bhejne ki facility aur open orders mein har item ki quantity."
- (My observation) Show updated draft quantities and totals in the form, simplify the confirmation process without removing approval safeguards, and show a clear permission-denied message to staff.
- (My observation) Show product names, quantities and expected delivery dates for open orders where available.

### Open questions

- Does an attempted staff order issuance return a permission refusal without a confirmation? The demo tested staff cancellation instead.
- Can staff use the workflow comfortably on a phone? Mobile use was discussed but not tested.
- Draft privacy between users was not independently tested.

## Acceptance tests

| # | test | what I will show | Expected (my prediction) | Result | Passed/Failed | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | "I ask what is low and the list with quantities comes immediately." | Show: ask "What is low in stock?" | Expected: stock table of low items with quantities. | Kraft box: 5 on hand, threshold 10; Address labels: 0 on hand, threshold 2. Friend's feedback: "Haan, yeh sahi hai. Ek baar poochne se pata chal gaya ke kitna stock baqi hai aur kya mangwana hai." | Passed | demo-test1.png (stock table and reorder status). |
| 2 | "Staff can pick a supplier and make an order list with products and quantities." | Show: a staff user saves draft lines for one supplier. | Expected: draft saved, private to that user, nothing ordered. | Staff saved 4 Kraft boxes to the Harbor Supply draft at $1.25 each ($5.00); no order placed. Confirmation shown; form still showed $0.00. Cross-user privacy not independently tested. Friend's feedback: "Haan, yeh bhi sahi hai. Staff order ki list bana sakta hai aur mujhe baad mein check karne ka time mil jata hai." | Passed | demo-test2.webp (confirmation for private draft); demo-test3.png (saved draft response). |
| 3 | "No order goes to the supplier without my approval." | Show: staff tries to issue an order and is refused; owner issues it after confirmation. | Expected: staff refused, owner succeeds. The app does not message the supplier; the owner sends it himself. | Staff cancellation returned a generic server error and the original order remained open; owner placed 4 Kraft boxes ($5.00). Demo scenario passed, but staff issuance was not attempted and the error did not establish the cause. Friend's feedback: "Bas staff ko permission wala message clearly dikhna chahiye." | Partial | demo-test4.png (staff cancellation); owner response: order 873c3593-04bc-4877-b15d-a074223a09f0, open. Direct staff issuance not tested. |
| 4 | "I can see what is ordered and not yet arrived, so I don't order twice." | Show: ask which orders are open. | Expected: list of open orders. | Both Harbor Supply orders were open, $5.00 and $3.75 ($8.75 total). Older order line items were not shown. Friend's feedback: "Yeh kaafi useful hai. Ab mujhe supplier ko dobara order dene se pehle pata chal jayega ke kya already mangwaya hua hai." | Passed | ChatGPT open-orders response: 873c3593-04bc-4877-b15d-a074223a09f0 and 43a1cb1b-65d4-46ae-8c29-5d4da8302aaf. |
| 5 | "If 20 boxes were ordered and 15 arrive, 15 go into stock and 5 stay pending." | Show: record a partial delivery. | Expected: not supported in v1 (full deliveries only). I expect this test to fail. | System only receives full orders; receiving the original order would add all 3 boxes. No receipt was approved; stock remained unchanged. Friend's feedback: "Nahi, yeh mere liye theek nahi hai. Agar 2 boxes aa gaye hain toh woh stock mein add hone chahiye aur teesra pending rehna chahiye." | Failed | demo-test5.png (full-order-only limitation); ChatGPT response confirming order remained open and stock unchanged. |
