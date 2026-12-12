import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import { stripePaymentAvailability } from "@/lib/server-stripe";
import { paypalPaymentAvailability } from "@/lib/server-paypal";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Kanto Finds", template: "%s | Kanto Finds" },
  description: "Browse items for sale, post a listing, or message a seller.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="sr-only z-50 rounded-lg bg-card px-4 py-2 focus:not-sr-only focus:absolute focus:left-4 focus:top-2">
          Skip to content
        </a>
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex min-h-[72px] max-w-7xl flex-wrap items-center justify-between gap-x-3 gap-y-1 px-4 py-2 sm:px-8">
            <Link href="/" className="group flex items-center gap-2.5 rounded-md font-serif text-2xl tracking-tight sm:text-3xl">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#e7ebd8] text-primary transition-colors group-hover:bg-[#e4e9c5] sm:size-10">
                <Store className="size-5" aria-hidden="true" />
              </span>
              <span>Kanto Finds</span>
            </Link>
            <nav aria-label="Seller actions" className="flex items-center gap-1 sm:gap-2">
              {(paypalPaymentAvailability().sellerOnboarding || stripePaymentAvailability().sellerOnboarding) && (
                <Button asChild variant="ghost" className="px-2 sm:px-4">
                  <Link href="/sell/connect" aria-label="Seller payments">
                    <span className="sm:hidden">Payments</span>
                    <span className="hidden sm:inline">Seller payments</span>
                  </Link>
                </Button>
              )}
              <Button asChild className="px-3 sm:px-4">
                <Link href="/create"><Plus aria-hidden="true" />Create listing</Link>
              </Button>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
