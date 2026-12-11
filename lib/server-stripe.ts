import "server-only";

import Stripe from "stripe";

function getStripeSandboxSecretKey() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  return secretKey && /^sk_test_[a-zA-Z0-9]+$/.test(secretKey) ? secretKey : null;
}

export function getStripe() {
  const secretKey = getStripeSandboxSecretKey();
  if (!secretKey) {
    throw new Error("Set STRIPE_SECRET_KEY to a Stripe sandbox secret key.");
  }

  return new Stripe(secretKey);
}

export function getStripeWebhookSecret() {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  return secret && /^whsec_\S+$/.test(secret) ? secret : null;
}

export function stripePaymentAvailability() {
  const sandboxConfigured = Boolean(getStripeSandboxSecretKey());
  const development = process.env.NODE_ENV === "development";
  const checkout = sandboxConfigured && Boolean(getStripeWebhookSecret()) &&
    (development || process.env.MARKETPLACE_CHECKOUT_ENABLED === "true");

  return { sellerOnboarding: checkout || (sandboxConfigured && development), checkout };
}

export async function stripeSellerPaymentsReady(stripe: Stripe, accountId: string, options: Stripe.RequestOptions) {
  const account = await stripe.v2.core.accounts.retrieve(accountId, { include: ["configuration.merchant"] }, options);
  const capabilities = account.configuration?.merchant?.capabilities;
  return account.closed !== true && account.livemode === false && capabilities?.card_payments?.status === "active" &&
    capabilities.stripe_balance?.payouts?.status === "active";
}
