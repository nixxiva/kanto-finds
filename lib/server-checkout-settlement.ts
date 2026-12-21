import "server-only";

import type Stripe from "stripe";
import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { supabase } from "@/lib/server-market";

type CheckoutOrder = {
  id: string;
  listing_id: string;
  stripe_account_id: string;
  stripe_checkout_session_id: string | null;
  stripe_payment_intent_id: string | null;
  status: "pending" | "released" | "paid";
  amount_cents: number;
  application_fee_cents: number;
  currency: "usd";
};

function matchesOrder(metadata: Stripe.Metadata | null, order: CheckoutOrder) {
  return metadata?.kanto_finds_order_id === order.id && metadata.kanto_finds_listing_id === order.listing_id;
}

async function getCheckoutOrder(client: ReturnType<typeof supabase>, orderId: string) {
  const { data: order, error: readError } = await client.from("orders")
    .select("id,listing_id,stripe_account_id,stripe_checkout_session_id,stripe_payment_intent_id,status,amount_cents,application_fee_cents,currency")
    .eq("id", orderId)
    .maybeSingle<CheckoutOrder>();
  if (readError) throw new Error("Could not read the Stripe checkout order.");
  return order;
}

async function releaseExpiredCheckout(
  client: ReturnType<typeof supabase>,
  order: CheckoutOrder,
  session: Stripe.Checkout.Session,
): Promise<"ignored" | "released"> {
  if (session.payment_status !== "unpaid") throw new Error("The expired Stripe Checkout Session is not unpaid.");
  if (order.stripe_checkout_session_id === null) {
    const { data, error } = await client.rpc("attach_listing_checkout", {
      p_order_id: order.id,
      p_stripe_account_id: order.stripe_account_id,
      p_checkout_session_id: session.id,
    }).single<Pick<CheckoutOrder, "status">>();
    if (error || !data) {
      const current = await getCheckoutOrder(client, order.id);
      if (current?.stripe_checkout_session_id === session.id && current.status !== "pending") return "ignored";
      throw new Error("Could not attach the expired Stripe Checkout Session.");
    }
    if (data.status !== "pending") return "ignored";
  }

  const { data: released, error } = await client.rpc("release_listing_checkout", {
    p_order_id: order.id,
    p_expected_session_id: session.id,
  });
  if (error) throw new Error("Could not release the expired Stripe checkout.");
  return released ? "released" : "ignored";
}

export async function settleStripeCheckoutEvent(
  stripe: Stripe,
  event: Stripe.Event,
): Promise<"ignored" | "settled" | "released"> {
  const isExpiry = event.type === "checkout.session.expired";
  if ((!isExpiry && event.type !== "checkout.session.completed") || event.livemode !== false || !event.account) {
    return "ignored";
  }

  const snapshot = event.data?.object;
  if (snapshot?.object !== "checkout.session" || snapshot.livemode !== false || typeof snapshot.id !== "string") {
    return "ignored";
  }
  const orderId = snapshot.metadata?.kanto_finds_order_id;
  const listingId = snapshot.metadata?.kanto_finds_listing_id;
  if (!snapshot.id || !orderId || !CHECKOUT_ID_PATTERN.test(orderId) || !listingId || !CHECKOUT_ID_PATTERN.test(listingId)) {
    return "ignored";
  }

  const client = supabase();
  const order = await getCheckoutOrder(client, orderId);
  if (!order) return "ignored";
  if (order.stripe_account_id !== event.account || !matchesOrder(snapshot.metadata, order) ||
    (order.stripe_checkout_session_id !== null && order.stripe_checkout_session_id !== snapshot.id)) {
    throw new Error("The Stripe event does not match the checkout order.");
  }
  if (isExpiry && order.status !== "pending") return "ignored";

  const session = await stripe.checkout.sessions.retrieve(
    snapshot.id,
    isExpiry ? {} : { expand: ["payment_intent"] },
    { stripeAccount: order.stripe_account_id, timeout: 10000, maxNetworkRetries: 1 },
  );
  if (session.id !== snapshot.id || session.livemode !== false || session.mode !== "payment" ||
    session.status !== (isExpiry ? "expired" : "complete") || !matchesOrder(session.metadata, order) ||
    session.amount_total !== order.amount_cents || session.currency !== order.currency) {
    throw new Error("The Stripe Checkout Session does not match the checkout order.");
  }
  if (isExpiry) return releaseExpiredCheckout(client, order, session);
  if (session.payment_status === "unpaid") return "ignored";

  const intent = session.payment_intent;
  if (session.payment_status !== "paid" || !intent || typeof intent === "string" ||
    intent.livemode !== false || intent.status !== "succeeded" || !matchesOrder(intent.metadata, order) ||
    intent.currency !== order.currency || intent.amount !== order.amount_cents ||
    intent.amount_received !== order.amount_cents || intent.application_fee_amount !== order.application_fee_cents ||
    (order.status === "paid" && order.stripe_payment_intent_id !== intent.id)) {
    throw new Error("The Stripe payment does not match the checkout order.");
  }
  if (order.status === "released") throw new Error("Stripe reports a payment for a released checkout.");

  const { error: writeError } = await client.rpc("settle_listing_checkout", {
    p_order_id: order.id,
    p_stripe_account_id: event.account,
    p_checkout_session_id: session.id,
    p_payment_intent_id: intent.id,
    p_amount_cents: intent.amount_received,
    p_application_fee_cents: intent.application_fee_amount,
    p_currency: intent.currency,
  });
  if (writeError) throw new Error("Could not settle the Stripe checkout order.");
  return "settled";
}
