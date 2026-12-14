import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { BUYER_CHECKOUT_COOKIE } from "@/lib/checkout-session";
import { formatPrice } from "@/lib/price";
import { getBuyerCheckoutReceipt } from "@/lib/server-checkout";
import { getListing } from "@/lib/server-market";
import { paypalPaymentAvailability } from "@/lib/server-paypal";
import { completePayPalPayment, refreshPayPalPayment } from "../../checkout-actions";

const receiptContent = {
  pending: { title: "Payment confirmation pending", description: "Refresh this page in a moment to check your order." },
  paid: { title: "Payment confirmed", description: "Your order is recorded and the listing is marked Sold." },
  released: { title: "Checkout closed", description: "This order was canceled or declined. No payment was recorded." },
};

const paypalNotices: Record<string, string> = {
  "confirmation-pending": "PayPal confirmation is pending. Select Refresh status in a moment.",
  "try-again": "Checkout couldn’t finish. Try again in a moment.",
  "needs-review": "This checkout needs review. Check its status before starting a new order.",
  "in-progress": "PayPal is still processing this checkout.",
  unavailable: "This checkout is unavailable.",
};

export default async function CheckoutReceiptPage({ params, searchParams }: {
  params: Promise<{ id: string; orderId: string }>;
  searchParams: Promise<{ checkout?: string }>;
}) {
  const { id, orderId } = await params;
  const buyerToken = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  const paypalAvailable = paypalPaymentAvailability().checkout;
  const receipt = await getBuyerCheckoutReceipt(id, buyerToken, orderId, paypalAvailable);
  if (!receipt) notFound();

  const listing = await getListing(id);
  if (!listing) notFound();
  const { title, description } = receiptContent[receipt.status];
  const pendingPayPal = paypalAvailable && receipt.provider === "paypal" && receipt.status === "pending";
  const { checkout } = await searchParams;
  const notice = pendingPayPal && typeof checkout === "string" && Object.hasOwn(paypalNotices, checkout)
    ? paypalNotices[checkout] : undefined;

  return (
    <main id="main-content" className="mx-auto max-w-xl px-4 py-10 sm:px-8">
      <section className="grid gap-4 rounded-2xl border bg-card p-6 sm:p-8" aria-labelledby="receipt-status">
        <h1 id="receipt-status" className="text-2xl font-semibold">{title}</h1>
        <p className="text-muted-foreground">
          {pendingPayPal ? "Complete your PayPal sandbox purchase once. Use Refresh status to check it without sending another payment." : description}
        </p>
        {notice && <p role="status" className="text-muted-foreground">{notice}</p>}
        <div className="min-w-0 border-t pt-4">
          <p className="[overflow-wrap:anywhere]">{listing.title}</p>
          <p className="font-semibold">{formatPrice(receipt.amount_cents / 100)} USD</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {pendingPayPal && (
            <form action={completePayPalPayment}>
              <input type="hidden" name="listing" value={id} />
              <input type="hidden" name="order" value={orderId} />
              <Button type="submit">Complete sandbox payment</Button>
            </form>
          )}
          {receipt.status === "pending" && (
            <form action={pendingPayPal ? refreshPayPalPayment : undefined}>
              {pendingPayPal && (
                <>
                  <input type="hidden" name="listing" value={id} />
                  <input type="hidden" name="order" value={orderId} />
                </>
              )}
              <Button type="submit" variant={pendingPayPal ? "outline" : "default"}>Refresh status</Button>
            </form>
          )}
          <Button asChild variant="outline">
            <Link href={`/item/${listing.id}`}>View listing</Link>
          </Button>
        </div>
      </section>
    </main>
  );
}
