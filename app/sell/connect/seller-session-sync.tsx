"use client";

import { useEffect } from "react";

export function SellerSessionSync({ expiresAt, ended }: { expiresAt?: string; ended: boolean }) {
  useEffect(() => {
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("seller-session") : null;
    if (ended) channel?.postMessage("ended");
    if (!expiresAt) {
      channel?.close();
      return;
    }

    const refresh = () => window.location.replace("/sell/connect");
    const onRestore = (event: PageTransitionEvent) => {
      if (event.persisted) refresh();
    };
    if (channel) channel.onmessage = refresh;
    window.addEventListener("pageshow", onRestore);
    const remaining = Date.parse(expiresAt) - Date.now();
    const timer = remaining > 0 ? window.setTimeout(refresh, remaining) : undefined;
    return () => {
      channel?.close();
      window.removeEventListener("pageshow", onRestore);
      window.clearTimeout(timer);
    };
  }, [expiresAt, ended]);

  return null;
}
