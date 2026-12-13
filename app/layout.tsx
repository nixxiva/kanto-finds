import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Kanto Finds", template: "%s | Kanto Finds" },
  description: "Buy and sell preloved items on Kanto Finds.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <a href="#main-content" className="sr-only z-50 rounded-lg bg-card px-4 py-2 focus:not-sr-only focus:absolute focus:left-4 focus:top-2">
          Skip to content
        </a>
        <header className="border-b border-border bg-card">
          <div className="mx-auto grid max-w-7xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 px-4 pt-2 sm:flex sm:min-h-[72px] sm:gap-6 sm:px-8 sm:py-2">
            <Link href="/" className="group flex min-h-11 w-fit items-center gap-2 rounded-md text-xl leading-none font-bold tracking-tight sm:gap-2.5 sm:text-2xl">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#e7ebd8] text-primary transition-colors group-hover:bg-[#e4e9c5] sm:size-10">
                <Store className="size-5" aria-hidden="true" />
              </span>
              <span className="whitespace-nowrap">Kanto Finds</span>
            </Link>
            <nav aria-label="Main navigation" className="order-last col-span-2 flex items-center gap-1 border-t border-border sm:order-0 sm:ml-auto sm:gap-2 sm:border-0">
              <Button asChild variant="ghost" className="px-3 sm:px-4">
                <Link href="/">Browse</Link>
              </Button>
              <Button asChild variant="ghost" className="px-3 sm:px-4">
                <Link href="/sell/connect">Manage listings</Link>
              </Button>
            </nav>
            <Button asChild className="gap-1.5 px-3 sm:gap-2 sm:px-4">
              <Link href="/create"><Plus aria-hidden="true" />Create listing</Link>
            </Button>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
