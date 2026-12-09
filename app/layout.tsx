import type { Metadata } from "next";
import Link from "next/link";
import { Plus, Store } from "lucide-react";
import { Button } from "@/components/ui/button";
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
          <div className="mx-auto flex min-h-[72px] max-w-7xl items-center justify-between gap-3 px-4 sm:px-8">
            <Link href="/" className="group flex items-center gap-2.5 rounded-md font-serif text-2xl tracking-tight sm:text-3xl">
              <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#e7ebd8] text-primary transition-colors group-hover:bg-[#e4e9c5] sm:size-10">
                <Store className="size-5" aria-hidden="true" />
              </span>
              <span>Kanto Finds</span>
            </Link>
            <Button asChild className="px-3 sm:px-4">
              <Link href="/create"><Plus aria-hidden="true" />Create listing</Link>
            </Button>
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
