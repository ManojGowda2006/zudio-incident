# Zudio Incident Audit

## Profiling Table

| Endpoint | Response Time | Query Count | Observation |
|---|---:|---:|---|
| GET /api/products | 139ms | 1 | Returns the latest products page normally. |
| GET /api/products?search=shirt | 6ms | 1 | Safe search path returns no matches for the current seed data. |
| GET /api/products?search=%25%27%20OR%20%271%27%3D%271%27%20--%20 | 124ms | 1 | SQL injection payload returns all 200 products. |
| POST /api/auth/register | 22ms | 2 | New user is created and token is returned. |
| POST /api/auth/login | 7ms | 1 | Login succeeds for the freshly registered user. |
| GET /api/orders/history | 74ms | 57 | Seeded user history works, but query count scales with orders/items. |
| POST /api/cart/checkout | 23ms | 5 | Order succeeds with coupon and no stock reduction. |
| POST /api/cart/checkout same coupon | 7ms | 2 | Sequential reuse is rejected, but the check/update is still race-prone. |
| GET /api/products after checkout | 5ms | 1 | Stock remains unchanged after purchase. |

## Bug Summary

| # | Severity | Bug | One-line Description |
|---|---|---|---|
| 1 | CRITICAL | SQL Injection | Product search concatenates raw user input into SQL. |
| 2 | CRITICAL | Plaintext Passwords | Passwords are stored and readable without hashing. |
| 3 | HIGH | Coupon Race | Coupon validation and consumption are not atomic. |
| 4 | CRITICAL | Stock Not Decremented | Purchases do not reduce inventory at all. |
| 5 | MEDIUM | N+1 Order History | Order history performs per-order and per-item lookups. |

## Bug 1: SQL Injection in Product Search

**Severity:** CRITICAL
**File:** src/controllers/product.controller.js
**Line:** 14

**Root Cause:**
The search string is interpolated directly into the SQL text. Because the query is built with string concatenation instead of parameters, an attacker can close the LIKE pattern and inject SQL logic.

**Reproduction Steps:**
1. Request `GET /api/products?search=%25%27%20OR%20%271%27%3D%271%27%20--%20`
2. Observe the endpoint returns all 200 products instead of filtering by the literal search term.
3. Expected: zero or a few literal matches. Actual: attacker-controlled SQL changes the result set.

**Affected Users / Impact:**
Anyone using product search. This can leak product data today and can be escalated to broader database abuse if additional SQL is injected.

**Fix Plan:**
Use a parameterized query with a wildcard parameter, e.g. `ILIKE '%' || $1 || '%'`, and keep all SQL text static.

## Bug 2: Plaintext Password Storage

**Severity:** CRITICAL
**File:** src/controllers/auth.controller.js
**Line:** 26

**Root Cause:**
Registration writes the raw password string to the database, and the seeded user rows also ship with plaintext passwords. That means a direct DB read exposes account secrets immediately.

**Reproduction Steps:**
1. Query the database directly: `SELECT id, email, password FROM users ORDER BY id LIMIT 3;`
2. Observe plaintext values such as `aarav1000`, `priya1001`, and `rohan1002`.
3. Expected: salted bcrypt hashes. Actual: cleartext credentials.

**Affected Users / Impact:**
Any user stored in the database. If the DB is ever copied, dumped, or read by an insider, all passwords are exposed and reusable elsewhere.

**Fix Plan:**
Hash passwords with bcrypt at registration, compare with `bcrypt.compare` at login, and update seed data so the baseline dataset also contains hashes.

## Bug 3: Coupon Redemption Race

**Severity:** HIGH
**File:** src/controllers/checkout.controller.js
**Line:** 46

**Root Cause:**
Coupon validation is a read-then-write sequence. The code first checks `used = false`, then later marks the coupon as used after the order is created. Two concurrent requests can both pass the check before either one updates the row.

**Reproduction Steps:**
1. Fire two checkout requests at the same time with the same fresh coupon code.
2. Observe that one request can complete before the other notices the coupon was consumed; under load, multiple requests can slip through the validation window.
3. Expected: the second request should fail atomically as soon as the coupon is reserved. Actual: the reservation happens too late.

**Affected Users / Impact:**
Promotions and finance. This allows the same coupon to be redeemed more times than intended, directly impacting revenue and campaign accuracy.

**Fix Plan:**
Replace the separate select/update flow with a single atomic `UPDATE ... WHERE used = false RETURNING *` inside the checkout flow, and fail fast when no row is returned.

## Bug 4: Inventory Never Decrements

**Severity:** CRITICAL
**File:** src/controllers/checkout.controller.js
**Line:** 77

**Root Cause:**
The stock-decrement loop is commented out, so successful orders write order records but never reduce product inventory. The database and the storefront drift apart immediately.

**Reproduction Steps:**
1. Place an order for a product.
2. Request `GET /api/products` before and after checkout.
3. Observe the stock value stays unchanged even though the purchase succeeded.

**Affected Users / Impact:**
All customers and operations staff. Inventory becomes unreliable, overselling becomes possible, and negative stock can appear once other systems try to reconcile reality.

**Fix Plan:**
Move order creation, item insertion, and stock decrement into one transaction, add `stock >= quantity` protection, and roll back if any step fails.

## Bug 5: N+1 Order History Query Pattern

**Severity:** MEDIUM
**File:** src/controllers/order.controller.js
**Line:** 19

**Root Cause:**
The handler fetches orders, then fetches items for each order, then fetches product details for each item. That creates a query count that grows with the size of the result set.

**Reproduction Steps:**
1. Log in as a seeded user with many orders.
2. Request `GET /api/orders/history`.
3. Observe the profile output: `74ms | 57 queries` for the current seed data.

**Affected Users / Impact:**
Anyone opening order history. The endpoint gets slower as data grows and becomes increasingly expensive at scale.

**Fix Plan:**
Replace the nested lookup loop with a single joined query and add the supporting indexes on `orders.user_id` and `order_items.order_id`.

## Verification Table

| Bug | Before | After | Verification Method |
|---|---|---|---|
| SQL Injection | Returns all products | Returns 0 results for the literal string | GET /api/products?search=%25%27%20OR%20%271%27%3D%271%27%20--%20 |
| Plaintext Passwords | Cleartext passwords in DB | bcrypt hashes like `$2b$12$...` | SELECT id, email, password FROM users ORDER BY id LIMIT 3 |
| Coupon Race | Race window exists | Second reuse is rejected with invalid/expired coupon | POST /api/cart/checkout twice with the same coupon |
| Stock Decrement | Stock unchanged after checkout | Stock reduced from 243 to 241 | GET /api/products/1 before vs after checkout |
| N+1 Order History | 74ms / 57 queries | Single joined query path | GET /api/orders/history for a seeded user |