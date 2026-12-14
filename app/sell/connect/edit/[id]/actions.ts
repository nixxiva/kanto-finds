"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { MarketInputError, parseListingDetails, supabase } from "@/lib/server-market";
import { CONNECT_PAGE, getSellerSessionToken } from "../../session";

const failure = "We couldn’t save your changes. Please try again.";
const unavailable = "Reopen Manage listings to check your session and listing availability.";

export async function saveListingEdits(_state: { error: string }, form: FormData) {
  const token = await getSellerSessionToken();
  const id = form.get("listing");
  const version = form.get("updated_at");
  if (!token || !/^[a-f0-9]{64}$/.test(token) ||
      typeof id !== "string" || !CHECKOUT_ID_PATTERN.test(id) ||
      typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
    return { error: unavailable };
  }

  try {
    const fields = parseListingDetails(form);
    const { data, error } = await supabase().rpc("edit_listing", {
      p_listing_id: id,
      p_session_digest: createHash("sha256").update(token).digest("hex"),
      // Keep Postgres timestamp precision when comparing concurrent edits.
      p_expected_updated_at: version,
      p_title: fields.title,
      p_description: fields.description,
      p_price: fields.price,
      p_category: fields.category,
      p_location: fields.location,
    });
    if (error) return { error: failure };
    switch (data) {
      case "saved": break;
      case "conflict": return { error: "This listing changed in another tab. Copy your edits and reload to see the latest version." };
      case "remove_wallets": return { error: "Remove the wallet details in Manage listings before making this item free." };
      case "sandbox_price": return { error: "For sandbox checkout, enter a price from $0.50 to $999,999.99." };
      case "invalid": return { error: "Check your listing details and try again." };
      case "unavailable": return { error: unavailable };
      default: return { error: failure };
    }
  } catch (error) {
    return { error: error instanceof MarketInputError ? error.message : failure };
  }

  revalidatePath("/");
  revalidatePath(`/item/${id}`);
  revalidatePath(CONNECT_PAGE);
  redirect(`${CONNECT_PAGE}?notice=listing-updated`);
}
