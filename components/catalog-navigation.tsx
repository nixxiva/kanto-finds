"use client";

import { useLayoutEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";

type CatalogVisit = { listingId: string; href: string; scrollY: number };

// Hand off only the current tab's navigation. Shared item links open independently.
let opening: CatalogVisit | undefined;
let returning: CatalogVisit | undefined;

export function ListingLink({ listingId, children }: { listingId: string; children: ReactNode }) {
  return (
    <Link
      href={`/item/${listingId}`}
      className="group block h-full overflow-hidden rounded-xl border border-border bg-card shadow-sm transition-shadow hover:shadow-md"
      onNavigate={() => {
        opening = { listingId, href: `/${window.location.search}`, scrollY: window.scrollY };
      }}
    >
      {children}
    </Link>
  );
}

export function BackToBrowse({ listingId }: { listingId: string }) {
  const [visit] = useState(() => opening?.listingId === listingId ? opening : undefined);
  useLayoutEffect(() => {
    opening = undefined;
  }, []);

  return (
    <Link
      href={visit?.href ?? "/"}
      scroll={!visit}
      onNavigate={() => { returning = visit; }}
      className="inline-flex min-h-11 items-center gap-2 rounded-md text-sm font-semibold text-[#315646] hover:underline"
    >
      <ArrowLeft size={17} aria-hidden="true" /> Back to browse
    </Link>
  );
}

export function CatalogScroll() {
  useLayoutEffect(() => {
    const visit = returning;
    returning = undefined;
    if (visit?.href === `/${window.location.search}`) window.scrollTo(0, visit.scrollY);
  }, []);
  return null;
}
