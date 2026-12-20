import { BackToBrowse } from "@/components/catalog-navigation";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { MapPin } from "lucide-react";
import { ListedTime } from "@/components/listed-time";
import { getListingForDisplay, getListingPhotoUrls } from "@/lib/server-market";
import { ListingPhotoGallery } from "@/components/listing-photo-gallery";
import { formatPrice } from "@/lib/price";
import { BUYER_CHECKOUT_COOKIE } from "@/lib/checkout-session";
import { getBuyerCheckoutReceipt, getListingCheckoutState } from "@/lib/server-checkout";
import { getPayPalCheckoutState } from "@/lib/server-paypal-checkout";
import { getListingWalletMethods } from "@/lib/server-wallet-payments";
import { CheckoutStatus, ListingActions } from "./checkout-controls";

export const dynamic = "force-dynamic";

export default async function ListingPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkout?: string | string[] }>;
}) {
  const { id } = await params;
  const listing = await getListingForDisplay(id);
  if (!listing) notFound();
  const buyerToken = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  const { checkout } = await searchParams;
  if (checkout === "payment-return") {
    const receipt = await getBuyerCheckoutReceipt(listing.id, buyerToken);
    if (receipt) redirect(`/item/${listing.id}/checkout/${receipt.id}`);
  }

  const status = listing.payment_status;
  const hostedListing = listing.currency !== "PHP" &&
    (status === "reserved" || (status === "available" && listing.payment_seller_id))
    ? { ...listing, payment_status: status, payment_seller_id: listing.payment_seller_id ?? null }
    : null;
  const [photos, paypalState, wallets] = await Promise.all([
    getListingPhotoUrls(listing),
    hostedListing ? getPayPalCheckoutState(hostedListing, buyerToken) : { kind: "hidden" as const },
    listing.currency === "PHP" && listing.payment_status === "available" && listing.price > 0
      ? getListingWalletMethods(listing.id)
      : [],
  ]);
  const usePayPal = paypalState.kind !== "hidden";
  const checkoutState = listing.payment_status === "sold"
    ? { kind: "sold" as const }
    : usePayPal || !hostedListing ? paypalState : await getListingCheckoutState(hostedListing, buyerToken);
  const canBuy = checkoutState.kind === "buy" ||
    (checkoutState.kind === "hidden" && listing.payment_status === "available" && listing.price > 0);
  const price = formatPrice(listing.price, listing.currency);

  return (
    <main id="main-content" className="mx-auto max-w-6xl px-4 pt-3 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-8 sm:pt-5 lg:pb-10 xl:max-w-7xl">
      <BackToBrowse key={listing.id} listingId={listing.id} />

      <article className="mt-2 grid min-w-0 items-start gap-5 text-[#193f31] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-10 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        <div className="overflow-hidden rounded-xl border border-[#deddd3] bg-[#f2f6f0] sm:rounded-2xl">
          <ListingPhotoGallery key={listing.id} urls={photos} title={listing.title} />
        </div>

        <div className="grid min-w-0 gap-5">
          <header className="grid gap-2">
            <div className="lg:flex lg:flex-wrap lg:items-center lg:gap-x-3 lg:gap-y-2">
              <p className="w-fit rounded-full bg-[#e6f0e7] px-3 py-1 text-xs font-semibold [overflow-wrap:anywhere]">{listing.category}</p>
              <ListingActions listingId={listing.id} listingTitle={listing.title} price={price} canBuy={canBuy}
                wallets={wallets} hosted={checkoutState.kind === "buy" ? (usePayPal ? "paypal" : "stripe") : null} />
            </div>
            <h1 className="text-2xl leading-tight font-bold tracking-tight [overflow-wrap:anywhere] sm:text-3xl">
              {listing.title}
            </h1>
            <p className="text-2xl font-bold">{price}</p>
            <CheckoutStatus listingId={listing.id} state={checkoutState} notice={checkout} paypal={usePayPal} />
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-[#405849]">
              <ListedTime createdAt={listing.created_at} />
              {listing.location && <p className="flex min-w-0 items-start gap-1.5 [overflow-wrap:anywhere]"><MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{listing.location}</p>}
            </div>
          </header>

          <section aria-labelledby="listing-description" className="border-t border-[#deddd3] pt-4">
            <h2 id="listing-description" className="mb-2 font-semibold">Description</h2>
            <p className="whitespace-pre-wrap leading-relaxed text-[#405849] [overflow-wrap:anywhere]">{listing.description}</p>
          </section>

          <section aria-labelledby="listing-seller" className="border-t border-[#deddd3] pt-4">
            <div className="flex items-center gap-3">
              <span aria-hidden="true" className="grid size-10 shrink-0 place-items-center rounded-full bg-[#d9e8d5] text-lg font-bold">{listing.seller_email.charAt(0).toUpperCase()}</span>
              <div className="min-w-0">
                <p className="text-sm font-semibold [overflow-wrap:anywhere]">{listing.seller_email}</p>
                <h2 id="listing-seller" className="text-sm text-muted-foreground">Seller</h2>
              </div>
            </div>
          </section>
        </div>
      </article>
    </main>
  );
}
