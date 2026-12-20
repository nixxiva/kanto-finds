import "server-only";

import { randomUUID } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import {
  CATEGORIES,
  type Listing,
  MAX_LISTING_PHOTOS,
  MAX_MESSAGE_LENGTH,
  MAX_PHOTO_BYTES,
} from "@/lib/market";

export const PHOTO_BUCKET = "listing-images";
const LISTING_COLUMNS =
  "id,title,description,price,category,seller_email,image_url,location,created_at,updated_at";
const LISTING_STATUS_COLUMNS = `${LISTING_COLUMNS},payment_status`;
const LISTING_PROJECTIONS = [`${LISTING_STATUS_COLUMNS},currency`, LISTING_STATUS_COLUMNS, LISTING_COLUMNS];
const UUID = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

type ListingFields = Pick<
  Listing,
  "title" | "description" | "price" | "category" | "seller_email" | "location" | "currency"
>;

export class MarketInputError extends Error {
  constructor(message: string, public readonly status = 400) {
    super(message);
  }
}

export function supabase() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_SECRET_KEY;

  if (!url || !key) {
    throw new Error("Supabase server configuration is missing.");
  }

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function listingProjection(projections = LISTING_PROJECTIONS) {
  let index = 0;
  return async function read<T extends { error: { code: string } | null }>(query: (columns: string) => PromiseLike<T>) {
    let result = await query(projections[index]);
    while (result.error?.code === "42703" && index < projections.length - 1) {
      result = await query(projections[++index]);
    }
    return result;
  };
}

export async function supportsListingCurrency(client = supabase()) {
  const { error } = await client.from("listings").select("currency").limit(1);
  if (error?.code === "42703") return false;
  if (error) throw new Error("Could not determine the listing currency.");
  return true;
}

export async function getListings(category?: string): Promise<Listing[]> {
  const client = supabase();
  const listings: Listing[] = [];
  const batchSize = 100;

  function loadPage(columns: string, offset: number) {
    let query = client.from("listings").select(columns);
    if (columns !== LISTING_COLUMNS) query = query.neq("payment_status", "archived");
    if (category) query = query.eq("category", category);

    return query
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(offset, offset + batchSize - 1)
      .returns<Listing[]>();
  }

  const read = listingProjection();
  for (let offset = 0; ; offset += batchSize) {
    const { data, error } = await read((columns) => loadPage(columns, offset));
    if (error) throw new Error("Could not load listings.");
    listings.push(...data);
    if (data.length < batchSize) return listings;
  }
}

const detailColumns = `${LISTING_STATUS_COLUMNS},currency,photo_urls`;

export function getListing(id: string) {
  return readListing<Listing>(id, [detailColumns, ...LISTING_PROJECTIONS]);
}

// Only the server-rendered item page needs the seller reference for checkout.
export function getListingForDisplay(id: string) {
  const projections = [detailColumns, ...LISTING_PROJECTIONS].flatMap((columns) =>
    columns === LISTING_COLUMNS ? [columns] : [`${columns},payment_seller_id`, columns]
  );
  return readListing<Listing & { payment_seller_id?: string | null }>(id, projections);
}

async function readListing<T extends Listing>(id: string, projections: string[]): Promise<T | null> {
  if (!UUID.test(id)) return null;

  const client = supabase();
  const read = listingProjection(projections);
  const { data, error } = await read((columns) => {
    let query = client.from("listings").select(columns).eq("id", id);
    if (columns !== LISTING_COLUMNS) query = query.neq("payment_status", "archived");
    return query.maybeSingle<T>();
  });
  if (error) throw new Error("Could not load listing.");
  return data;
}

export async function getListingPhotoUrls(listing: Listing): Promise<string[]> {
  return (await loadGallery(listing)) ?? [listing.image_url];
}

export async function getEditablePhotos(listing: Listing) {
  // Never turn a missing migration or failed legacy lookup into a one-photo edit.
  if (listing.photo_urls === undefined) return null;
  return loadGallery(listing);
}

async function loadGallery(listing: Listing): Promise<string[] | null> {
  if (listing.photo_urls) return listing.photo_urls;
  const cover = listing.image_url;
  if (!cover.includes(`/${PHOTO_BUCKET}/${listing.id}/`)) return [cover];

  const bucket = supabase().storage.from(PHOTO_BUCKET);
  const { data, error } = await bucket.list(listing.id, {
    limit: MAX_LISTING_PHOTOS,
    sortBy: { column: "name", order: "asc" },
  });
  if (error) {
    console.error("Could not load additional listing photos.");
    return null;
  }
  const angles = data.filter((entry) => /^[23]\.(jpg|png|webp)$/.test(entry.name));
  return [cover, ...angles.map(({ name }) => bucket.getPublicUrl(`${listing.id}/${name}`).data.publicUrl)];
}

function requiredText(value: unknown, field: string, max: number): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (!text || text.length > max || text.includes("\0")) {
    throw new MarketInputError(`${field} must contain 1 to ${max} characters.`);
  }
  return text;
}

export function emailAddress(value: unknown): string {
  const email = typeof value === "string" ? value.trim() : "";
  if (email.length > 255 || !EMAIL.test(email) || /[\x00-\x1f\x7f]/.test(email)) {
    throw new MarketInputError("Enter a valid email address.");
  }
  return email;
}

export function parseListingDetails(form: FormData) {
  const title = requiredText(form.get("title"), "Title", 255);
  const description = requiredText(form.get("description"), "Description", 5000);
  const category = form.get("category");
  const amount = form.get("price");
  const location = form.get("location");

  if (typeof category !== "string" || !CATEGORIES.some((entry) => entry === category)) {
    throw new MarketInputError("Choose a category.");
  }
  if (typeof amount !== "string" || !/^\d{1,8}(?:\.\d{1,2})?$/.test(amount.trim())) {
    throw new MarketInputError("Enter a valid price with up to two decimal places.");
  }
  if (location !== null && (typeof location !== "string" || location.length > 255 || location.includes("\0"))) {
    throw new MarketInputError("Location must contain at most 255 characters.");
  }

  return {
    title,
    description,
    price: Number(amount.trim()),
    category,
    location: location?.trim() || null,
  };
}

function parseListing(form: FormData): ListingFields {
  const details = parseListingDetails(form);
  const currency = form.get("currency");
  if (currency !== null && currency !== "PHP" && currency !== "USD") {
    throw new MarketInputError("Choose PHP or USD for your listing.");
  }
  return {
    ...details,
    seller_email: emailAddress(form.get("seller_email")),
    ...(currency === "PHP" ? { currency } : {}),
  };
}

const PHOTO_SIGNATURES = [
  { extension: "jpg", mime: "image/jpeg", prefix: [0xff, 0xd8, 0xff] },
  { extension: "png", mime: "image/png", prefix: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  {
    extension: "webp",
    mime: "image/webp",
    prefix: [0x52, 0x49, 0x46, 0x46],
    webpTag: [0x57, 0x45, 0x42, 0x50],
  },
] as const;

export async function readPhoto(value: FormDataEntryValue | null) {
  if (typeof value !== "object" || !value?.size) {
    throw new MarketInputError("Choose a listing photo.");
  }
  if (value.size > MAX_PHOTO_BYTES) {
    throw new MarketInputError("Choose a photo no larger than 4 MB.", 413);
  }

  const bytes = await value.arrayBuffer();
  const header = new Uint8Array(bytes, 0, Math.min(12, bytes.byteLength));
  const format = PHOTO_SIGNATURES.find(
    (candidate) =>
      candidate.prefix.every((byte, index) => header[index] === byte) &&
      (!("webpTag" in candidate) || candidate.webpTag.every((byte, index) => header[index + 8] === byte)),
  );

  if (!format) throw new MarketInputError("Choose a JPEG, PNG, or WebP photo.");
  return { bytes, extension: format.extension, mime: format.mime };
}

export async function createListing(form: FormData): Promise<string> {
  const fields = parseListing(form);
  const files = form.getAll("photo");
  if (files.length < 1 || files.length > MAX_LISTING_PHOTOS) {
    throw new MarketInputError("Choose 1 to 3 listing photos.");
  }
  const totalBytes = files.reduce((sum, file) => sum + (typeof file === "string" ? 0 : file.size), 0);
  if (totalBytes > MAX_PHOTO_BYTES) {
    throw new MarketInputError("The upload exceeds 4 MB. Choose smaller photos.", 413);
  }
  const photos = await Promise.all(files.map(readPhoto));
  const client = supabase();
  if (fields.currency === "PHP" && !await supportsListingCurrency(client)) {
    throw new MarketInputError("Peso listings are temporarily unavailable. Reload the form before publishing.", 503);
  }
  const bucket = client.storage.from(PHOTO_BUCKET);
  const id = randomUUID();
  const paths = photos.map((photo, index) => photos.length === 1
    ? `${id}.${photo.extension}`
    : `${id}/${index + 1}.${photo.extension}`);

  async function removeUnused(pathsToRemove: string[]) {
    const { error } = await bucket.remove(pathsToRemove);
    if (error) console.error("Could not remove unused listing photos.");
  }

  for (const [index, photo] of photos.entries()) {
    const { error } = await bucket.upload(paths[index], photo.bytes, {
      contentType: photo.mime,
      upsert: false,
    });
    if (error) {
      await removeUnused(paths.slice(0, index + 1));
      throw new Error("Could not upload the listing photos.");
    }
  }

  const { data: image } = bucket.getPublicUrl(paths[0]);
  const { error: insertError } = await client.from("listings").insert({
    ...fields,
    id,
    image_url: image.publicUrl,
  } satisfies Partial<Listing>);

  if (insertError) {
    // PostgreSQL errors confirm rollback. A network error may hide a successful insert.
    if (/^[A-Z0-9]{5}$/.test(insertError.code) || insertError.code === "PGRST204") {
      await removeUnused(paths);
    }
    throw new Error("Could not save listing.");
  }

  return id;
}

export type SavedListingMessage = {
  id: string;
  listing_id: string;
  buyer_email: string;
  seller_email: string;
  message: string;
  listingTitle: string;
};

export async function sendListingMessage(id: string, body: unknown): Promise<SavedListingMessage> {
  if (!body || typeof body !== "object") throw new MarketInputError("Enter your message.");
  const fields = body as Record<string, unknown>;
  const buyerEmail = emailAddress(fields.buyer_email);
  const message = requiredText(fields.message, "Message", MAX_MESSAGE_LENGTH);
  const listing = await getListing(id);

  if (!listing) throw new MarketInputError("Listing not found.", 404);

  const row = {
    id: randomUUID(),
    listing_id: listing.id,
    buyer_email: buyerEmail,
    seller_email: listing.seller_email,
    message,
  };

  const { error } = await supabase().from("messages").insert(row);
  if (error?.code === "P0002") throw new MarketInputError("Listing not found.", 404);
  if (error) throw new Error("Could not save message.");
  return { ...row, listingTitle: listing.title };
}
