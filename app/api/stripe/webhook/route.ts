import type Stripe from "stripe";
import { settleStripeCheckoutEvent } from "@/lib/server-checkout-settlement";
import { refreshSellerStripeReadinessForAccount } from "@/lib/server-seller-onboarding";
import { getStripe, getStripeWebhookSecret } from "@/lib/server-stripe";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const secret = getStripeWebhookSecret();
  if (!secret) return Response.json({ error: "Webhook configuration is missing." }, { status: 503 });

  const signature = request.headers.get("stripe-signature");
  if (!signature) return Response.json({ error: "Stripe signature is required." }, { status: 400 });

  let stripe: Stripe;
  try {
    stripe = getStripe();
  } catch {
    return Response.json({ error: "Webhook configuration is missing." }, { status: 503 });
  }

  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(await request.text(), signature, secret);
  } catch {
    return Response.json({ error: "Stripe signature verification failed." }, { status: 400 });
  }

  try {
    if (event.livemode === false && event.type === "account.updated") {
      const accountId = event.account;
      const account = event.data?.object;
      if (typeof accountId === "string" && /^acct_[A-Za-z0-9]+$/.test(accountId) &&
          account?.object === "account" && account.id === accountId) {
        await refreshSellerStripeReadinessForAccount(stripe, accountId);
      }
    } else {
      await settleStripeCheckoutEvent(stripe, event);
    }
    return Response.json({ received: true });
  } catch {
    console.error("Stripe webhook processing failed.", { eventId: event.id, eventType: event.type });
    return Response.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
