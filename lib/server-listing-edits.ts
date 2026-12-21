import "server-only";

import { createHash, randomUUID } from "node:crypto";
import { MAX_LISTING_PHOTOS, MAX_PHOTO_BYTES } from "./market";
import {
  getEditablePhotos, getListing, MarketInputError, parseListingDetails,
  PHOTO_BUCKET, readPhoto, supabase,
} from "./server-market";
import { getVerifiedSellerSession } from "./server-seller-onboarding";

function parseOrder(value: FormDataEntryValue | null, originals: string[], files: FormDataEntryValue[]) {
  const invalid = new MarketInputError("Choose 1 to 3 photos and check their order.");
  if (typeof value !== "string") throw invalid;
  let order: unknown;
  try {
    order = JSON.parse(value);
  } catch {
    throw invalid;
  }
  if (!Array.isArray(order) || !order.length || order.length > MAX_LISTING_PHOTOS) throw invalid;
  const retained = order.filter(index => index !== "new");
  if (new Set(retained).size !== retained.length ||
      retained.some(index => !Number.isInteger(index) || !originals[index]) ||
      files.length !== order.length - retained.length) throw invalid;
  if (files.reduce((sum, file) => sum + (typeof file === "string" ? 0 : file.size), 0) > MAX_PHOTO_BYTES) {
    throw new MarketInputError("Choose smaller photos. New uploads must total 4 MB or less.");
  }
  return order as (number | "new")[];
}

export async function editListing(id: string, version: string, token: string, form: FormData) {
  const fields = parseListingDetails(form);
  const client = supabase();
  const args = {
    p_listing_id: id,
    p_session_digest: createHash("sha256").update(token).digest("hex"),
    p_expected_updated_at: version,
    p_title: fields.title,
    p_description: fields.description,
    p_price: fields.price,
    p_category: fields.category,
    p_location: fields.location,
  };
  const files = form.getAll("photo");
  if (!form.has("photo_order") && !files.length) {
    const { data, error } = await client.rpc("edit_listing", args);
    if (error) throw error;
    return data;
  }

  // Authorize before writing to public storage. The RPC checks again under the row lock.
  const session = await getVerifiedSellerSession(token);
  if (!session) return "unavailable";
  const listing = await getListing(id);
  if (!listing || listing.payment_status !== "available" ||
      listing.seller_email.trim().toLowerCase() !== session.normalized_email) return "unavailable";
  if (listing.updated_at !== version) return "conflict";
  const originals = await getEditablePhotos(listing);
  if (!originals) throw new MarketInputError("Couldn’t load your original photos. Reload before editing them.");
  const order = parseOrder(form.get("photo_order"), originals, files);
  const photos = await Promise.all(files.map(readPhoto));
  const bucket = client.storage.from(PHOTO_BUCKET);
  const uploaded: string[] = [];
  const publicUrl = (path: string) => bucket.getPublicUrl(path).data.publicUrl;

  async function removeUnused(paths: string[]) {
    if (!paths.length) return;
    try {
      const { error } = await bucket.remove(paths);
      if (error) throw error;
    } catch {
      console.error("Could not clean up unused listing photos.", id);
    }
  }

  try {
    for (const photo of photos) {
      const path = `edits/${listing.id}/${randomUUID()}.${photo.extension}`;
      const { error } = await bucket.upload(path, photo.bytes, { contentType: photo.mime, upsert: false });
      if (error) throw error;
      uploaded.push(path);
    }
  } catch {
    await removeUnused(uploaded);
    throw new MarketInputError("Photo upload failed. Your original photos are unchanged. Please retry.");
  }
  let next = 0;
  const urls = order.map(index => index === "new" ? publicUrl(uploaded[next++]) : originals[index]);
  const { data, error } = await client.rpc("edit_listing_photos", { ...args, p_photo_urls: urls });
  if (error) {
    // A lost response can mean the new gallery is already live.
    if (/^[A-Z0-9]{5}$/.test(error.code) || error.code === "PGRST202") await removeUnused(uploaded);
    throw error;
  }
  if (data !== "saved") {
    await removeUnused(uploaded);
    return data;
  }

  // Only delete this listing's generated keys, never an arbitrary URL or a shared image.
  const prefix = publicUrl("");
  const owned = new RegExp(`^(?:${listing.id}(?:/[123])?|edits/${listing.id}/[a-f0-9-]{36})[.](jpg|png|webp)$`);
  const unused = originals.filter(url => !urls.includes(url) && url.startsWith(prefix))
    .map(url => url.slice(prefix.length)).filter(path => owned.test(path));
  await removeUnused(unused);
  return data;
}
