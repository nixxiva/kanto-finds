"use client";

import { useRef, useState } from "react";
import { CreditCard, Smartphone, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { formatPrice } from "@/lib/price";
import { WALLET_LABELS, WALLET_METHODS, type WalletDetails, type WalletMethod } from "@/lib/wallet-payments";
import { buyListing } from "./checkout-actions";

type WalletChoice =
  | { method: WalletMethod; status: "loading" | "unavailable" | "error" | "changed" }
  | { method: WalletMethod; status: "ready"; details: WalletDetails };

export function PaymentPicker({ listingId, price, wallets, hosted }: {
  listingId: string;
  price: string;
  wallets: WalletMethod[];
  hosted: "paypal" | "stripe" | null;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const request = useRef<AbortController | null>(null);
  const [choice, setChoice] = useState<WalletChoice | null>(null);

  function resetChoice() {
    request.current?.abort();
    setChoice(null);
  }

  async function selectWallet(method: WalletMethod) {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setChoice({ method, status: "loading" });

    try {
      const response = await fetch(`/api/listings/${listingId}/payment-details?method=${method}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 404) {
        setChoice({ method, status: "unavailable" });
        return;
      }
      if (!response.ok) throw new Error("Could not load payment details.");
      const details: WalletDetails = await response.json();
      if (controller.signal.aborted) return;
      if (formatPrice(details.price, "PHP") !== price) {
        setChoice({ method, status: "changed" });
        return;
      }
      setChoice({ method, status: "ready", details });
    } catch {
      if (!controller.signal.aborted) setChoice({ method, status: "error" });
    }
  }

  return (
    <>
      <Button type="button" aria-haspopup="dialog" className="min-h-12 w-full gap-1.5 px-2 lg:px-3" onClick={() => dialog.current?.showModal()}>
        <CreditCard aria-hidden="true" /> Buy Now
      </Button>
      <dialog
        ref={dialog}
        aria-labelledby="payment-title"
        onClose={resetChoice}
        className="fixed inset-x-0 top-auto bottom-0 z-50 m-0 max-h-[90dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-border bg-card px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] text-foreground shadow-2xl backdrop:bg-black/45 sm:inset-0 sm:m-auto sm:h-fit sm:w-[min(32rem,calc(100%-2rem))] sm:rounded-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <h2 id="payment-title" className="text-xl font-bold tracking-tight">Choose a payment method</h2>
          <Button type="button" variant="ghost" aria-label="Close payment options" className="size-11 px-0" onClick={() => dialog.current?.close()}>
            <X aria-hidden="true" />
          </Button>
        </div>
        <p className="mb-4 font-semibold">{price}</p>
        <div className="grid gap-2">
          {WALLET_METHODS.map((method) => (
            <Button key={method} type="button" variant="outline" disabled={!wallets.includes(method)}
              aria-pressed={choice?.method === method}
              className="justify-start aria-pressed:border-primary aria-pressed:bg-muted"
              onClick={() => selectWallet(method)}>
              <Smartphone aria-hidden="true" /> {WALLET_LABELS[method]}
              {!wallets.includes(method) && <span className="ml-auto text-xs">Unavailable</span>}
            </Button>
          ))}
          <form action={buyListing}>
            <input type="hidden" name="listing" value={listingId} />
            <input type="hidden" name="provider" value="paypal" />
            <Button type="submit" variant="outline" disabled={hosted !== "paypal"} className="w-full justify-start">
              <CreditCard aria-hidden="true" /> PayPal Sandbox
              <span className="ml-auto text-xs">{hosted === "paypal" ? "Test payment" : "Unavailable"}</span>
            </Button>
          </form>
          {hosted === "stripe" && (
            <form action={buyListing}>
              <input type="hidden" name="listing" value={listingId} />
              <Button type="submit" variant="outline" className="w-full justify-start">
                <CreditCard aria-hidden="true" /> Stripe <span className="ml-auto text-xs">Test payment</span>
              </Button>
            </form>
          )}
        </div>
        {choice?.status === "loading" && <p className="mt-4 text-sm" role="status">Loading payment details…</p>}
        {choice?.status === "changed" && <p className="mt-4 text-sm" role="alert">The price changed. Refresh this listing before paying.</p>}
        {choice?.status === "unavailable" && <p className="mt-4 text-sm" role="status">This payment option is no longer available.</p>}
        {choice?.status === "error" && <p className="mt-4 text-sm" role="alert">Couldn’t load the payment details. Select the method again to retry.</p>}
        {choice?.status === "ready" && (
          <section className="mt-4 rounded-xl border border-border p-4" aria-labelledby="wallet-details-title">
            <h3 id="wallet-details-title" className="font-semibold">Pay with {WALLET_LABELS[choice.method]}</h3>
            <p className="mt-1 text-sm text-muted-foreground">Open your wallet app to scan the QR or enter the seller’s account number.</p>
            <img src={choice.details.qrSrc} alt={`${WALLET_LABELS[choice.method]} payment QR code`} className="mx-auto mt-3 size-40 rounded-lg bg-white object-contain" />
            <a href={choice.details.qrSrc} download={`${choice.method}-payment-qr`} className="mt-2 flex min-h-11 items-center justify-center text-sm font-semibold underline">Download QR code</a>
            <p className="mt-1 text-sm">Account number <span className="ml-1 font-semibold tabular-nums">{choice.details.accountNumber}</span></p>
            <p className="mt-2 text-sm text-muted-foreground">Confirm the recipient and amount in your wallet. The seller checks your payment and marks the listing Sold. The item stays available until then.</p>
          </section>
        )}
      </dialog>
    </>
  );
}
