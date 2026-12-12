import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { supportsListingCurrency } from "@/lib/server-market";
import { paypalPaymentAvailability } from "@/lib/server-paypal";
import { stripePaymentAvailability } from "@/lib/server-stripe";
import { CreateListingForm } from "./create-listing-form";

export const metadata = { title: "Create a listing" };
export const dynamic = "force-dynamic";

export default async function CreateListingPage() {
  const supportsPesos = await supportsListingCurrency();
  const sandboxUsd = supportsPesos &&
    (paypalPaymentAvailability().sellerOnboarding || stripePaymentAvailability().sellerOnboarding);

  return (
    <main id="main-content" className="mx-auto max-w-6xl px-4 pt-3 pb-7 sm:px-8 sm:pt-5 sm:pb-10">
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-[#315646] hover:underline">
        <ArrowLeft size={17} aria-hidden="true" /> Back to browse
      </Link>
      <h1 className="mt-3 text-[1.625rem] leading-tight font-medium tracking-tight text-[#193f31] sm:text-3xl" style={{ fontFamily: "var(--font-display, Georgia)" }}>
        Create a listing
      </h1>
      <CreateListingForm supportsPesos={supportsPesos} sandboxUsd={sandboxUsd} />
    </main>
  );
}
