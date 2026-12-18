"use client";

import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";

export function ListingControls({ title, children, more }: {
  title: string;
  children: ReactNode;
  more?: ReactNode;
}) {
  const [expanded, setExpanded] = useState(false);
  const moreId = useId();

  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-2 lg:justify-end">
        {children}
        {more && (
          <Button type="button" variant="ghost" className="px-3" aria-expanded={expanded} aria-controls={moreId}
            onClick={() => setExpanded((previous) => !previous)}>
            More<span className="sr-only"> actions for {title}</span>
            <ChevronDown className={expanded ? "rotate-180" : ""} aria-hidden="true" />
          </Button>
        )}
      </div>
      {more && (
        <div id={moreId} hidden={!expanded} className="min-w-0 border-t border-border pt-3 lg:col-span-2">
          <div className="grid min-w-0 gap-3">{more}</div>
        </div>
      )}
    </>
  );
}
