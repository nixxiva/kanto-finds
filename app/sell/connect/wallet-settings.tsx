import { Button } from "@/components/ui/button";
import { ACCEPTED_PHOTO_TYPES } from "@/lib/market";
import { MAX_WALLET_QR_BYTES, WALLET_LABELS, WALLET_METHODS, type WalletMethod } from "@/lib/wallet-payments";
import { updateWalletPayment } from "./actions";

const inputClass = "min-h-11 w-full min-w-0 rounded-lg border border-border bg-card px-3 py-2";

export function WalletSettings({ listingId, settings, canSave }: {
  listingId: string;
  settings: { method: WalletMethod; accountNumber: string }[];
  canSave: boolean;
}) {
  return (
    <details className="rounded-xl border border-border bg-background px-3">
      <summary className="cursor-pointer py-3 text-sm font-semibold">
        GCash and Maya settings
      </summary>
      <div className="grid gap-3 pb-3">
        {canSave && (
          <p className="text-sm text-muted-foreground">
            Buyers who choose a wallet can see its account number and QR code. Use your wallet’s receive QR code and matching mobile number.
          </p>
        )}
        {WALLET_METHODS.map((method) => {
          const setting = settings.find((item) => item.method === method);
          if (!canSave && !setting) return null;
          return (
            <section key={method} aria-label={WALLET_LABELS[method]} className="grid gap-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center justify-between gap-1 text-sm">
                <h3 className="font-semibold">{WALLET_LABELS[method]}</h3>
                {setting && <span className="text-muted-foreground">Details saved</span>}
              </div>
              {canSave && (
                <form action={updateWalletPayment} className="grid gap-2">
                  <input type="hidden" name="listing" value={listingId} />
                  <input type="hidden" name="method" value={method} />
                  <input type="hidden" name="operation" value="save" />
                  <label className="grid gap-1 text-sm">
                    Wallet account number
                    <input type="tel" inputMode="tel" name="account-number" defaultValue={setting?.accountNumber}
                      placeholder="09XXXXXXXXX" maxLength={20} required className={inputClass} />
                  </label>
                  <label className="grid gap-1 text-sm">
                    {setting ? "Upload a replacement QR code" : "Upload your receive QR code"}
                    <input type="file" name="qr" accept={ACCEPTED_PHOTO_TYPES.join(",")} required
                      className={`${inputClass} text-sm file:mr-2 file:font-semibold`} />
                    <span className="text-xs text-muted-foreground">JPEG, PNG, or WebP. Up to {MAX_WALLET_QR_BYTES / 1024} KB.</span>
                  </label>
                  <Button type="submit" className="justify-self-start">{setting ? "Update details" : "Save details"}</Button>
                </form>
              )}
              {setting && (
                <form action={updateWalletPayment}>
                  <input type="hidden" name="listing" value={listingId} />
                  <input type="hidden" name="method" value={method} />
                  <input type="hidden" name="operation" value="remove" />
                  <Button type="submit" variant="outline">Remove {WALLET_LABELS[method]}</Button>
                </form>
              )}
            </section>
          );
        })}
      </div>
    </details>
  );
}
