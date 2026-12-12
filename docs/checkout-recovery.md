# Recover a reserved sandbox checkout

Use this procedure if Stripe may have created a Checkout Session before the app received the response or saved its session ID. Work with an order from this project's Supabase database and its recorded connected account.

1. Open the pending row in `orders`. Record its `id`, `created_at`, `stripe_account_id`, and any saved `stripe_checkout_session_id`. Verify the matching listing is reserved.
2. If the session ID exists, retrieve it in that connected account. Otherwise, use the Stripe SDK to list Checkout Sessions in that account. Start five minutes before the recorded order creation time. Search through the earlier of now or 24 hours after creation, which covers the app's 23-hour retry window and leaves time for an in-flight request. Read all pages and match the order ID against `metadata.kanto_finds_order_id`. Use the sandbox key from your local environment. [List Checkout Sessions](https://docs.stripe.com/api/checkout/sessions/list)
3. If one match exists, verify the listing ID, currency, and amount against the order. Reconcile the session ID with `attach_listing_checkout(order_id, stripe_account_id, session_id)` in the Supabase SQL Editor. Use the immutable connected account recorded on the order.
4. If the session is open, the original buyer can resume checkout. To release the listing, expire that session in Stripe and verify that its status is `expired` and payment status is `unpaid`. Then call `release_listing_checkout(order_id, session_id)` to release that exact reservation. [Expire a Checkout Session](https://docs.stripe.com/api/checkout/sessions/expire)
5. If the session is complete or paid, keep it reserved for webhook confirmation. If the lookup has zero or multiple matches or the result remains unclear, keep the reservation and investigate the specific Stripe request. A local timeout, a cancel redirect, or a missing session ID cannot establish that a buyer can no longer pay.

Stripe v1 can prune idempotency keys after 24 hours. The app stops automatic creation retries before that window ends. Review late attempts using the steps above. [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## Recover a PayPal sandbox checkout

1. Find the pending PayPal order in Supabase. Check `paypal_order_id` and `paypal_capture_started_at`.
2. If capture has started, check the order and any capture in PayPal sandbox. Keep the reservation while PayPal is processing the capture or its outcome is uncertain.
3. If the matching capture completed, resend its `PAYMENT.CAPTURE.COMPLETED` notification from the PayPal sandbox Webhooks Events dashboard. Confirm that the order shows `paid` and the listing shows **Sold**. [PayPal event dashboard](https://developer.paypal.com/api/rest/webhooks/events-dashboard/)
4. If PayPal still shows the order as approved and uncaptured, reopen the receipt in the original buyer browser and select **Complete sandbox payment**. The app uses the same capture request ID for retries.
