import Link from "next/link";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, MapPin } from "lucide-react";
import { ListedTime } from "@/components/listed-time";
import { getListing, getListingPhotoUrls } from "@/lib/server-market";
import { ListingPhotoGallery } from "@/components/listing-photo-gallery";
import { formatPrice } from "@/lib/price";
import { BUYER_CHECKOUT_COOKIE } from "@/lib/checkout-session";
import { getBuyerCheckoutReceipt, getListingCheckoutState } from "@/lib/server-checkout";
import { getPayPalCheckoutState } from "@/lib/server-paypal-checkout";
import { CheckoutControls } from "./checkout-controls";
import { MessageSellerForm } from "./message-seller-form";

export const dynamic = "force-dynamic";

export default async function ListingPage({ params, searchParams }: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ checkout?: string | string[] }>;
}) {
  const { id } = await params;
  const listing = await getListing(id);
  if (!listing) notFound();
  const buyerToken = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  const { checkout } = await searchParams;
  if (checkout === "payment-return") {
    const receipt = await getBuyerCheckoutReceipt(listing.id, buyerToken);
    if (receipt) redirect(`/item/${listing.id}/checkout/${receipt.id}`);
  }

  const [photos, paypalState] = await Promise.all([
    getListingPhotoUrls(listing),
    getPayPalCheckoutState(listing.id, buyerToken),
  ]);
  const usePayPal = paypalState.kind !== "hidden";
  const checkoutState = listing.payment_status === "sold"
    ? { kind: "sold" as const }
    : usePayPal ? paypalState : await getListingCheckoutState(listing.id, buyerToken);

  return (
    <main id="main-content" className="mx-auto max-w-6xl px-4 pt-3 pb-7 sm:px-8 sm:pt-5 sm:pb-10">
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-[#315646] hover:underline">
        <ArrowLeft size={17} aria-hidden="true" /> Back to browse
      </Link>

      <article className="mt-3 grid min-w-0 items-start gap-6 text-[#193f31] lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] lg:gap-10">
        <div className="overflow-hidden rounded-2xl border border-[#deddd3] bg-[#f2f6f0]">
          <ListingPhotoGallery key={listing.id} urls={photos} title={listing.title} />
        </div>

        <div className="grid min-w-0 gap-6">
          <header className="grid gap-3">
            <p className="w-fit rounded-full bg-[#e6f0e7] px-3 py-1 text-sm font-semibold [overflow-wrap:anywhere]">{listing.category}</p>
            <h1 className="text-2xl leading-tight font-medium tracking-tight [overflow-wrap:anywhere] sm:text-[1.75rem]" style={{ fontFamily: "var(--font-display, Georgia)" }}>
              {listing.title}
            </h1>
            <p className="text-2xl font-semibold">{formatPrice(listing.price, listing.currency)}</p>
            <CheckoutControls listingId={listing.id} state={checkoutState} notice={checkout} paypal={usePayPal} />
            <ListedTime createdAt={listing.created_at} />
            {listing.location && <p className="flex items-start gap-2 text-sm [overflow-wrap:anywhere]"><MapPin size={16} aria-hidden="true" className="mt-0.5 shrink-0" />{listing.location}</p>}
          </header>

          <section aria-labelledby="listing-description" className="border-t border-[#deddd3] pt-5">
            <h2 id="listing-description" className="mb-2 text-lg font-semibold">Description</h2>
            <p className="whitespace-pre-wrap leading-relaxed text-[#405849] [overflow-wrap:anywhere]">{listing.description}</p>
          </section>

          <section aria-labelledby="listing-seller" className="border-t border-[#deddd3] pt-5">
            <h2 id="listing-seller" className="mb-2 text-lg font-semibold">Seller email</h2>
            <p className="text-[#405849] [overflow-wrap:anywhere]">{listing.seller_email}</p>
            {listing.price > 0 && checkoutState.kind === "hidden" && listing.payment_status !== "reserved" && (
              <p className="mt-3 text-sm text-[#405849]">Message the seller to ask if they accept GCash or Maya and arrange payment directly.</p>
            )}
          </section>

          <MessageSellerForm listingId={listing.id} />
        </div>
      </article>
    </main>
  );
}
