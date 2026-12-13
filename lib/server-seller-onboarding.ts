import "server-only";

import { createHash, randomBytes } from "node:crypto";
import type Stripe from "stripe";
import type { ListingCurrency, ListingPaymentStatus } from "@/lib/market";
import { emailAddress, supabase } from "@/lib/server-market";
import { getBrevoSender, getMarketplaceOrigin, sendBrevoEmail } from "@/lib/server-notifications";
import { getPayPalSeller } from "@/lib/server-paypal-seller";
import { getStripe, stripeSellerPaymentsReady } from "@/lib/server-stripe";

export const SELLER_SESSION_MAX_AGE_SECONDS = 2 * 60 * 60;

const TOKEN = /^[0-9a-f]{64}$/;
const LISTING_ID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const SELLER_COLUMNS = "id,stripe_account_id,payments_ready,created_at";
const ACCOUNT_RETRY_WINDOW_MS = 29 * 24 * 60 * 60 * 1000;
const STRIPE_REQUEST_OPTIONS = { timeout: 10000, maxNetworkRetries: 1 };

type Seller = {
  id: string;
  stripe_account_id: string | null;
  payments_ready: boolean;
  created_at: string;
};

type ClaimListing = {
  id: string;
  title: string;
  payment_status: ListingPaymentStatus;
  payment_seller_id: string | null;
  currency?: ListingCurrency;
};

type SellerReadiness = "unconnected" | "incomplete" | "ready";
type SellerPaymentProvider = "stripe" | "paypal";
type DirectSaleResult = "sold" | "already_sold" | "reserved" | "unavailable";

export class SellerOnboardingInputError extends Error {}

function tokenDigest(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function onboardingOrigin() {
  const url = getMarketplaceOrigin();
  const localHttp = url?.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!url || url.username || url.password || (url.protocol !== "https:" && !localHttp)) {
    throw new Error("Seller onboarding requires a valid marketplace origin.");
  }
  return url.origin;
}

export async function requestSellerVerification(email: string): Promise<void> {
  const normalizedEmail = emailAddress(email).toLowerCase();
  const origin = onboardingOrigin();
  const sender = getBrevoSender();
  if (!sender) throw new Error("Seller verification email configuration is missing.");

  const token = randomBytes(32).toString("hex");
  const { data: issued, error } = await supabase().rpc("issue_seller_email_claim", {
    p_normalized_email: normalizedEmail,
    p_token_digest: tokenDigest(token),
  });
  if (error) throw new Error("Could not issue a seller verification link.");
  if (issued !== true) return;

  const link = new URL("/sell/connect/verify", origin);
  link.searchParams.set("token", token);
  try {
    const response = await sendBrevoEmail(sender, {
      email: normalizedEmail,
      subject: "Verify your seller email on Kanto Finds",
      text: `Open this link to confirm that you own the seller email address:\n\n${link.href}\n\nThe link expires in 15 minutes. If you did not request it, you can ignore this email.`,
    });
    if (!response.ok) console.warn(`Brevo rejected the seller verification email (HTTP ${response.status}).`);
  } catch {
    console.warn("The seller verification email request could not be completed.");
  }
}

export async function verifySellerToken(token: string): Promise<string | null> {
  if (!TOKEN.test(token)) return null;

  const sessionToken = randomBytes(32).toString("hex");
  const { data, error } = await supabase().rpc("consume_seller_email_claim", {
    p_token_digest: tokenDigest(token),
    p_session_digest: tokenDigest(sessionToken),
  });
  if (error) throw new Error("Could not verify this seller email.");
  return typeof data === "string" && data ? sessionToken : null;
}

export async function revokeSellerSession(sessionToken?: string) {
  if (!sessionToken || !TOKEN.test(sessionToken)) return;
  const { error } = await supabase().rpc("revoke_seller_session", {
    p_session_digest: tokenDigest(sessionToken),
  });
  if (error) throw new Error("Could not end the seller session.");
}

export async function getVerifiedSellerSession(sessionToken?: string) {
  if (!sessionToken || !TOKEN.test(sessionToken)) return null;

  const { data, error } = await supabase()
    .from("seller_email_claims")
    .select("normalized_email,session_expires_at")
    .eq("session_digest", tokenDigest(sessionToken))
    .gt("session_expires_at", new Date().toISOString())
    .maybeSingle<{ normalized_email: string; session_expires_at: string }>();
  if (error) throw new Error("Could not check this seller session.");
  return data;
}

export async function markDirectListingSold(listingId: string, sessionToken: string, confirmation: "given" | "paid"): Promise<DirectSaleResult> {
  if (!LISTING_ID.test(listingId) || !sessionToken || !TOKEN.test(sessionToken)) return "unavailable";

  const client = supabase();
  const { data: listing, error: lookupError } = await client.from("listings").select("price")
    .eq("id", listingId).maybeSingle<{ price: number }>();
  if (lookupError) throw new Error("Could not verify the listing price.");
  if (!listing || (listing.price === 0 ? "given" : "paid") !== confirmation) return "unavailable";

  const { data, error } = await client.rpc("mark_direct_listing_sold", {
    p_listing_id: listingId,
    p_session_digest: tokenDigest(sessionToken),
  });
  if (error || (data !== "sold" && data !== "already_sold" && data !== "reserved" && data !== "unavailable")) {
    throw new Error("Could not mark this listing as sold.");
  }
  return data;
}

async function getSeller(client: ReturnType<typeof supabase>, email: string) {
  const { data, error } = await client
    .from("sellers")
    .select(SELLER_COLUMNS)
    .eq("normalized_email", email)
    .maybeSingle<Seller>();
  if (error) throw new Error("Could not load the seller's Stripe account.");
  return data;
}

async function getSellerPaymentAccount(client: ReturnType<typeof supabase>, email: string, provider: SellerPaymentProvider) {
  if (provider === "paypal") {
    const seller = await getPayPalSeller(client, email);
    return seller && { id: seller.id, connected: Boolean(seller.paypal_merchant_id), ready: seller.paypal_payments_ready };
  }
  const seller = await getSeller(client, email);
  return seller && { id: seller.id, connected: Boolean(seller.stripe_account_id), ready: seller.payments_ready };
}

export async function getSellerOnboardingView(email: string, provider: SellerPaymentProvider | null = "stripe"): Promise<{
  readiness: SellerReadiness;
  listings: { id: string; title: string; payment_status: ListingPaymentStatus; payment_enabled: boolean; currency: ListingCurrency }[];
}> {
  const client = supabase();
  const [seller, result] = await Promise.all([
    provider ? getSellerPaymentAccount(client, email, provider) : null,
    client.rpc("list_seller_payment_listings", { p_normalized_email: email }).returns<ClaimListing[]>(),
  ]);
  if (result.error || !Array.isArray(result.data)) throw new Error("Could not load listings for this verified email.");

  return {
    readiness: !seller?.connected ? "unconnected" : seller.ready ? "ready" : "incomplete",
    listings: result.data.map(({ id, title, payment_status, payment_seller_id, currency = "USD" }) => ({
      id,
      title,
      payment_status,
      currency,
      payment_enabled: Boolean(seller?.ready && seller.id === payment_seller_id),
    })),
  };
}

export async function createSellerAccountLink(email: string): Promise<string> {
  const origin = onboardingOrigin();
  const stripe = getStripe();
  const client = supabase();
  let seller = await getSeller(client, email);
  if (!seller) {
    const { error } = await client.from("sellers").insert({ normalized_email: email });
    if (error && error.code !== "23505") throw new Error("Could not save this seller account.");
    seller = await getSeller(client, email);
    if (!seller) throw new Error("Could not find the saved seller account.");
  }

  let accountId = seller.stripe_account_id;
  if (!accountId) {
    // Accounts v2 replays idempotent requests within 30 days.
    if (Date.now() - new Date(seller.created_at).getTime() >= ACCOUNT_RETRY_WINDOW_MS) {
      throw new SellerOnboardingInputError("An earlier Stripe connection needs review before you can retry.");
    }
    const platform = await stripe.accounts.retrieveCurrent({}, STRIPE_REQUEST_OPTIONS);
    if (!platform.country) throw new Error("Could not determine the Stripe sandbox platform country.");

    const account = await stripe.v2.core.accounts.create({
      contact_email: email,
      dashboard: "full",
      identity: { country: platform.country.toLowerCase() },
      defaults: {
        responsibilities: { fees_collector: "stripe", losses_collector: "stripe" },
      },
      configuration: {
        merchant: { capabilities: { card_payments: { requested: true } } },
      },
      metadata: { kanto_finds_seller_id: seller.id },
    }, { ...STRIPE_REQUEST_OPTIONS, idempotencyKey: `kanto-finds-seller-v2-${seller.id}` });
    if (account.livemode) throw new Error("Stripe returned a live connected account.");

    const { data: linked, error } = await client
      .from("sellers")
      .update({ stripe_account_id: account.id })
      .eq("id", seller.id)
      .is("stripe_account_id", null)
      .select("stripe_account_id")
      .maybeSingle<{ stripe_account_id: string }>();
    if (error) throw new Error("Could not save the Stripe account connection.");
    const linkedAccountId = linked?.stripe_account_id ?? (await getSeller(client, email))?.stripe_account_id;
    if (linkedAccountId !== account.id) throw new Error("Could not confirm the saved Stripe account connection.");
    accountId = linkedAccountId;
  }

  const link = await stripe.v2.core.accountLinks.create({
    account: accountId,
    use_case: {
      type: "account_onboarding",
      account_onboarding: {
        return_url: new URL("/sell/connect?stripe=return", origin).href,
        refresh_url: new URL("/sell/connect?stripe=refresh", origin).href,
      },
    },
  }, STRIPE_REQUEST_OPTIONS);
  if (link.livemode) throw new Error("Stripe returned a live onboarding link.");
  return link.url;
}

export async function refreshSellerStripeReadiness(email: string): Promise<void> {
  const client = supabase();
  const seller = await getSeller(client, email);
  if (!seller?.stripe_account_id) return;

  await syncSellerStripeReadiness(client, getStripe(), seller.stripe_account_id);
}

export async function refreshSellerStripeReadinessForAccount(stripe: Stripe, accountId: string) {
  const client = supabase();
  const { data, error } = await client.from("sellers")
    .select("id")
    .eq("stripe_account_id", accountId)
    .maybeSingle<{ id: string }>();
  if (error) throw new Error("Could not find this Stripe account.");
  if (data) await syncSellerStripeReadiness(client, stripe, accountId);
}

async function syncSellerStripeReadiness(client: ReturnType<typeof supabase>, stripe: Stripe, accountId: string) {
  const ready = await stripeSellerPaymentsReady(stripe, accountId, STRIPE_REQUEST_OPTIONS);
  const { error } = await client.from("sellers")
    .update({ payments_ready: ready })
    .eq("stripe_account_id", accountId)
    .neq("payments_ready", ready);
  if (error) throw new Error("Could not save this account's Stripe status.");
}

export async function enableVerifiedSellerListings(email: string, ids: string[], provider: SellerPaymentProvider = "stripe"): Promise<number> {
  if (ids.length < 1 || ids.length > 20 || ids.some((id) => !LISTING_ID.test(id))) {
    throw new SellerOnboardingInputError("Select 1 to 20 listings.");
  }

  const client = supabase();
  const seller = await getSellerPaymentAccount(client, email, provider);
  if (!seller?.ready) throw new SellerOnboardingInputError("Complete onboarding before enabling payments.");

  const results = await Promise.all([...new Set(ids)].map((id) => client.rpc("enable_listing_payments", {
    p_listing_id: id,
    p_seller_id: seller.id,
  })));
  if (results.some(({ error }) => error)) throw new Error("Could not enable payments for every selected listing.");
  return results.filter(({ data }) => data === true).length;
}
