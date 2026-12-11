import "server-only";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getVerifiedSellerEmail } from "@/lib/server-seller-onboarding";
import { stripePaymentAvailability } from "@/lib/server-stripe";

export const CONNECT_PAGE = "/sell/connect";
export const SELLER_SESSION = "kanto_seller_session";

export function requireSellerOnboardingEnabled() {
  if (!stripePaymentAvailability().sellerOnboarding) redirect("/");
}

export async function getSellerEmailForPage() {
  requireSellerOnboardingEnabled();
  return getVerifiedSellerEmail((await cookies()).get(SELLER_SESSION)?.value);
}
