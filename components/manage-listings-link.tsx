"use client";

import Link from "next/link";
import { useState } from "react";
import { ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function ManageListingsLink() {
  const [hovered, setHovered] = useState(false);

  return (
    <div className="relative">
      <Button asChild variant="ghost" className="peer w-11 border border-border bg-muted/70 px-0 text-primary [&_svg]:size-5.5 sm:[&_svg]:size-6.5 xl:w-auto xl:border-transparent xl:bg-transparent xl:px-4">
        <Link href="/sell/connect" aria-label="Manage listings"
          onPointerEnter={(event) => setHovered(event.pointerType === "mouse" || event.pointerType === "pen")}
          onPointerLeave={() => setHovered(false)}>
          <ListChecks aria-hidden="true" className="xl:hidden" />
          <span className="hidden xl:inline">Manage listings</span>
        </Link>
      </Button>
      <span aria-hidden="true" className={cn(
        "pointer-events-none absolute top-full right-0 z-40 mt-1.5 rounded-md bg-primary px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-primary-foreground peer-focus-visible:visible xl:hidden",
        hovered ? "visible" : "invisible",
      )}>
        Manage listings
      </span>
    </div>
  );
}
