import Link from "next/link";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { BUYER_CHECKOUT_COOKIE } from "@/lib/checkout-session";
import { formatPrice } from "@/lib/price";
import { getBuyerCheckoutReceipt } from "@/lib/server-checkout";
import { getListing } from "@/lib/server-market";

const receiptContent = {
  pending: { title: "Payment confirmation pending", description: "Refresh this page in a moment to check your order." },
  paid: { title: "Payment confirmed", description: "Your order is recorded and the listing is marked Sold." },
  released: { title: "Checkout canceled", description: "This checkout is closed." },
};

export default async function CheckoutReceiptPage({ params }: {
  params: Promise<{ id: string; orderId: string }>;
}) {
  const { id, orderId } = await params;
  const buyerToken = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  const receipt = await getBuyerCheckoutReceipt(id, buyerToken, orderId);
  if (!receipt) notFound();

  const listing = await getListing(id);
  if (!listing) notFound();
  const { title, description } = receiptContent[receipt.status];

  return (
    <main id="main-content" className="mx-auto max-w-xl px-4 py-10 sm:px-8">
      <section className="grid gap-4 rounded-2xl border bg-card p-6 sm:p-8" aria-labelledby="receipt-status">
        <h1 id="receipt-status" className="text-2xl font-semibold">{title}</h1>
        <p className="text-muted-foreground">{description}</p>
        <div className="min-w-0 border-t pt-4">
          <p className="[overflow-wrap:anywhere]">{listing.title}</p>
          <p className="font-semibold">{formatPrice(receipt.amount_cents / 100)} USD</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {receipt.status === "pending" && (
            <form method="get">
              <Button type="submit">Refresh status</Button>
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
