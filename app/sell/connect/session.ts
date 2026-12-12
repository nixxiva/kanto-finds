import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getVerifiedSellerEmail } from "@/lib/server-seller-onboarding";
import { stripePaymentAvailability } from "@/lib/server-stripe";
import { paypalPaymentAvailability } from "@/lib/server-paypal";

export const CONNECT_PAGE = "/sell/connect";
export const SELLER_SESSION = "kanto_seller_session";

export function sellerOnboardingProvider() {
  if (paypalPaymentAvailability().sellerOnboarding) return "paypal";
  if (stripePaymentAvailability().sellerOnboarding) return "stripe";
  return null;
}

export function requireSellerOnboardingEnabled() {
  const provider = sellerOnboardingProvider();
  if (!provider) redirect("/");
  return provider;
}

export async function getSellerEmailForPage() {
  requireSellerOnboardingEnabled();
  return getVerifiedSellerEmail((await cookies()).get(SELLER_SESSION)?.value);
}
