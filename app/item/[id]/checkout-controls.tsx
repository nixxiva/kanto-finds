import { Button } from "@/components/ui/button";
import type { getListingCheckoutState } from "@/lib/server-checkout";
import type { WalletMethod } from "@/lib/wallet-payments";
import { buyListing, cancelCheckout, checkCheckoutAvailability } from "./checkout-actions";
import { PaymentPicker } from "./payment-picker";
import { MessageSellerDialog } from "./message-seller-form";

type CheckoutState = Awaited<ReturnType<typeof getListingCheckoutState>>;

const notices: Record<string, string> = {
  back: "Resume your checkout or cancel it to release this listing.",
  "retry-browser": "Your checkout session expired. Try Buy Now again.",
  "checkout-changed": "This checkout has changed. Use the current options below.",
  unavailable: "Checkout is unavailable for this listing.",
  "in-progress": "Checkout in progress.",
  "confirmation-pending": "Payment confirmation is pending.",
  "try-again": "Checkout couldn’t finish. Try again in a moment.",
  "owner-only": "Use the browser that started this checkout.",
  "needs-review": "This checkout needs review before the listing can be released.",
  released: "Checkout canceled. The listing is available again.",
};

function getNotice(code: string | undefined, state: CheckoutState["kind"]) {
  if (code === "back" && state !== "resume") return undefined;
  if (code === "released" && state !== "buy") return undefined;
  return code && Object.hasOwn(notices, code) ? notices[code] : undefined;
}

function CheckoutForm({ listingId, orderId, action, label, paypal, primary = false }: {
  listingId: string;
  orderId?: string;
  action: (form: FormData) => Promise<void>;
  label: string;
  paypal: boolean;
  primary?: boolean;
}) {
  return (
    <form action={action}>
      <input type="hidden" name="listing" value={listingId} />
      {paypal && <input type="hidden" name="provider" value="paypal" />}
      {orderId && <input type="hidden" name="order" value={orderId} />}
      <Button type="submit" variant={primary ? "default" : "outline"}>{label}</Button>
    </form>
  );
}

export function CheckoutStatus({ listingId, state, notice, paypal }: {
  listingId: string;
  state: CheckoutState;
  notice?: string | string[];
  paypal: boolean;
}) {
  const code = typeof notice === "string" ? notice : undefined;
  const message = getNotice(code, state.kind);

  return (
    <>
      {message && <p role="status" className="mt-3 text-sm text-muted-foreground">{message}</p>}
      {(state.kind === "sold" || state.kind === "busy" || state.kind === "resume") && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {state.kind === "sold" && <span className="rounded-full bg-muted px-3 py-1 text-sm font-semibold">Sold</span>}
          {state.kind === "busy" && (
            <>
              {code !== "in-progress" && <p className="text-sm font-medium">Checkout in progress</p>}
              <CheckoutForm listingId={listingId} action={checkCheckoutAvailability} label="Check availability" paypal={paypal} />
            </>
          )}
          {state.kind === "resume" && (
            <>
              <CheckoutForm listingId={listingId} orderId={state.orderId} action={buyListing} label="Resume checkout" paypal={paypal} primary />
              <CheckoutForm listingId={listingId} orderId={state.orderId} action={cancelCheckout} label="Cancel checkout" paypal={paypal} />
            </>
          )}
        </div>
      )}
    </>
  );
}

export function ListingActions({ listingId, listingTitle, price, canBuy, wallets, hosted }: {
  listingId: string;
  listingTitle: string;
  price: string;
  canBuy: boolean;
  wallets: WalletMethod[];
  hosted: "paypal" | "stripe" | null;
}) {
  return (
    <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-card px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] shadow-[0_-4px_18px_#193f3112] lg:static lg:ml-auto lg:max-w-full lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none">
      <div className={`mx-auto grid max-w-md gap-2 lg:mx-0 lg:w-max lg:max-w-full ${canBuy ? "grid-cols-2" : "grid-cols-1"}`}>
        {canBuy && <PaymentPicker listingId={listingId} price={price} wallets={wallets} hosted={hosted} />}
        <MessageSellerDialog key={listingId} listingId={listingId} listingTitle={listingTitle} />
      </div>
    </div>
  );
}
