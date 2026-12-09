import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { CreateListingForm } from "./create-listing-form";

export const metadata = { title: "Create a listing" };

export default function CreateListingPage() {
  return (
    <main id="main-content" className="mx-auto max-w-6xl px-4 py-7 sm:px-8 sm:py-10">
      <Link href="/" className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-[#315646] hover:underline">
        <ArrowLeft size={17} aria-hidden="true" /> Back to browse
      </Link>
      <h1 className="mt-3 text-4xl font-medium tracking-tight text-[#193f31] sm:text-5xl" style={{ fontFamily: "var(--font-display, Georgia)" }}>
        Create a listing
      </h1>
      <CreateListingForm />
    </main>
  );
}
