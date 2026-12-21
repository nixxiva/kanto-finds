import "server-only";

import { randomUUID } from "node:crypto";
import { supabase } from "@/lib/server-market";
import { getMarketplaceOrigin } from "@/lib/server-notifications";
import { getPayPalSandboxConfig, paypalPaymentAvailability, paypalRequest, type PayPalSandboxConfig } from "@/lib/server-paypal";

type PayPalSeller = {
  id: string;
  paypal_tracking_id: string | null;
  paypal_merchant_id: string | null;
  paypal_payments_ready: boolean;
};

const sellerColumns = "id,paypal_tracking_id,paypal_merchant_id,paypal_payments_ready";
const merchantIdPattern = /^[2-9A-HJ-NP-Z]{13}$/;

export async function getPayPalSeller(client: ReturnType<typeof supabase>, email: string) {
  const { data, error } = await client.from("sellers").select(sellerColumns)
    .eq("normalized_email", email).maybeSingle<PayPalSeller>();
  if (error) throw new Error("Could not load the seller's PayPal account.");
  return data;
}

async function getSellerWithTracking(client: ReturnType<typeof supabase>, email: string) {
  let seller = await getPayPalSeller(client, email);
  if (!seller) {
    const { error } = await client.from("sellers").upsert(
      { normalized_email: email }, { onConflict: "normalized_email", ignoreDuplicates: true },
    );
    if (error) throw new Error("Could not create the seller.");
    seller = await getPayPalSeller(client, email);
  }
  if (!seller || seller.paypal_tracking_id) return seller;
  const { error } = await client.from("sellers").update({ paypal_tracking_id: randomUUID() })
    .eq("id", seller.id).is("paypal_tracking_id", null);
  if (error) throw new Error("Could not start seller onboarding.");
  return getPayPalSeller(client, email);
}

export async function createPayPalSellerLink(email: string) {
  const config = getPayPalSandboxConfig();
  const home = getMarketplaceOrigin();
  const localHttp = process.env.NODE_ENV === "development" && home?.protocol === "http:" &&
    ["localhost", "127.0.0.1", "[::1]"].includes(home.hostname);
  if (!paypalPaymentAvailability().sellerOnboarding || !config || !home || home.username || home.password ||
      (home.protocol !== "https:" && !localHttp)) throw new Error("PayPal sandbox onboarding is unavailable.");

  const seller = await getSellerWithTracking(supabase(), email);
  if (!seller?.paypal_tracking_id || seller.paypal_payments_ready) throw new Error("Seller referral is unavailable.");
  const referral = await paypalRequest<{ links?: { rel: string; href: string }[] }>(config, "/v2/customer/partner-referrals", {
    method: "POST",
    body: {
      tracking_id: seller.paypal_tracking_id,
      operations: [{
        operation: "API_INTEGRATION",
        api_integration_preference: { rest_api_integration: {
          integration_method: "PAYPAL",
          integration_type: "THIRD_PARTY",
          third_party_details: { features: ["PAYMENT", "PARTNER_FEE"] },
        } },
      }],
      products: ["EXPRESS_CHECKOUT"],
      partner_config_override: {
        return_url: new URL("/sell/connect?paypal=return", home).href,
        show_add_credit_card: false,
      },
      legal_consents: [{ type: "SHARE_DATA_CONSENT", granted: false }],
    },
  });
  const action = referral.links?.find(link => link.rel === "action_url");
  const url = action?.href ? new URL(action.href) : null;
  if (!url || url.username || url.password ||
      !["https://www.sandbox.paypal.com", "https://sandbox.paypal.com"].includes(url.origin)) {
    throw new Error("PayPal did not return a sandbox onboarding URL.");
  }
  return url.href;
}

type SellerStatus = {
  merchant_id?: string;
  tracking_id?: string;
  payments_receivable?: boolean;
  primary_email_confirmed?: boolean;
  oauth_integrations?: {
    integration_type: string;
    oauth_third_party?: { partner_client_id?: string; scopes?: string[] }[];
  }[];
};

export async function isPayPalSellerReady(config: PayPalSandboxConfig, merchantId: string, trackingId: string) {
  if (!merchantIdPattern.test(merchantId)) throw new Error("Invalid PayPal merchant ID.");
  const status = await paypalRequest<SellerStatus>(
    config, `/v1/customer/partners/${config.partnerMerchantId}/merchant-integrations/${merchantId}`,
  );
  if (status.merchant_id !== merchantId || status.tracking_id !== trackingId) {
    throw new Error("PayPal seller does not match this referral.");
  }
  const scopes = status.oauth_integrations?.filter(item => item.integration_type === "OAUTH_THIRD_PARTY")
    .flatMap(item => item.oauth_third_party ?? [])
    .filter(item => item.partner_client_id === config.clientId).flatMap(item => item.scopes ?? []);
  return status.payments_receivable === true && status.primary_email_confirmed === true &&
    Boolean(scopes?.includes("https://uri.paypal.com/services/payments/payment/authcapture") &&
      scopes.includes("https://uri.paypal.com/services/payments/partnerfee"));
}

export async function refreshPayPalSeller(email: string, callback?: { trackingId: string; merchantId: string }) {
  const config = getPayPalSandboxConfig();
  if (!paypalPaymentAvailability().sellerOnboarding || !config) throw new Error("PayPal sandbox onboarding is unavailable.");
  const client = supabase();
  const seller = await getPayPalSeller(client, email);
  const merchant = callback?.merchantId ?? seller?.paypal_merchant_id;
  if (!seller?.paypal_tracking_id || !merchant || !merchantIdPattern.test(merchant) ||
      (callback && callback.trackingId !== seller.paypal_tracking_id) ||
      (seller.paypal_merchant_id && seller.paypal_merchant_id !== merchant)) {
    throw new Error("PayPal seller does not match this verified session.");
  }
  const ready = await isPayPalSellerReady(config, merchant, seller.paypal_tracking_id);
  const query = client.from("sellers").update({ paypal_merchant_id: merchant, paypal_payments_ready: ready })
    .eq("id", seller.id).eq("paypal_tracking_id", seller.paypal_tracking_id);
  const { error, data } = await (seller.paypal_merchant_id
    ? query.eq("paypal_merchant_id", merchant)
    : query.is("paypal_merchant_id", null)).select("id").maybeSingle<{ id: string }>();
  if (error) throw new Error("Could not save the verified PayPal seller.");
  if (!data) {
    const saved = await getPayPalSeller(client, email);
    if (saved?.paypal_merchant_id !== merchant || saved.paypal_payments_ready !== ready) {
      throw new Error("Could not save the verified PayPal seller.");
    }
  }
}
