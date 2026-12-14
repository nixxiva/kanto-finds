import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { getEditablePhotos, getListing } from "@/lib/server-market";
import { CONNECT_PAGE, getSellerSession } from "../../session";
import { SellerSessionSync } from "../../seller-session-sync";
import { EditListingForm } from "./edit-listing-form";

export const metadata = { title: "Edit listing", robots: { index: false } };

export default async function EditListingPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSellerSession();
  if (!session) redirect(`${CONNECT_PAGE}?notice=verify-first`);

  const { id } = await params;
  const listing = await getListing(id);
  if (!listing || listing.payment_status !== "available" ||
      listing.seller_email.trim().toLowerCase() !== session.normalized_email) {
    redirect(`${CONNECT_PAGE}?notice=edit-unavailable`);
  }

  return (
    <main id="main-content" className="mx-auto max-w-2xl px-4 pt-3 pb-8 sm:px-8 sm:pt-5">
      <SellerSessionSync expiresAt={session.session_expires_at} ended={false} />
      <Link href={CONNECT_PAGE} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold hover:underline">
        <ArrowLeft size={17} aria-hidden="true" /> Manage listings
      </Link>
      <h1 className="my-4 text-2xl font-bold tracking-tight sm:text-3xl">Edit listing</h1>
      <EditListingForm key={listing.id} listing={listing} photos={await getEditablePhotos(listing)} />
    </main>
  );
}
