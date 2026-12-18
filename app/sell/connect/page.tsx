import type { Metadata } from "next";
import Link from "next/link";
import { Archive, ArchiveRestore, ArrowLeft, ChevronDown, Pencil } from "lucide-react";
import type { Listing, ListingPaymentStatus } from "@/lib/market";
import { formatPrice } from "@/lib/price";
import { Button } from "@/components/ui/button";
import { supabase } from "@/lib/server-market";
import { refreshPayPalSeller } from "@/lib/server-paypal-seller";
import {
  getSellerOnboardingView,
  refreshSellerStripeReadiness,
} from "@/lib/server-seller-onboarding";
import { getWalletSettings } from "@/lib/server-wallet-payments";
import { MAX_WALLET_QR_BYTES } from "@/lib/wallet-payments";
import {
  checkPaymentStatus,
  enableListings,
  endSession,
  markListingSold,
  requestVerification,
  startOnboarding,
} from "./actions";
import { CONNECT_PAGE, getSellerSession, sellerOnboardingProvider } from "./session";
import { SellerSessionSync } from "./seller-session-sync";
import { WalletSettings } from "./wallet-settings";
import { setListingArchived } from "./archive-actions";
import { ListingControls } from "./listing-controls";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Manage listings", referrer: "no-referrer" };

const notices: Record<string, string> = {
  "listing-archived": "Listing archived. You can restore it here anytime.",
  "listing-restored": "Listing restored. Shoppers can find it again using the same link.",
  "archive-conflict": "This listing changed. Check its latest details before trying again.",
  "archive-error": "We couldn’t confirm the change. Refresh to check the listing status.",
  "archive-unavailable": "Check your verified email and listing status. Only available listings can be archived.",
  "listing-updated": "Changes saved. Your listing is up to date.",
  "edit-unavailable": "You can only edit your own available listings.",
  "session-ended": "Your seller session has ended.",
  "switch-email": "Your previous session has ended. Verify another listing email to continue.",
  "end-error": "Your session is still active. Try ending it again before leaving this device.",
  "already-verified": "A seller session is active. End it before opening another verification link.",
  "check-email": "If this email matches a listing, check your inbox for a verification link.",
  "email-error": "We couldn’t request a link. Check the email address and try again in a minute.",
  "invalid-link": "That verification link has expired or was already used. Request a new one.",
  "verification-error": "We couldn’t verify the link. Try opening it from your email again.",
  "verify-first": "Verify your listing email to continue.",
  "onboarding-error": "We couldn’t open the payment provider’s onboarding. Try again in a moment.",
  "onboarding-review": "An earlier connection needs review before you can retry.",
  "status-error": "We couldn’t verify your payment account. Try again in a moment.",
  "select-listings": "Select at least one listing to enable.",
  "listings-error": "We couldn’t enable the selected listings. Check your payment account and try again.",
  "listings-enabled": "Payments enabled for your selected listings.",
  "confirm-handoff": "Check the listing price and confirm the handoff or payment.",
  "sale-unavailable": "This listing is unavailable. Check that your verification session matches its seller email.",
  "sale-reserved": "This listing has a checkout in progress. Wait for it to finish before marking the listing as sold.",
  "sale-error": "We couldn’t update this listing. Try again in a moment.",
  "listing-sold": "The listing is marked as sold.",
  "listing-given": "The listing is marked as given away.",
  "wallet-saved": "Wallet details saved for this listing.",
  "wallet-removed": "Wallet details removed from this listing.",
  "wallet-unavailable": "This listing’s wallet settings are unavailable. Verify its seller email and check the listing status.",
  "wallet-invalid": `Enter a Philippine mobile number and upload a JPEG, PNG, or WebP QR image up to ${MAX_WALLET_QR_BYTES / 1024} KB.`,
  "wallet-error": "We couldn’t update your wallet details. Try again in a moment.",
};

type ListingDetails = Pick<Listing, "price" | "updated_at" | "payment_status">;

const statusLabels = {
  all: "All",
  available: "Available",
  reserved: "Reserved",
  sold: "Sold",
  archived: "Archived",
} satisfies Record<"all" | ListingPaymentStatus, string>;

type StatusFilter = keyof typeof statusLabels;

const statusStyles = {
  available: "bg-[#e4eee3] text-[#295542]",
  reserved: "bg-[#f6edd9] text-[#705220]",
  sold: "bg-[#ebece7] text-[#49564c]",
  archived: "bg-[#ede9f0] text-[#574b62]",
} satisfies Record<ListingPaymentStatus, string>;

function getStatusFilter(value: string | string[] | undefined): StatusFilter {
  return typeof value === "string" && Object.hasOwn(statusLabels, value) ? value as StatusFilter : "all";
}

async function getListingDetails(listingIds: string[]): Promise<Map<string, ListingDetails>> {
  if (!listingIds.length) return new Map();

  const { data, error } = await supabase()
    .from("listings")
    .select("id,price,updated_at,payment_status")
    .in("id", listingIds);
  if (error) throw new Error("Could not load listing details.");
  return new Map(data.map(({ id, ...details }) => [id, details]));
}

export default async function ManageListingsPage({
  searchParams,
}: {
  searchParams: Promise<{
    notice?: string | string[];
    status?: string | string[];
    stripe?: string | string[];
    paypal?: string | string[];
    merchantId?: string | string[];
    merchantIdInPayPal?: string | string[];
  }>;
}) {
  const provider = sellerOnboardingProvider();
  const { notice, status, stripe, paypal, merchantId, merchantIdInPayPal } = await searchParams;
  const session = await getSellerSession();
  const email = session?.normalized_email;
  const providerName = provider === "paypal" ? "PayPal sandbox" : "Stripe";
  let statusError = false;
  if (email && provider === "stripe" && stripe === "return") {
    try {
      await refreshSellerStripeReadiness(email);
    } catch {
      statusError = true;
    }
  }
  if (email && provider === "paypal" && paypal === "return") {
    try {
      if (typeof merchantId !== "string" || typeof merchantIdInPayPal !== "string") throw new Error("Missing referral.");
      await refreshPayPalSeller(email, { trackingId: merchantId, merchantId: merchantIdInPayPal });
    } catch {
      statusError = true;
    }
  }
  const seller = email ? await getSellerOnboardingView(email, provider) : null;
  const visibleListings = seller?.listings.filter((listing) => listing.payment_status !== "archived") ?? [];
  const walletListings = visibleListings.filter((listing) => listing.currency === "PHP");
  const [walletSettingsResult, detailsResult] = await Promise.allSettled([
    getWalletSettings(walletListings.map((listing) => listing.id)),
    getListingDetails(seller?.listings.map((listing) => listing.id) ?? []),
  ]);
  const walletSettings = walletSettingsResult.status === "fulfilled" ? walletSettingsResult.value : null;
  const details = detailsResult.status === "fulfilled" ? detailsResult.value : new Map<string, ListingDetails>();
  const listings = seller?.listings.map((listing) => ({
    ...listing,
    payment_status: details.get(listing.id)?.payment_status ?? listing.payment_status,
  })) ?? [];
  const activeStatus = getStatusFilter(status);
  const listingCounts: Record<StatusFilter, number> = {
    all: listings.length, available: 0, reserved: 0, sold: 0, archived: 0,
  };
  for (const listing of listings) listingCounts[listing.payment_status] += 1;
  const selectedListings = activeStatus === "all"
    ? listings
    : listings.filter((listing) => listing.payment_status === activeStatus);
  const sandboxListings = listings.filter((listing) => listing.payment_status !== "archived" &&
    listing.currency === "USD" && (details.get(listing.id)?.price ?? 0) > 0);
  const ended = notice === "session-ended" || notice === "switch-email";
  const note = typeof notice === "string" && Object.hasOwn(notices, notice) && !(ended && seller) ? notices[notice] : null;

  return (
    <main id="main-content" className={`mx-auto px-4 py-5 sm:px-8 sm:py-8 ${seller ? "max-w-5xl" : "max-w-2xl"}`}>
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary hover:underline">
        <ArrowLeft className="size-4" aria-hidden="true" /> Back to browse
      </Link>
      <h1 className="mt-2 font-serif text-3xl tracking-tight sm:text-4xl">Manage listings</h1>
      <SellerSessionSync expiresAt={session?.session_expires_at} ended={ended && !seller} />
      {note && <p role="status" className="mt-4 rounded-xl bg-muted px-4 py-3 text-sm">{note}</p>}

      {!seller ? (
        <form action={requestVerification} className="mt-5 grid gap-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
          <p className="text-sm text-muted-foreground">Verify the email address on your listing to manage it.</p>
          <label className="grid gap-1.5 text-sm font-medium">
            Listing email
            <input name="email" type="email" autoComplete="email" maxLength={255} required
              className="min-h-11 w-full rounded-lg border border-border bg-background px-3 text-base" />
          </label>
          <Button type="submit" className="justify-self-start">Verify email</Button>
        </form>
      ) : (
        <div className="mt-5 grid min-w-0 gap-5">
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-2xl border border-border bg-card px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <p className="text-sm font-semibold">Verified seller</p>
              <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{email}</p>
            </div>
            <details className="group relative">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-xl border border-border bg-background px-3 text-sm font-semibold hover:bg-muted [&::-webkit-details-marker]:hidden">
                Session
                <ChevronDown className="size-4 group-open:rotate-180" aria-hidden="true" />
              </summary>
              <form action={endSession} className="absolute right-0 z-10 mt-2 grid w-max max-w-[calc(100vw-3rem)] gap-1 rounded-xl border border-border bg-card p-2 shadow-lg">
                <Button type="submit" name="intent" value="switch" variant="ghost" className="justify-start">Use another email</Button>
                <Button type="submit" name="intent" value="end" variant="ghost" className="justify-start">End session</Button>
              </form>
            </details>
          </div>
          <section aria-labelledby="your-listings" className="grid min-w-0 gap-3">
            {listings.length > 0 && (
              <nav aria-label="Filter listings by status" className="flex flex-wrap gap-2">
                {(Object.keys(statusLabels) as StatusFilter[]).map((filter) => (
                  <Link key={filter} href={filter === "all" ? CONNECT_PAGE : `${CONNECT_PAGE}?status=${filter}`}
                    scroll={false} prefetch={false} aria-current={activeStatus === filter ? "page" : undefined}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-sm font-semibold text-primary hover:bg-muted aria-[current=page]:border-[#9cb39d] aria-[current=page]:bg-[#e0ecdf] sm:px-4">
                    {statusLabels[filter]}
                    <span className="text-xs tabular-nums text-muted-foreground">{listingCounts[filter]}</span>
                  </Link>
                ))}
              </nav>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <h2 id="your-listings" className="text-lg font-semibold">
                {activeStatus === "all" ? "Your listings" : `${statusLabels[activeStatus]} listings`}
              </h2>
              <p className="text-sm text-muted-foreground">
                {selectedListings.length} {selectedListings.length === 1 ? "listing" : "listings"}
              </p>
            </div>
            {details.size !== seller.listings.length && (
              <p role="alert" className="text-sm text-muted-foreground">Some listing details are unavailable. Reload to manage those listings.</p>
            )}
            {walletListings.length > 0 && !walletSettings && (
              <p className="text-sm text-muted-foreground">GCash and Maya settings are currently unavailable.</p>
            )}
            {selectedListings.length ? (
              <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
                {selectedListings.map((listing) => {
                  const settings = walletSettings?.filter((setting) => setting.listingId === listing.id) ?? [];
                  const { price, updated_at } = details.get(listing.id) ?? {};
                  const free = price === 0;
                  const archived = listing.payment_status === "archived";
                  const available = listing.payment_status === "available";
                  const statusLabel = free && listing.payment_status === "sold"
                    ? "Given away"
                    : statusLabels[listing.payment_status];
                  const canSaveWallet = walletSettings !== null && listing.currency === "PHP" &&
                    available && price !== undefined && price > 0;
                  const canRecordHandoff = available && price !== undefined;
                  const showWallet = !archived && (canSaveWallet || settings.length > 0);
                  const more = (canRecordHandoff || showWallet) ? (
                    <>
                      {canRecordHandoff && (
                        <form action={markListingSold} className="grid min-w-0 gap-2">
                          <input type="hidden" name="listing" value={listing.id} />
                          <label className="flex min-h-11 items-center gap-2 text-sm">
                            <input type="checkbox" name="confirmation" value={free ? "given" : "paid"} required />
                            {free ? "I gave this item away for free." : "I received payment directly from the buyer."}
                          </label>
                          <Button type="submit" variant="outline" className="justify-self-start">{free ? "Mark as Given Away" : "Mark as Sold"}</Button>
                        </form>
                      )}
                      {showWallet && <WalletSettings listingId={listing.id} settings={settings} canSave={canSaveWallet} />}
                    </>
                  ) : undefined;
                  return (
                    <li key={listing.id} className="grid min-w-0 gap-2 px-4 py-3 sm:px-5 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-center lg:gap-x-4">
                      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-start gap-3 lg:grid-cols-[minmax(0,1fr)_86px] lg:items-center">
                        <div className="min-w-0">
                          {archived ? (
                            <span className="font-semibold [overflow-wrap:anywhere]">{listing.title}</span>
                          ) : (
                            <Link href={`/item/${listing.id}`} className="font-semibold [overflow-wrap:anywhere] hover:underline">{listing.title}</Link>
                          )}
                          {price !== undefined && (
                            <p className="mt-0.5 text-sm tabular-nums text-muted-foreground">{formatPrice(price, listing.currency)}</p>
                          )}
                        </div>
                        <span className={`justify-self-start whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ${statusStyles[listing.payment_status]}`}>
                          {statusLabel}
                        </span>
                      </div>
                      {(available || (archived && updated_at) || more) && (
                        <ListingControls title={listing.title} more={more}>
                          {available && (
                            <Button asChild variant="outline" className="gap-1.5 px-3">
                              <Link href={`/sell/connect/edit/${listing.id}`} prefetch={false}>
                                <Pencil aria-hidden="true" /> Edit listing
                                <span className="sr-only"> {listing.title}</span>
                              </Link>
                            </Button>
                          )}
                          {(available || archived) && updated_at && (
                            <form action={setListingArchived}>
                              <input type="hidden" name="listing" value={listing.id} />
                              <input type="hidden" name="updated_at" value={updated_at} />
                              <Button type="submit" name="intent" value={archived ? "restore" : "archive"}
                                variant={archived ? "default" : "outline"} className="gap-1.5 px-3" aria-describedby="archive-help">
                                {archived ? <ArchiveRestore aria-hidden="true" /> : <Archive aria-hidden="true" />}
                                {archived ? "Restore" : "Archive"}
                                <span className="sr-only"> {listing.title}</span>
                              </Button>
                            </form>
                          )}
                        </ListingControls>
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="rounded-2xl border border-border bg-card px-4 py-6 text-sm text-muted-foreground sm:px-5">
                {listings.length ? `You have no ${statusLabels[activeStatus].toLowerCase()} listings.` : "No listings match this email."}
              </p>
            )}
            {selectedListings.some((listing) => listing.payment_status === "available" || listing.payment_status === "archived") && (
              <p id="archive-help" className="px-1 text-sm leading-relaxed text-muted-foreground">
                {activeStatus === "archived"
                  ? "Restore a listing to show it in Browse and reactivate its link."
                  : "Archiving hides a listing from Browse and disables its link. You can restore it anytime."}
              </p>
            )}
          </section>

          {provider && (
            <section className="rounded-2xl border border-border bg-card p-5 sm:p-6">
              <h2 className="text-lg font-semibold">{providerName} account</h2>
              {statusError && <p role="status" className="mt-3 text-sm">{notices["status-error"]}</p>}
              {provider === "stripe" && stripe === "refresh" && seller.readiness !== "ready" && (
                <p className="mt-3 text-sm">Your Stripe link expired. Continue onboarding to open a fresh link.</p>
              )}
              <p className="mt-3 text-sm font-medium">
                {seller.readiness === "ready" ? `${providerName} connected` : seller.readiness === "incomplete" ? "Onboarding incomplete" : "Ready to connect"}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                {seller.readiness !== "ready" && (
                  <form action={startOnboarding}>
                    <Button type="submit">{seller.readiness === "incomplete" ? "Continue onboarding" : `Connect with ${providerName}`}</Button>
                  </form>
                )}
                {seller.readiness !== "unconnected" && (
                  <form action={checkPaymentStatus}>
                    <Button type="submit" variant="outline">Check account status</Button>
                  </form>
                )}
              </div>
            </section>
          )}

          {provider && seller.readiness === "ready" && (
            <form action={enableListings} className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-lg font-semibold">Sandbox checkout</legend>
                {sandboxListings.map((listing) => (
                  <label key={listing.id} className="flex min-h-11 items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
                    <input type="checkbox" name="listing" value={listing.id}
                      disabled={listing.payment_enabled || listing.payment_status !== "available"} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{listing.title}</span>
                    {listing.payment_enabled && <span className="text-muted-foreground">Payments enabled</span>}
                  </label>
                ))}
                {!sandboxListings.length && <p className="text-sm text-muted-foreground">Sandbox checkout is available for USD listings.</p>}
              </fieldset>
              {sandboxListings.some((listing) => !listing.payment_enabled && listing.payment_status === "available") && (
                <Button type="submit" className="justify-self-start">Enable payments</Button>
              )}
            </form>
          )}
        </div>
      )}
    </main>
  );
}
