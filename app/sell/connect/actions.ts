"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import Stripe from "stripe";
import {
  createSellerAccountLink,
  enableVerifiedSellerListings,
  markDirectListingSold,
  refreshSellerStripeReadiness,
  requestSellerVerification,
  revokeSellerSession,
  SELLER_SESSION_MAX_AGE_SECONDS,
  SellerOnboardingInputError,
  verifySellerToken,
} from "@/lib/server-seller-onboarding";
import { CONNECT_PAGE, getSellerSession, getSellerSessionToken, requireSellerOnboardingEnabled, SELLER_SESSION } from "./session";
import { createPayPalSellerLink, refreshPayPalSeller } from "@/lib/server-paypal-seller";
import { PayPalSandboxError } from "@/lib/server-paypal";
import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { removeWalletSettings, saveWalletSettings, WalletInputError } from "@/lib/server-wallet-payments";
import { WALLET_METHODS } from "@/lib/wallet-payments";

export async function endSession(form: FormData) {
  const cookieStore = await cookies();
  try {
    await revokeSellerSession(cookieStore.get(SELLER_SESSION)?.value);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=end-error`);
  }
  cookieStore.delete({ name: SELLER_SESSION, path: CONNECT_PAGE });
  const notice = form.get("intent") === "switch" ? "switch-email" : "session-ended";
  redirect(`${CONNECT_PAGE}?notice=${notice}`);
}

export async function requestVerification(form: FormData) {
  const email = form.get("email");
  if (typeof email !== "string") redirect(`${CONNECT_PAGE}?notice=email-error`);

  try {
    await requestSellerVerification(email);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=email-error`);
  }

  redirect(`${CONNECT_PAGE}?notice=check-email`);
}

export async function confirmVerification(form: FormData) {
  if (await getSellerSession()) redirect(`${CONNECT_PAGE}?notice=already-verified`);
  const token = form.get("token");
  if (typeof token !== "string") redirect(`${CONNECT_PAGE}?notice=invalid-link`);

  let session: string | null;
  try {
    session = await verifySellerToken(token);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=verification-error`);
  }
  if (!session) redirect(`${CONNECT_PAGE}?notice=invalid-link`);

  (await cookies()).set(SELLER_SESSION, session, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SELLER_SESSION_MAX_AGE_SECONDS,
    path: CONNECT_PAGE,
  });
  redirect(CONNECT_PAGE);
}

export async function markListingSold(form: FormData) {
  const listingId = form.get("listing");
  if (typeof listingId !== "string") redirect(`${CONNECT_PAGE}?notice=sale-unavailable`);
  const confirmation = form.get("confirmation");
  if (confirmation !== "given" && confirmation !== "paid") redirect(`${CONNECT_PAGE}?notice=confirm-handoff`);

  const sessionToken = await getSellerSessionToken();
  if (!sessionToken) redirect(`${CONNECT_PAGE}?notice=verify-first`);

  let result: Awaited<ReturnType<typeof markDirectListingSold>>;
  try {
    result = await markDirectListingSold(listingId, sessionToken, confirmation);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=sale-error`);
  }

  if (result === "reserved") redirect(`${CONNECT_PAGE}?notice=sale-reserved`);
  if (result === "unavailable") redirect(`${CONNECT_PAGE}?notice=sale-unavailable`);
  if (result === "sold") {
    revalidatePath("/");
    revalidatePath(`/item/${listingId}`);
  }
  redirect(`${CONNECT_PAGE}?notice=${confirmation === "given" ? "listing-given" : "listing-sold"}`);
}

export async function updateWalletPayment(form: FormData) {
  const listingId = form.get("listing");
  const method = WALLET_METHODS.find((option) => option === form.get("method"));
  const operation = form.get("operation");
  if (typeof listingId !== "string" || !CHECKOUT_ID_PATTERN.test(listingId) || !method ||
    (operation !== "save" && operation !== "remove")) {
    redirect(`${CONNECT_PAGE}?notice=wallet-unavailable`);
  }

  const sessionToken = await getSellerSessionToken();
  if (!sessionToken) redirect(`${CONNECT_PAGE}?notice=verify-first`);

  let updated: boolean;
  try {
    updated = operation === "save"
      ? await saveWalletSettings(listingId, method, form.get("account-number"), form.get("qr"), sessionToken)
      : await removeWalletSettings(listingId, method, sessionToken);
  } catch (error) {
    const notice = error instanceof WalletInputError ? "wallet-invalid" : "wallet-error";
    redirect(`${CONNECT_PAGE}?notice=${notice}`);
  }

  if (!updated) redirect(`${CONNECT_PAGE}?notice=wallet-unavailable`);
  revalidatePath(`/item/${listingId}`);
  redirect(`${CONNECT_PAGE}?notice=${operation === "save" ? "wallet-saved" : "wallet-removed"}`);
}

async function requireVerifiedSeller() {
  const email = (await getSellerSession())?.normalized_email;
  if (!email) redirect(`${CONNECT_PAGE}?notice=verify-first`);
  return email;
}

export async function startOnboarding() {
  const provider = requireSellerOnboardingEnabled();
  const email = await requireVerifiedSeller();
  let url: string;
  try {
    url = provider === "paypal" ? await createPayPalSellerLink(email) : await createSellerAccountLink(email);
  } catch (error) {
    if (error instanceof SellerOnboardingInputError) redirect(`${CONNECT_PAGE}?notice=onboarding-review`);
    if (error instanceof Stripe.errors.StripeError) {
      const detail = process.env.NODE_ENV === "development"
        ? error.message
          .replace(/https?:\/\/[^\s"'<>]+/gi, "[link]")
          .replace(/\b(?:(?:sk|rk|pk)_(?:test|live)_|whsec_|acct_|cs_|pi_)[a-z0-9_]+/gi, "[Stripe value]")
          .replace(/[^\s<>"'@]+@[^\s<>"'@]+/g, "[email]")
          .slice(0, 500)
        : undefined;
      console.warn("Stripe onboarding request failed.", {
        type: error.type,
        code: error.code,
        status: error.statusCode,
        param: error.param,
        detail,
      });
    }
    if (error instanceof PayPalSandboxError) {
      console.warn("PayPal sandbox onboarding request failed.", { status: error.status });
    }
    redirect(`${CONNECT_PAGE}?notice=onboarding-error`);
  }
  redirect(url);
}

export async function checkPaymentStatus() {
  const provider = requireSellerOnboardingEnabled();
  const email = await requireVerifiedSeller();
  try {
    if (provider === "paypal") await refreshPayPalSeller(email);
    else await refreshSellerStripeReadiness(email);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=status-error`);
  }
  redirect(CONNECT_PAGE);
}

export async function enableListings(form: FormData) {
  const provider = requireSellerOnboardingEnabled();
  const email = await requireVerifiedSeller();
  const ids = form.getAll("listing").filter((id): id is string => typeof id === "string");
  if (!ids.length) redirect(`${CONNECT_PAGE}?notice=select-listings`);

  let enabled: number;
  try {
    enabled = await enableVerifiedSellerListings(email, ids, provider);
  } catch {
    redirect(`${CONNECT_PAGE}?notice=listings-error`);
  }
  redirect(`${CONNECT_PAGE}?notice=${enabled > 0 ? "listings-enabled" : "listings-error"}`);
}
