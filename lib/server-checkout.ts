import "server-only";

import { createHash } from "node:crypto";
import type Stripe from "stripe";
import { BUYER_CHECKOUT_TOKEN_PATTERN, CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { supabase } from "@/lib/server-market";
import { getMarketplaceOrigin } from "@/lib/server-notifications";
import { getStripe, stripePaymentAvailability, stripeSellerPaymentsReady } from "@/lib/server-stripe";

const SESSION_RETRY_WINDOW_MS = 23 * 60 * 60 * 1000;
const STRIPE_REQUEST_OPTIONS = { timeout: 10000, maxNetworkRetries: 1 };
const ATTEMPT_COLUMNS =
  "id,listing_id,buyer_token_digest,stripe_account_id,amount_cents,application_fee_cents,currency,stripe_checkout_session_id,status,created_at";

type Database = ReturnType<typeof supabase>;
type CheckoutState = { kind: "hidden" | "buy" | "busy" | "sold" } | { kind: "resume"; orderId: string };
type CheckoutErrorCode =
  | "checkout-changed"
  | "unavailable"
  | "in-progress"
  | "confirmation-pending"
  | "try-again"
  | "owner-only"
  | "needs-review";

type CheckoutListing = {
  id: string;
  title: string;
  price: number | string;
  seller_email: string;
  payment_status: "available" | "reserved" | "sold";
  payment_seller_id: string | null;
};

type CheckoutAttempt = {
  id: string;
  listing_id: string;
  buyer_token_digest: string;
  stripe_account_id: string;
  amount_cents: number;
  application_fee_cents: number;
  currency: "usd";
  stripe_checkout_session_id: string | null;
  status: "pending" | "paid" | "released";
  created_at: string;
};

type CheckoutReceipt = Pick<CheckoutAttempt, "id" | "status" | "amount_cents"> & { provider?: "stripe" | "paypal" };

export class CheckoutInputError extends Error {
  constructor(public readonly code: CheckoutErrorCode) {
    super(code);
  }
}

function buyerDigest(buyerToken?: string) {
  return buyerToken && BUYER_CHECKOUT_TOKEN_PATTERN.test(buyerToken)
    ? createHash("sha256").update(buyerToken).digest("hex")
    : null;
}

export async function getBuyerCheckoutReceipt(
  listingId: string, buyerToken?: string, orderId?: string, includeProvider = false,
): Promise<CheckoutReceipt | null> {
  const digest = buyerDigest(buyerToken);
  if (!digest || !CHECKOUT_ID_PATTERN.test(listingId) || (orderId && !CHECKOUT_ID_PATTERN.test(orderId))) return null;

  const query = supabase().from("orders")
    .select(includeProvider ? "id,status,amount_cents,provider" : "id,status,amount_cents")
    .eq("listing_id", listingId)
    .eq("buyer_token_digest", digest);
  const { data, error } = await (orderId ? query.eq("id", orderId) : query.in("status", ["pending", "paid"]))
    .maybeSingle<CheckoutReceipt>();
  if (includeProvider && error?.code === "42703") return getBuyerCheckoutReceipt(listingId, buyerToken, orderId);
  if (error?.code === "PGRST205" || error?.code === "42P01") return null;
  if (error) throw new Error("Could not read the checkout receipt.");
  return data;
}

function checkoutOrigin() {
  const url = getMarketplaceOrigin();
  const localHttp = process.env.NODE_ENV === "development" && url?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.username || url.password || (url.protocol !== "https:" && !localHttp)) {
    throw new Error("Checkout requires a valid marketplace origin.");
  }
  return url.origin;
}

async function getCheckoutListing(client: Database, id: string) {
  const { data, error } = await client.from("listings")
    .select("id,title,price,seller_email,payment_status,payment_seller_id")
    .neq("payment_status", "archived")
    .eq("id", id)
    .maybeSingle<CheckoutListing>();
  if (error) throw new Error("Could not read listing checkout eligibility.");
  return data;
}

async function getEligibleAccount(client: Database, listing: CheckoutListing) {
  const price = Number(listing.price);
  if (!listing.payment_seller_id || !Number.isFinite(price) || price < 0.5 || price > 999999.99) return null;

  const { data, error } = await client.from("sellers")
    .select("stripe_account_id")
    .eq("id", listing.payment_seller_id)
    .eq("normalized_email", listing.seller_email.trim().toLowerCase())
    .eq("payments_ready", true)
    .maybeSingle<{ stripe_account_id: string | null }>();
  if (error) throw new Error("Could not read the seller's payment eligibility.");
  return data?.stripe_account_id ?? null;
}

async function getPendingAttempt(client: Database, listingId: string) {
  const { data, error } = await client.from("orders")
    .select(ATTEMPT_COLUMNS)
    .eq("listing_id", listingId)
    .eq("status", "pending")
    .not("stripe_account_id", "is", null)
    .maybeSingle<CheckoutAttempt>();
  if (error) throw new Error("Could not read the reserved checkout attempt.");
  return data;
}

export async function getListingCheckoutState(listingId: string, buyerToken?: string): Promise<CheckoutState> {
  if (!CHECKOUT_ID_PATTERN.test(listingId)) return { kind: "hidden" };

  try {
    const client = supabase();
    const listing = await getCheckoutListing(client, listingId);
    if (!listing) return { kind: "hidden" };
    if (listing.payment_status === "sold") return { kind: "sold" };
    if (!stripePaymentAvailability().checkout) return { kind: "hidden" };
    checkoutOrigin();
    if (listing.payment_status === "reserved") {
      const attempt = await getPendingAttempt(client, listingId);
      return attempt && attempt.buyer_token_digest === buyerDigest(buyerToken)
        ? { kind: "resume", orderId: attempt.id }
        : { kind: "busy" };
    }
    return { kind: await getEligibleAccount(client, listing) ? "buy" : "hidden" };
  } catch {
    // Browsing remains available when the payment schema or provider configuration is unavailable.
    return { kind: "hidden" };
  }
}

async function reserveCheckout(client: Database, listingId: string, digest: string) {
  const { data, error } = await client.rpc("reserve_listing_checkout", {
    p_listing_id: listingId,
    p_buyer_token_digest: digest,
  }).single<CheckoutAttempt>();

  if (error?.message === "checkout_in_progress") throw new CheckoutInputError("in-progress");
  if (error?.message === "listing_not_purchasable" || error?.message === "invalid_checkout_amount") {
    throw new CheckoutInputError("unavailable");
  }
  if (error || !data) throw new Error("Could not reserve the listing.");
  return data;
}

function stripeAccountOptions(attempt: CheckoutAttempt) {
  return { ...STRIPE_REQUEST_OPTIONS, stripeAccount: attempt.stripe_account_id };
}

function verifyStripeSession(attempt: CheckoutAttempt, session: Stripe.Checkout.Session) {
  if (session.livemode !== false || session.mode !== "payment" ||
    (attempt.stripe_checkout_session_id && session.id !== attempt.stripe_checkout_session_id) ||
    session.metadata?.kanto_finds_order_id !== attempt.id ||
    session.metadata?.kanto_finds_listing_id !== attempt.listing_id ||
    session.amount_total !== attempt.amount_cents || session.currency !== attempt.currency) {
    throw new CheckoutInputError("needs-review");
  }
}

async function getStripeSession(stripe: Stripe, attempt: CheckoutAttempt) {
  if (!attempt.stripe_checkout_session_id) throw new CheckoutInputError("needs-review");
  const session = await stripe.checkout.sessions.retrieve(
    attempt.stripe_checkout_session_id, {}, stripeAccountOptions(attempt),
  );
  verifyStripeSession(attempt, session);
  return session;
}

async function releaseExpiredCheckout(client: Database, attempt: CheckoutAttempt, session: Stripe.Checkout.Session) {
  verifyStripeSession(attempt, session);
  if (session.status !== "expired" || session.payment_status !== "unpaid") {
    throw new CheckoutInputError(session.status === "complete" || session.payment_status === "paid"
      ? "confirmation-pending" : "in-progress");
  }
  const { error } = await client.rpc("release_listing_checkout", {
    p_order_id: attempt.id,
    p_expected_session_id: session.id,
  });
  if (error) throw new Error("Could not release the expired checkout reservation.");
}

async function openSessionUrl(client: Database, attempt: CheckoutAttempt, session: Stripe.Checkout.Session) {
  verifyStripeSession(attempt, session);
  if (session.status === "expired") {
    await releaseExpiredCheckout(client, attempt, session);
    throw new CheckoutInputError("try-again");
  }
  if (session.status === "complete" || session.payment_status === "paid") {
    throw new CheckoutInputError("confirmation-pending");
  }
  if (session.status !== "open" || !session.url) throw new CheckoutInputError("needs-review");

  const url = new URL(session.url);
  if (url.origin !== "https://checkout.stripe.com") throw new CheckoutInputError("needs-review");
  return url.href;
}

export async function startListingCheckout(listingId: string, buyerToken: string, expectedOrderId?: string): Promise<string> {
  if (!stripePaymentAvailability().checkout || !CHECKOUT_ID_PATTERN.test(listingId)) throw new CheckoutInputError("unavailable");
  const digest = buyerDigest(buyerToken);
  if (!digest) throw new CheckoutInputError("try-again");

  const client = supabase();
  const listing = await getCheckoutListing(client, listingId);
  if (!listing || listing.payment_status === "sold") throw new CheckoutInputError("unavailable");

  const pending = listing.payment_status === "reserved" ? await getPendingAttempt(client, listingId) : null;
  if (listing.payment_status === "reserved" && !pending) throw new CheckoutInputError("try-again");
  if (pending && pending.buyer_token_digest !== digest) throw new CheckoutInputError("in-progress");
  if (expectedOrderId && pending?.id !== expectedOrderId) throw new CheckoutInputError("checkout-changed");

  const stripe = getStripe();
  if (pending?.stripe_checkout_session_id) {
    return openSessionUrl(client, pending, await getStripeSession(stripe, pending));
  }

  const origin = checkoutOrigin();
  const accountId = pending?.stripe_account_id ?? await getEligibleAccount(client, listing);
  if (!accountId) throw new CheckoutInputError("unavailable");
  if (!(await stripeSellerPaymentsReady(stripe, accountId, STRIPE_REQUEST_OPTIONS))) {
    throw new CheckoutInputError("unavailable");
  }

  const attempt = pending ?? await reserveCheckout(client, listingId, digest);
  if (attempt.stripe_checkout_session_id) {
    return openSessionUrl(client, attempt, await getStripeSession(stripe, attempt));
  }
  if (attempt.stripe_account_id !== accountId ||
    Date.now() - new Date(attempt.created_at).getTime() >= SESSION_RETRY_WINDOW_MS) {
    throw new CheckoutInputError("needs-review");
  }

  const itemUrl = new URL(`/item/${listing.id}`, origin);
  const metadata = { kanto_finds_order_id: attempt.id, kanto_finds_listing_id: listing.id };
  // The order ID survives unknown create or attach outcomes. A retry sends the same Stripe key.
  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    allowed_payment_method_types: ["card"],
    adaptive_pricing: { enabled: false },
    line_items: [{
      price_data: {
        currency: attempt.currency,
        unit_amount: attempt.amount_cents,
        product_data: { name: Array.from(listing.title).slice(0, 250).join("") },
      },
      quantity: 1,
    }],
    metadata,
    payment_intent_data: { application_fee_amount: attempt.application_fee_cents, metadata },
    cancel_url: new URL("?checkout=back", itemUrl).href,
    success_url: new URL("?checkout=payment-return", itemUrl).href,
  }, { ...stripeAccountOptions(attempt), idempotencyKey: `kanto-finds-checkout-v1-${attempt.id}` });
  verifyStripeSession(attempt, session);

  const { data: attached, error } = await client.rpc("attach_listing_checkout", {
    p_order_id: attempt.id,
    p_stripe_account_id: attempt.stripe_account_id,
    p_checkout_session_id: session.id,
  }).single<CheckoutAttempt>();
  if (error || !attached) throw new Error("Could not attach the Stripe Checkout Session to the order.");
  if (attached.status === "paid") throw new CheckoutInputError("confirmation-pending");
  return openSessionUrl(client, attached, session);
}

export async function cancelListingCheckout(listingId: string, buyerToken: string, expectedOrderId: string): Promise<void> {
  if (!stripePaymentAvailability().checkout || !CHECKOUT_ID_PATTERN.test(listingId)) throw new CheckoutInputError("unavailable");
  const digest = buyerDigest(buyerToken);
  if (!digest) throw new CheckoutInputError("owner-only");

  const client = supabase();
  const attempt = await getPendingAttempt(client, listingId);
  if (!attempt) return;
  if (attempt.buyer_token_digest !== digest) throw new CheckoutInputError("owner-only");
  if (attempt.id !== expectedOrderId) throw new CheckoutInputError("checkout-changed");

  const stripe = getStripe();
  let session = await getStripeSession(stripe, attempt);
  if (session.status === "open" && session.payment_status === "unpaid") {
    try {
      await stripe.checkout.sessions.expire(session.id, {}, stripeAccountOptions(attempt));
    } catch {
      // A completed or expired session can win the race. Retrieve it before releasing anything.
    }
    session = await getStripeSession(stripe, attempt);
  }
  await releaseExpiredCheckout(client, attempt, session);
}

export async function checkListingCheckoutAvailability(listingId: string): Promise<void> {
  if (!stripePaymentAvailability().checkout || !CHECKOUT_ID_PATTERN.test(listingId)) throw new CheckoutInputError("unavailable");
  const client = supabase();
  const attempt = await getPendingAttempt(client, listingId);
  if (!attempt) return;
  if (!attempt.stripe_checkout_session_id) throw new CheckoutInputError("in-progress");

  const session = await getStripeSession(getStripe(), attempt);
  await releaseExpiredCheckout(client, attempt, session);
}
