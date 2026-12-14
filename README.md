# Kanto Finds

Kanto Finds is a mobile-first marketplace. Visitors can browse items, post a listing, and message a seller without creating an account. The app uses React 19, Next.js 15, Tailwind CSS, shadcn/ui, Supabase Postgres and Storage, and Vercel.

[Open the live marketplace](https://kanto-finds.vercel.app/)

## Try the four assessment flows

1. **Create a listing.** Add a photo, title, description, price, seller email, and category. Select **Publish listing** and refresh the detail page to check that the listing and photo are still there. The seller email appears on the public detail page.
2. **Browse by category.** Select the category you used. Check that the new listing appears and listings in other categories disappear. Select **All** to return to the full catalog.
3. **Open a listing.** Open a card and copy its URL into another tab. Check that the page shows the photo, title, price, category, description, and seller email.
4. **Message the seller.** Use two email addresses you control if you're testing email delivery. Submit a message and look for **Message saved**. If you have access to the Supabase project, check that the `messages` table has a new row for that listing.

Search looks for the text you enter in listing titles and descriptions. You can use category filters at the same time. Upload up to three JPEG, PNG, or WebP photos. The first photo is the cover. Open the detail page to swipe through the gallery or select a thumbnail. The catalog and detail page also show when the listing was posted.

With Brevo configured, the seller receives the buyer's message by email and can reply directly to the buyer. The buyer receives a separate receipt. Supabase stores the message before the app requests email delivery.

## Run locally

1. Install Node.js 22 or later, then run `npm ci` from the repository root.
2. Create a Supabase project with the Data API enabled. Run [the initial migration](supabase/migrations/001_marketplace.sql) once in the SQL Editor. It creates the listings and messages tables and the listing photos bucket.
3. Copy [`.env.example`](.env.example) to `.env.local`. Set `SUPABASE_URL` to the project URL and `SUPABASE_SECRET_KEY` to the server secret key. Keep the secret in server environment variables.
4. Run `npm run dev` and open [the local app](http://localhost:3000/).

To enable email, set `BREVO_API_KEY` and `BREVO_SENDER_EMAIL` to your Brevo API key and verified sender address. If you run the app on a different port or domain, set `MARKETPLACE_ORIGIN` to the origin to use in listing links.

## Close a direct sale

Apply migrations 001 through 006, then run [the wallet payments migration](supabase/migrations/007_wallet_payments.sql). Configure Brevo so sellers can verify their listing email.

1. In **Manage listings**, verify the listing email. For an available PHP listing with a price, open **GCash and Maya settings** and save the wallet account number and receive QR image for each method you want to offer.
2. As a buyer, open the listing and select **Buy Now**. Choose an available method to view the account number and QR code, then pay in the wallet app. **Message Seller** is available for questions.
3. Once the seller confirms receipt in their wallet, they can select **I received payment directly from the buyer** and click **Mark as Sold** in **Manage listings**.

A seller-confirmed sale records the listing status in Supabase. It has no hosted checkout or payment receipt.

## Optional Stripe sandbox payments

Run the catalog, listing creation, and seller messaging with the initial migration and the Supabase settings above. Stripe is optional on the hosted site.

To test Stripe Connect, apply [the payment migration](supabase/migrations/002_stripe_connect.sql) and [the seller onboarding migration](supabase/migrations/003_seller_onboarding.sql). Use an authorized Stripe sandbox with Connect access. Set `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and `MARKETPLACE_ORIGIN` for your test environment. Use [a Connect webhook](https://docs.stripe.com/connect/webhooks) at `/api/stripe/webhook` for `checkout.session.completed`, `checkout.session.expired`, and `account.updated`. Configure Brevo for seller verification.

In development, **Manage listings** shows Stripe onboarding with a sandbox API key. **Buy Now** also requires the webhook signing secret. On Vercel, set `MARKETPLACE_CHECKOUT_ENABLED=true` after you configure and check the webhook. For a portfolio deployment with buyer and seller messaging, leave that flag blank. Reconcile pending Stripe orders before retiring a sandbox. [Checkout recovery](docs/checkout-recovery.md)

## Deploy to Vercel

Set the Supabase variables in the Vercel **Production** environment. Add the Brevo variables to enable email there. Link the local folder to the project with `npx vercel link`, then run `npx vercel --prod`.

## Check PayPal sandbox access

1. In PayPal Developer, open **Apps & Credentials → Sandbox → Create App**. Select **Platform** and check whether **Platform Fee** is available in the app settings. [Platform setup](https://developer.paypal.com/platforms/create-account/)
2. Set `PAYPAL_SANDBOX_CLIENT_ID` and `PAYPAL_SANDBOX_CLIENT_SECRET` in your local `.env.local`.
3. From the project root, run `node --env-file=.env.local scripts/check-paypal-sandbox.mjs`. It checks authentication and the Partner Referrals permission without displaying credentials or tokens. [Partner Referrals API](https://developer.paypal.com/api/partner-referrals/v2/partner-referrals-create)

A passing check confirms referral access at the OAuth scope level. Confirm platform fees separately with a completed sandbox purchase that records the seller allocation and expected fee.

## Run the PayPal sandbox marketplace

1. Apply the [Supabase migrations](supabase/migrations) in numeric order, including [008_paypal_recovery.sql](supabase/migrations/008_paypal_recovery.sql) for declined payments. Skip migrations already applied. Deploy the branch to a public HTTPS test deployment on Vercel.
2. Set the sandbox client credentials, `PAYPAL_PARTNER_MERCHANT_ID`, `PAYPAL_PARTNER_ATTRIBUTION_ID`, and `MARKETPLACE_ORIGIN` for that deployment. Set the origin to the same public HTTPS address. Configure Brevo for seller email verification.
3. In the PayPal sandbox app, enable **Platform Fee**. Under **Sandbox Webhooks**, add or edit your deployment's `/api/paypal/webhook` URL and subscribe to [`PAYMENT.CAPTURE.COMPLETED` and `PAYMENT.CAPTURE.DECLINED`](https://developer.paypal.com/api/rest/webhooks/event-names/). Set `PAYPAL_SANDBOX_WEBHOOK_ID` from that webhook. Set `MARKETPLACE_PAYPAL_ENABLED=true` and redeploy. [PayPal webhook setup](https://developer.paypal.com/api/rest/webhooks/rest/)
4. Create a disposable USD test listing. Use **Manage listings** to verify the email on the listing, connect a Business sandbox seller, and enable the listing. In a separate browser session, select **Buy Now** then **PayPal Sandbox**. Approve the order with a Personal sandbox buyer.
5. On return, select **Complete sandbox payment** once. If the receipt still says pending, select **Refresh status**. Check that Supabase has one paid order and that the listing says **Sold**. In PayPal, check that the capture shows the seller proceeds and the 10% platform fee. Resend the webhook to verify that the paid timestamp and order count stay the same.

Before capture, an unused reservation can expire after 30 minutes. Once capture starts, **Refresh status** on the receipt or **Check availability** on the listing checks PayPal directly without charging again. This recovers a missed webhook. A verified payment marks the listing Sold. A confirmed final decline releases it. If the outcome remains uncertain, keep the reservation and review the order and capture in PayPal.

Run `node --test scripts/test-paypal-recovery.cjs` for offline regression tests using simulated responses. Use a completed sandbox purchase to test [webhook verification](https://developer.paypal.com/api/rest/webhooks/rest/#message-verification) end to end.
