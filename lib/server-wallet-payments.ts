import "server-only";

import { createHash } from "node:crypto";
import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { MarketInputError, readPhoto, supabase } from "@/lib/server-market";
import { isWalletMethod, MAX_WALLET_QR_BYTES, type WalletDetails, type WalletMethod } from "@/lib/wallet-payments";

const TABLE = "listing_wallet_payments";
const SELLER_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

type WalletSetting = { listing_id: string; method: WalletMethod; account_number: string };
type WalletImage = { mime: string; base64: string };

export class WalletInputError extends Error {}

function migrationMissing(code: string) {
  return code === "42P01" || code === "PGRST205";
}

function normalizedAccount(value: FormDataEntryValue | null) {
  const account = typeof value === "string" ? value.trim().replace(/[\s-]/g, "") : "";
  const match = /^(?:0|\+?63)(9\d{9})$/.exec(account);
  if (!match) throw new WalletInputError("Enter the Philippine mobile number for this wallet.");
  return `0${match[1]}`;
}

async function readWalletQr(value: FormDataEntryValue | null): Promise<WalletImage> {
  if (typeof value !== "object" || !value?.size || value.size > MAX_WALLET_QR_BYTES) {
    throw new WalletInputError("Upload a payment QR image no larger than 512 KB.");
  }
  try {
    const photo = await readPhoto(value);
    return { mime: photo.mime, base64: Buffer.from(photo.bytes).toString("base64") };
  } catch (error) {
    if (error instanceof MarketInputError) throw new WalletInputError("Upload a JPEG, PNG, or WebP payment QR image.");
    throw error;
  }
}

export async function getListingWalletMethods(listingId: string): Promise<WalletMethod[]> {
  const { data, error } = await supabase().from(TABLE)
    .select("method,listings!inner(id)")
    .eq("listing_id", listingId)
    .eq("listings.currency", "PHP")
    .eq("listings.payment_status", "available")
    .gt("listings.price", 0);
  if (error && migrationMissing(error.code)) return [];
  if (error) throw new Error("Could not load listing payment methods.");
  return data.map((row) => row.method).filter(isWalletMethod);
}

export async function getWalletSettings(listingIds: string[]): Promise<{
  listingId: string; method: WalletMethod; accountNumber: string;
}[] | null> {
  if (!listingIds.length) return [];
  const { data, error } = await supabase().from(TABLE)
    .select("listing_id,method,account_number")
    .in("listing_id", listingIds)
    .returns<WalletSetting[]>();
  if (error && migrationMissing(error.code)) return null;
  if (error) throw new Error("Could not load seller wallet settings.");
  return data.map((row) => ({ listingId: row.listing_id, method: row.method, accountNumber: row.account_number }));
}

export async function getListingWalletDetails(listingId: string, method: WalletMethod): Promise<WalletDetails | null> {
  const { data, error } = await supabase().from(TABLE)
    .select("account_number,qr_base64,qr_mime,listings!inner(price)")
    .eq("listing_id", listingId)
    .eq("method", method)
    .eq("listings.currency", "PHP")
    .eq("listings.payment_status", "available")
    .gt("listings.price", 0)
    .maybeSingle<{ account_number: string; qr_base64: string; qr_mime: string; listings: { price: number } }>();
  if (error && migrationMissing(error.code)) return null;
  if (error) throw new Error("Could not load wallet payment details.");
  return data ? { price: data.listings.price, accountNumber: data.account_number, qrSrc: `data:${data.qr_mime};base64,${data.qr_base64}` } : null;
}

async function writeWalletSettings(
  listingId: string,
  method: WalletMethod,
  sessionToken: string,
  details: { accountNumber: string; image: WalletImage } | null,
) {
  const { data, error } = await supabase().rpc("write_listing_wallet_payment", {
    p_listing_id: listingId,
    p_session_digest: createHash("sha256").update(sessionToken).digest("hex"),
    p_method: method,
    p_account_number: details?.accountNumber ?? null,
    p_qr_mime: details?.image.mime ?? null,
    p_qr_base64: details?.image.base64 ?? null,
  });
  if (error) throw new Error("Could not update wallet payment details.");
  return data === true;
}

export async function saveWalletSettings(
  listingId: string,
  method: WalletMethod,
  accountNumber: FormDataEntryValue | null,
  qr: FormDataEntryValue | null,
  sessionToken: string,
) {
  if (!CHECKOUT_ID_PATTERN.test(listingId) || !SELLER_TOKEN_PATTERN.test(sessionToken)) return false;
  const account = normalizedAccount(accountNumber);
  const image = await readWalletQr(qr);
  return writeWalletSettings(listingId, method, sessionToken, { accountNumber: account, image });
}

export async function removeWalletSettings(listingId: string, method: WalletMethod, sessionToken: string) {
  if (!CHECKOUT_ID_PATTERN.test(listingId) || !SELLER_TOKEN_PATTERN.test(sessionToken)) return false;
  return writeWalletSettings(listingId, method, sessionToken, null);
}
