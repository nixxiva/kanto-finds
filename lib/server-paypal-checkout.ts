import "server-only";

import { createHash } from "node:crypto";
import { BUYER_CHECKOUT_TOKEN_PATTERN, CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { CheckoutInputError } from "@/lib/server-checkout";
import { supabase } from "@/lib/server-market";
import { getMarketplaceOrigin } from "@/lib/server-notifications";
import { getPayPalSandboxConfig, paypalPaymentAvailability, paypalRequest, type PayPalSandboxConfig } from "@/lib/server-paypal";
import { isPayPalSellerReady } from "@/lib/server-paypal-seller";

const PROVIDER_ID = /^[A-Z0-9]{1,36}$/;
const RESERVATION_MS = 30 * 60 * 1000;
const CAPTURE_RETRY_WINDOW_MS = 5 * 60 * 60 * 1000;
const ATTEMPT_COLUMNS = "id,listing_id,paypal_merchant_id,paypal_order_id,paypal_capture_id,paypal_capture_started_at,buyer_token_digest,status,amount_cents,application_fee_cents,currency,created_at";

type Database = ReturnType<typeof supabase>;
type CheckoutState = { kind: "hidden" | "buy" | "busy" | "sold" } | { kind: "resume"; orderId: string };

type Listing = {
  id: string;
  title: string;
  price: number | string;
  seller_email: string;
  payment_status: "available" | "reserved" | "sold";
  payment_seller_id: string | null;
};

type Attempt = {
  id: string;
  listing_id: string;
  paypal_merchant_id: string;
  paypal_order_id: string | null;
  paypal_capture_id: string | null;
  paypal_capture_started_at: string | null;
  buyer_token_digest: string;
  status: "pending" | "paid" | "released";
  amount_cents: number;
  application_fee_cents: number;
  currency: "usd";
  created_at: string;
};

type Seller = { paypal_merchant_id: string | null; paypal_tracking_id: string | null };

type Money = { value?: string; currency_code?: string };
type Payee = { merchant_id?: string };
type PlatformFee = { amount?: Money; payee?: Payee };
type Capture = {
  id?: string;
  status?: string;
  final_capture?: boolean;
  amount?: Money;
  payee?: Payee;
  supplementary_data?: { related_ids?: { order_id?: string } };
  seller_receivable_breakdown?: { gross_amount?: Money; platform_fees?: PlatformFee[] };
};
type Order = {
  id: string;
  intent?: string;
  status: string;
  links?: { rel: string; href: string }[];
  purchase_units?: {
    reference_id?: string;
    amount?: Money;
    payee?: Payee;
    payment_instruction?: { platform_fees?: PlatformFee[]; disbursement_mode?: string };
    payments?: { captures?: Capture[] };
  }[];
};

function buyerDigest(buyerToken?: string) {
  return buyerToken && BUYER_CHECKOUT_TOKEN_PATTERN.test(buyerToken)
    ? createHash("sha256").update(buyerToken).digest("hex")
    : null;
}

function checkoutConfig() {
  const config = getPayPalSandboxConfig();
  if (!config || !paypalPaymentAvailability().checkout) throw new CheckoutInputError("unavailable");
  return config;
}

function checkoutOrigin() {
  const url = getMarketplaceOrigin();
  const localHttp = process.env.NODE_ENV === "development" && url?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.username || url.password || (url.protocol !== "https:" && !localHttp)) {
    throw new CheckoutInputError("unavailable");
  }
  return url.origin;
}

async function getListing(client: Database, listingId: string) {
  const { data, error } = await client.from("listings")
    .select("id,title,price,seller_email,payment_status,payment_seller_id")
    .neq("payment_status", "archived")
    .eq("id", listingId).maybeSingle<Listing>();
  if (error) throw new Error("Could not load PayPal checkout listing.");
  return data;
}

async function getEligibleSeller(client: Database, listing: Listing) {
  const price = Number(listing.price);
  if (!listing.payment_seller_id || !Number.isFinite(price) || price < 0.5 || price > 999999.99) return null;
  const { data, error } = await client.from("sellers").select("paypal_merchant_id,paypal_tracking_id")
    .eq("id", listing.payment_seller_id).eq("normalized_email", listing.seller_email.trim().toLowerCase())
    .eq("paypal_payments_ready", true).maybeSingle<Seller>();
  if (error) throw new Error("Could not read PayPal seller eligibility.");
  return data?.paypal_merchant_id && data.paypal_tracking_id ? data : null;
}

async function findAttempt(client: Database, column: "id" | "listing_id" | "paypal_order_id", value: string) {
  const query = client.from("orders").select(ATTEMPT_COLUMNS).eq("provider", "paypal").eq(column, value);
  const { data, error } = await (column === "listing_id" ? query.eq("status", "pending") : query).maybeSingle<Attempt>();
  if (error) throw new Error("Could not load PayPal checkout.");
  return data;
}

export async function getPayPalCheckoutState(listingId: string, buyerToken?: string): Promise<CheckoutState> {
  if (!paypalPaymentAvailability().checkout || !CHECKOUT_ID_PATTERN.test(listingId)) return { kind: "hidden" };
  try {
    checkoutOrigin();
    const client = supabase();
    const listing = await getListing(client, listingId);
    if (!listing) return { kind: "hidden" };
    if (listing.payment_status === "sold") return { kind: "sold" };
    if (listing.payment_status === "reserved") {
      const attempt = await findAttempt(client, "listing_id", listingId);
      if (!attempt) return { kind: "hidden" };
      return attempt.buyer_token_digest === buyerDigest(buyerToken)
        ? { kind: "resume", orderId: attempt.id }
        : { kind: "busy" };
    }
    return { kind: await getEligibleSeller(client, listing) ? "buy" : "hidden" };
  } catch {
    return { kind: "hidden" };
  }
}

function orderForBuyer(attempt: Attempt | null, digest: string, orderId?: string) {
  if (!attempt) throw new CheckoutInputError("checkout-changed");
  if (attempt.buyer_token_digest !== digest) throw new CheckoutInputError("owner-only");
  if (orderId && attempt.id !== orderId) throw new CheckoutInputError("checkout-changed");
  return attempt;
}

function readMoney(money: Money | undefined) {
  const value = money?.value;
  if (money?.currency_code !== "USD" || typeof value !== "string" || !/^\d{1,6}(?:\.\d{1,2})?$/.test(value)) return null;
  const [dollars, fraction = ""] = value.split(".");
  return Number(dollars) * 100 + Number(fraction.padEnd(2, "0"));
}

function agreesWhenReported(value: string | undefined, expected: string) {
  return value === undefined || value === expected;
}

function validateOrder(config: PayPalSandboxConfig, attempt: Attempt, order: Order) {
  const unit = Array.isArray(order.purchase_units) && order.purchase_units.length === 1 ? order.purchase_units[0] : null;
  const fees = unit?.payment_instruction?.platform_fees;
  if (order.id !== attempt.paypal_order_id || order.intent !== "CAPTURE" || !unit || unit.reference_id !== attempt.id ||
      unit.payee?.merchant_id !== attempt.paypal_merchant_id || readMoney(unit.amount) !== attempt.amount_cents ||
      !Array.isArray(fees) || fees.length !== 1 || readMoney(fees[0]?.amount) !== attempt.application_fee_cents ||
      !agreesWhenReported(fees[0]?.payee?.merchant_id, config.partnerMerchantId)) {
    throw new CheckoutInputError("needs-review");
  }
  return unit;
}

function orderPath(orderId: string | null) {
  if (!orderId || !PROVIDER_ID.test(orderId)) throw new CheckoutInputError("needs-review");
  return `/v2/checkout/orders/${orderId}`;
}

function receiptPath(attempt: Attempt) {
  return `/item/${attempt.listing_id}/checkout/${attempt.id}?paypal=return`;
}

function approvalLink(attempt: Attempt, order: Order) {
  if (order.status === "APPROVED" || order.status === "COMPLETED") return receiptPath(attempt);
  if (order.status !== "CREATED" && order.status !== "PAYER_ACTION_REQUIRED" && order.status !== "SAVED") {
    throw new CheckoutInputError("needs-review");
  }
  const target = order.links?.find(link => link.rel === "payer-action" || link.rel === "approve")?.href;
  const url = target ? new URL(target) : null;
  if (!url || url.username || url.password ||
      !["https://www.sandbox.paypal.com", "https://sandbox.paypal.com"].includes(url.origin)) {
    throw new CheckoutInputError("needs-review");
  }
  return url.href;
}

async function resumeOrder(config: PayPalSandboxConfig, attempt: Attempt) {
  const order = await paypalRequest<Order>(config, orderPath(attempt.paypal_order_id), { sellerId: attempt.paypal_merchant_id });
  validateOrder(config, attempt, order);
  return approvalLink(attempt, order);
}

async function releaseExpiredAttempt(client: Database, listingId: string) {
  const { data, error } = await client.rpc("release_expired_paypal_checkout", { p_listing_id: listingId });
  if (error) throw new Error("Could not check PayPal checkout expiry.");
  return data === true;
}

function isExpired(attempt: Attempt) {
  return !attempt.paypal_capture_started_at && Date.now() - Date.parse(attempt.created_at) >= RESERVATION_MS;
}

async function reserveAttempt(client: Database, listingId: string, digest: string) {
  const { data, error } = await client.rpc("reserve_paypal_checkout", {
    p_listing_id: listingId, p_buyer_token_digest: digest,
  }).single<Attempt>();
  if (error?.message === "checkout_in_progress") throw new CheckoutInputError("in-progress");
  if (error?.message === "listing_not_purchasable" || error?.message === "invalid_checkout_amount") {
    throw new CheckoutInputError("unavailable");
  }
  if (error || !data) throw new Error("Could not reserve the PayPal listing.");
  return data;
}

export async function startPayPalCheckout(listingId: string, buyerToken: string, expectedOrderId?: string): Promise<string> {
  const config = checkoutConfig();
  if (!CHECKOUT_ID_PATTERN.test(listingId)) throw new CheckoutInputError("unavailable");
  const digest = buyerDigest(buyerToken);
  if (!digest) throw new CheckoutInputError("owner-only");
  const origin = checkoutOrigin();
  const client = supabase();
  const listing = await getListing(client, listingId);
  if (!listing || listing.payment_status === "sold") throw new CheckoutInputError("unavailable");

  const pending = listing.payment_status === "reserved" ? await findAttempt(client, "listing_id", listingId) : null;
  if (listing.payment_status === "reserved" && pending?.buyer_token_digest !== digest) {
    throw new CheckoutInputError("in-progress");
  }
  if (expectedOrderId && pending?.id !== expectedOrderId) throw new CheckoutInputError("checkout-changed");
  const seller = pending ? null : await getEligibleSeller(client, listing);
  const sellerId = pending?.paypal_merchant_id ?? seller?.paypal_merchant_id;
  if (!sellerId || !PROVIDER_ID.test(sellerId)) throw new CheckoutInputError("unavailable");
  if (seller && (!seller.paypal_tracking_id || !await isPayPalSellerReady(config, sellerId, seller.paypal_tracking_id))) {
    throw new CheckoutInputError("unavailable");
  }
  const attempt = pending ?? await reserveAttempt(client, listingId, digest);
  if (attempt.paypal_merchant_id !== sellerId) throw new CheckoutInputError("checkout-changed");
  if (isExpired(attempt)) {
    await releaseExpiredAttempt(client, listingId);
    throw new CheckoutInputError("checkout-changed");
  }

  if (attempt.paypal_order_id) return resumeOrder(config, attempt);

  const money = (cents: number) => ({ value: (cents / 100).toFixed(2), currency_code: "USD" });
  const created = await paypalRequest<Order>(config, "/v2/checkout/orders", {
    method: "POST",
    sellerId,
    requestId: `${attempt.id}-o`,
    body: {
      intent: "CAPTURE",
      purchase_units: [{
        reference_id: attempt.id,
        description: Array.from(listing.title).slice(0, 127).join(""),
        amount: money(attempt.amount_cents),
        payee: { merchant_id: sellerId },
        payment_instruction: { disbursement_mode: "INSTANT", platform_fees: [{
          amount: money(attempt.application_fee_cents), payee: { merchant_id: config.partnerMerchantId },
        }] },
      }],
      payment_source: { paypal: { experience_context: {
        return_url: new URL(receiptPath(attempt), origin).href,
        cancel_url: new URL(`/item/${listingId}?checkout=back`, origin).href,
        shipping_preference: "NO_SHIPPING",
        user_action: "CONTINUE",
      } } },
    },
  });
  if (typeof created.id !== "string" || !PROVIDER_ID.test(created.id)) throw new CheckoutInputError("needs-review");
  const { data: attached, error } = await client.rpc("attach_paypal_order", {
    p_order_id: attempt.id, p_paypal_order_id: created.id,
  }).single<Attempt>();
  if (error?.message === "checkout_expired" || error?.message === "checkout_changed") {
    throw new CheckoutInputError("checkout-changed");
  }
  if (error || !attached) throw new Error("Could not attach PayPal checkout.");
  if (attached.status === "paid") return receiptPath(attached);
  if (attached.status !== "pending" || attached.paypal_order_id !== created.id) throw new CheckoutInputError("checkout-changed");
  return resumeOrder(config, attached);
}

export async function cancelPayPalCheckout(listingId: string, buyerToken: string, orderId: string) {
  checkoutConfig();
  const digest = buyerDigest(buyerToken);
  if (!digest || !CHECKOUT_ID_PATTERN.test(listingId) || !CHECKOUT_ID_PATTERN.test(orderId)) {
    throw new CheckoutInputError("owner-only");
  }
  const client = supabase();
  const attempt = orderForBuyer(await findAttempt(client, "listing_id", listingId), digest, orderId);
  if (attempt.paypal_capture_started_at) throw new CheckoutInputError("confirmation-pending");
  const { data, error } = await client.rpc("release_paypal_checkout", {
    p_order_id: orderId, p_buyer_token_digest: digest,
  });
  if (error) throw new Error("Could not release PayPal checkout.");
  if (data !== true) throw new CheckoutInputError("confirmation-pending");
}

export async function checkPayPalCheckoutAvailability(listingId: string) {
  const config = checkoutConfig();
  if (!CHECKOUT_ID_PATTERN.test(listingId)) throw new CheckoutInputError("unavailable");
  const client = supabase();
  const attempt = await findAttempt(client, "listing_id", listingId);
  if (attempt?.paypal_capture_started_at) {
    await reconcilePayPalOrder(config, client, attempt);
  } else {
    await releaseExpiredAttempt(client, listingId);
  }
}

export async function updatePayPalCheckout(
  listingId: string, buyerToken: string, orderId: string, operation: "capture" | "refresh",
) {
  const config = checkoutConfig();
  const digest = buyerDigest(buyerToken);
  if (!digest || !CHECKOUT_ID_PATTERN.test(listingId) || !CHECKOUT_ID_PATTERN.test(orderId)) {
    throw new CheckoutInputError("owner-only");
  }
  const client = supabase();
  const saved = await findAttempt(client, "id", orderId);
  const attempt = orderForBuyer(saved?.listing_id === listingId ? saved : null, digest);
  if (attempt.status === "paid") return;
  if (attempt.status !== "pending") throw new CheckoutInputError("checkout-changed");
  if (operation === "refresh") {
    if (attempt.paypal_capture_started_at) await reconcilePayPalOrder(config, client, attempt);
    return;
  }
  const path = orderPath(attempt.paypal_order_id);
  const sellerId = attempt.paypal_merchant_id;
  const order = await paypalRequest<Order>(config, path, { sellerId });
  if (order.status === "COMPLETED") {
    await verifyPayPalOutcome(config, client, attempt, order);
    return;
  }
  validateOrder(config, attempt, order);
  if (order.status !== "APPROVED") throw new CheckoutInputError("try-again");

  const { data: claim, error } = await client.rpc("claim_paypal_capture", {
    p_order_id: attempt.id, p_buyer_token_digest: digest, p_paypal_order_id: attempt.paypal_order_id,
  }).single<Attempt>();
  if (error?.message === "checkout_expired" || error?.message === "checkout_changed") {
    throw new CheckoutInputError("checkout-changed");
  }
  if (error || !claim) throw new Error("Could not claim PayPal capture.");
  if (claim.status === "paid") return;
  if (claim.status !== "pending" || !claim.paypal_capture_started_at ||
      Date.now() - Date.parse(claim.paypal_capture_started_at) >= CAPTURE_RETRY_WINDOW_MS) {
    throw new CheckoutInputError("needs-review");
  }
  await paypalRequest(config, `${path}/capture`, { method: "POST", sellerId, requestId: `${attempt.id}-c`, body: {} });
  await reconcilePayPalOrder(config, client, claim);
}

export async function settlePayPalCapture(event: unknown) {
  const verified = event as { event_type?: string; resource_type?: string; resource?: Capture } | null;
  if (verified?.resource_type !== "capture" ||
      (verified.event_type !== "PAYMENT.CAPTURE.COMPLETED" && verified.event_type !== "PAYMENT.CAPTURE.DECLINED")) return "ignored";
  const declined = verified.event_type === "PAYMENT.CAPTURE.DECLINED";
  const snapshot = verified.resource;
  const orderId = snapshot?.supplementary_data?.related_ids?.order_id;
  const captureId = snapshot?.id;
  if (typeof orderId !== "string" || !PROVIDER_ID.test(orderId) ||
      typeof captureId !== "string" || !PROVIDER_ID.test(captureId) ||
      snapshot?.status !== (declined ? "DECLINED" : "COMPLETED")) return "ignored";

  const client = supabase();
  const attempt = await findAttempt(client, "paypal_order_id", orderId);
  if (!attempt) return "ignored";
  if (declined && attempt.status === "released") return "ignored";
  if (attempt.status === "paid" && attempt.paypal_capture_id === captureId) return "settled";
  if (attempt.status !== "pending" || !attempt.paypal_capture_started_at) throw new CheckoutInputError("needs-review");
  const config = getPayPalSandboxConfig();
  if (!config) throw new Error("PayPal sandbox configuration is missing.");
  return reconcilePayPalOrder(config, client, attempt, { captureId, declined });
}

type CaptureEvent = { captureId: string; declined: boolean };

async function reconcilePayPalOrder(config: PayPalSandboxConfig, client: Database, attempt: Attempt, event?: CaptureEvent) {
  const order = await paypalRequest<Order>(config, orderPath(attempt.paypal_order_id), { sellerId: attempt.paypal_merchant_id });
  return verifyPayPalOutcome(config, client, attempt, order, event);
}

async function verifyPayPalOutcome(config: PayPalSandboxConfig, client: Database, attempt: Attempt, order: Order, event?: CaptureEvent) {
  const unit = validateOrder(config, attempt, order);
  if (!attempt.paypal_capture_started_at) throw new CheckoutInputError("needs-review");
  if (order.status !== "COMPLETED") throw new CheckoutInputError("confirmation-pending");
  const captures = unit.payments?.captures;
  const summary = Array.isArray(captures) && captures.length === 1 ? captures[0] : null;
  const captureId = summary?.id;
  if (typeof captureId !== "string" || !PROVIDER_ID.test(captureId) || (event && event.captureId !== captureId)) {
    throw new CheckoutInputError("needs-review");
  }
  const sellerId = attempt.paypal_merchant_id;
  const orderId = order.id;
  const capture = await paypalRequest<Capture>(config, `/v2/payments/captures/${captureId}`, { sellerId });
  if (capture.id !== captureId || capture.final_capture !== true || summary?.final_capture === false ||
      !agreesWhenReported(summary?.supplementary_data?.related_ids?.order_id, orderId) ||
      !agreesWhenReported(summary?.payee?.merchant_id, sellerId) ||
      (summary?.amount !== undefined && readMoney(summary.amount) !== attempt.amount_cents) ||
      !agreesWhenReported(capture.supplementary_data?.related_ids?.order_id, orderId) ||
      !agreesWhenReported(capture.payee?.merchant_id, sellerId) ||
      readMoney(capture.amount) !== attempt.amount_cents) {
    throw new CheckoutInputError("needs-review");
  }
  if (capture.status === "DECLINED" && summary?.status === "DECLINED" && summary.final_capture === true &&
      readMoney(summary.amount) === attempt.amount_cents && event?.declined !== false) {
    const { data, error } = await client.rpc("release_declined_paypal_checkout", {
      p_order_id: attempt.id, p_paypal_order_id: orderId, p_paypal_merchant_id: sellerId,
      p_amount_cents: attempt.amount_cents, p_capture_id: captureId,
    });
    if (error || data !== true) throw new CheckoutInputError("needs-review");
    return "released";
  }
  if (capture.status === "PENDING") throw new CheckoutInputError("confirmation-pending");
  const breakdown = capture.seller_receivable_breakdown;
  const fees = breakdown?.platform_fees;
  const amount = attempt.amount_cents;
  const fee = Array.isArray(fees) && fees.length === 1 ? readMoney(fees[0]?.amount) : null;
  // PayPal can omit corroborating fields. The seller-scoped order must still contain this exact capture ID.
  if (capture.status !== "COMPLETED" || event?.declined || !agreesWhenReported(summary?.status, "COMPLETED") ||
      readMoney(breakdown?.gross_amount) !== amount ||
      fee === null || fee !== attempt.application_fee_cents ||
      !agreesWhenReported(fees?.[0]?.payee?.merchant_id, config.partnerMerchantId)) {
    throw new CheckoutInputError("needs-review");
  }
  const { error } = await client.rpc("settle_paypal_checkout", {
    p_order_id: attempt.id,
    p_paypal_order_id: orderId,
    p_paypal_capture_id: captureId,
    p_paypal_merchant_id: sellerId,
    p_amount_cents: amount,
    p_application_fee_cents: fee,
    p_currency: attempt.currency,
  });
  if (error) throw new Error("Could not settle verified PayPal capture.");
  return "settled";
}
