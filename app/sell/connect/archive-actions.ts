"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { supabase } from "@/lib/server-market";
import { CONNECT_PAGE, getSellerSessionToken } from "./session";

export async function setListingArchived(form: FormData) {
  const token = await getSellerSessionToken();
  if (!token || !/^[a-f0-9]{64}$/.test(token)) redirect(`${CONNECT_PAGE}?notice=verify-first`);
  const id = form.get("listing");
  const intent = form.get("intent");
  const version = form.get("updated_at");
  if (typeof id !== "string" || !CHECKOUT_ID_PATTERN.test(id) ||
      (intent !== "archive" && intent !== "restore") ||
      typeof version !== "string" || !Number.isFinite(Date.parse(version))) {
    redirect(`${CONNECT_PAGE}?notice=archive-unavailable`);
  }

  let result: unknown;
  try {
    const { data, error } = await supabase().rpc("set_listing_archived", {
      p_listing_id: id,
      p_session_digest: createHash("sha256").update(token).digest("hex"),
      p_expected_updated_at: version,
      p_archived: intent === "archive",
    });
    if (error) throw error;
    result = data;
  } catch {
    redirect(`${CONNECT_PAGE}?notice=archive-error`);
  }
  if (result === "conflict") redirect(`${CONNECT_PAGE}?notice=archive-conflict`);
  if (result !== "saved") redirect(`${CONNECT_PAGE}?notice=archive-unavailable`);
  revalidatePath("/");
  revalidatePath(`/item/${id}`);
  revalidatePath(CONNECT_PAGE);
  const notice = intent === "archive" ? "listing-archived" : "listing-restored";
  redirect(`${CONNECT_PAGE}?notice=${notice}`);
}
