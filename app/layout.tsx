import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Store } from "lucide-react";
import { ManageListingsLink } from "@/components/manage-listings-link";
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
          <div className="mx-auto flex max-w-7xl items-center gap-2 px-3 py-2 sm:min-h-[72px] sm:gap-6 sm:px-8">
            <Link href="/" className="group flex min-h-11 min-w-0 items-center gap-1.5 rounded-md text-lg leading-none font-bold tracking-tight min-[360px]:gap-2 min-[360px]:text-xl sm:gap-2.5 sm:text-2xl">
              <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-[#e7ebd8] text-primary transition-colors group-hover:bg-[#e4e9c5] min-[360px]:size-9 sm:size-10">
                <Store className="size-5" aria-hidden="true" />
              </span>
              <span className="truncate">Kanto Finds</span>
            </Link>
            <nav aria-label="Seller actions" className="ml-auto flex shrink-0 items-center gap-1 sm:gap-2">
              <ManageListingsLink />
              <Button asChild className="gap-1 px-2 text-base whitespace-nowrap [&_svg]:size-5 min-[360px]:px-3 min-[360px]:text-lg sm:gap-2 sm:px-4 sm:[&_svg]:size-5.5 xl:text-sm xl:[&_svg]:size-4">
                <Link href="/create"><Plus aria-hidden="true" />Create</Link>
              </Button>
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
