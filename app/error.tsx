"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main id="main-content" className="mx-auto max-w-xl px-4 py-16 text-center">
      <h1 className="font-serif text-3xl">This page couldn’t load</h1>
      <p className="mt-3 text-sm text-muted-foreground">Try again in a moment or go back to the marketplace.</p>
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        <Button onClick={reset}>Try again</Button>
        <Button asChild variant="outline"><Link href="/">Marketplace</Link></Button>
      </div>
    </main>
  );
}
