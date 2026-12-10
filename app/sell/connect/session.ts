import "server-only";

import { cookies } from "next/headers";
import { getVerifiedSellerEmail } from "@/lib/server-seller-onboarding";

export const CONNECT_PAGE = "/sell/connect";
export const SELLER_SESSION = "kanto_seller_session";

export async function getSellerEmailForPage() {
  return getVerifiedSellerEmail((await cookies()).get(SELLER_SESSION)?.value);
}
