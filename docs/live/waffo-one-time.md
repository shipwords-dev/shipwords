# Waffo one-time credit packs (jewelry-tryon)

Single pack: `studio-100` — USD 19.00 (`price.amount: 1900`), 100 image credits,
`kind: credits`, `expiresDays: null`. Catalog is server-only (`site.config.ts`);
the client never sends price or credits. One site = one Waffo provider; no
subscriptions, no portal (`portalUrl` throws).

## Env (server only, never in git)

| Name | Meaning |
| --- | --- |
| `WAFFO_MODE` | `test` (sandbox, no real charge) or `prod`. Blank = checkout disabled. |
| `WAFFO_MERCHANT_ID` | Waffo merchant ID. |
| `WAFFO_PRIVATE_KEY_BASE64` | Base64 of the merchant private-key PEM, no newlines (`base64 -i key.pem \| tr -d '\n'`). Decoded once in `createProvider`; never logged. |
| `WAFFO_STORE_ID` | Verified TryOnStudio store ID (reconciliation checks `onetimeProduct.id`). |
| `WAFFO_PRODUCT_ID` | Waffo one-time product ID for the $19 pack. |

Gating (`packages/core/src/server.ts`): `waffoReady` requires all five;
`waffoCheckoutAvailable = waffoReady && accountSignInAvailable`
(mail or Google OAuth; locally `MAIL_LOG=1` counts). When false,
`POST /api/billing/checkout` returns `503 checkout_unavailable`, the pricing
button shows “Checkout coming soon”, and the studio hides the credits option.
`GET` public config exposes only booleans (`checkoutAvailable`, `checkoutTest`),
never secrets (`src/lib/public-config.ts`).

## Flow

1. `POST /api/billing/checkout { productId: "studio-100" }` (signed-in only):
   inserts `orders` row (`ord_*`, `pending`), calls
   `checkout.createSession({ productId, currency: USD, orderMerchantExternalId: orderId, successUrl, metadata: { orderId, userId, productId } }, { idempotencyKey: orderId })`,
   stores `checkoutRef = orderId`, returns `{ url, orderId }`.
   The merchant order ID survives hosted-checkout session replacement, so it is
   the stable reconciliation key.
2. Return: `successUrl = {APP_URL}/billing/return?order={orderId}&next={returnPath}`.
   `/billing/return` polls `POST /api/billing/sync { orderId }`, which calls
   `fetchCheckout(checkoutRef)` once instead of waiting for the webhook.
3. Webhook `POST /api/webhooks/waffo`: `parseWebhook` checks
   `x-waffo-signature` via `@waffo/pancake-ts verifyWebhook(body, sig, { environment: mode })`,
   rejects bodies > 64 KiB, accepts only `order.completed` / `refund.succeeded`,
   maps them to `{ kind: "checkout", ref: orderMerchantExternalId }`.
   Unknown events return `{ received: true, ignored: true }` (200).
   `handleWebhook` dedupes by `(provider, eventId)`, then `reconcileTarget`
   re-fetches provider state — the event body never grants credits.
   While the payment is not yet queryable the outcome is `ignored` and the route
   returns `503 payment_state_pending` so Waffo retries; otherwise 200.
4. Reconciliation (`fetchCheckout`, `reconcile.ts`): GraphQL
   `onetimeOrders(storeId, orderMerchantExternalId)` (limit 2 — duplicates are an
   error) + `payments(orderMerchantExternalId)` + `refunds(paymentId)`.
   Requires order `completed`, exact `storeId`/`productId`/`orderId`/`userId`
   match, single `succeeded` payment, `subtotal` == list price (USD), `total`
   (incl. tax) stored as `amount`, refunds summed (failed ones ignored, capped at
   `amount`). `metadataTrusted: false`, so underpriced payments map to no product
   (`unmapped`, no grant). Credits: `pay:waffo:{paymentRef}` idempotency,
   order → `paid` only for the same user/product; refunds/disputes claw back by
   ratio via `convergeRevoked`. Receipt: `GET /api/billing/receipt?order=` →
   Waffo invoice URL (`invoiceToken`), 302 for the owner's paid orders only.

## Security

- Secrets come only from `process.env` at runtime (`CoreEnv`); `.env.example`
  ships empty Waffo values. No secret is imported by pages, embedded in the
  client bundle (`tools/check-site.mjs` scans for `.env` values), or written to
  logs — `handlers.ts` logs only `eventId/type/error message`.
- Private key is `WAFFO_PRIVATE_KEY_BASE64`; the PEM never touches the repo.

## Verify

```bash
pnpm --filter @shipwords/core check        # typecheck + vitest (incl. test/waffo.test.ts)
pnpm --filter "./sites/jewelry-tryon" check # typecheck + build + check-site
```

`test/waffo.test.ts` (mocked GraphQL): stable order ref + return URL preserved,
authoritative subtotal vs tax-inclusive total, failed refunds ignored, pending
orders unresolved, substituted product/price rejected, forged webhook rejected
before any provider query.

Live (needs `WAFFO_MODE=test` + store creds + sign-in): sign in → `POST
/api/billing/checkout` → 302/hosted URL → pay in sandbox → webhook 200 →
`GET /api/billing/me` shows balance +100 and order `paid`. Without creds the
same checkout returns `503 checkout_unavailable` and a bad signature returns
`400 invalid_signature`.
