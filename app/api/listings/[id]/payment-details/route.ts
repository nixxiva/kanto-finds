import { CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import { getListingWalletDetails } from "@/lib/server-wallet-payments";
import { isWalletMethod } from "@/lib/wallet-payments";

export const dynamic = "force-dynamic";

const headers = { "Cache-Control": "no-store" };

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const method = new URL(request.url).searchParams.get("method");
  if (!CHECKOUT_ID_PATTERN.test(id) || !isWalletMethod(method)) {
    return Response.json({ error: "Invalid listing or payment method." }, { status: 400, headers });
  }

  try {
    const details = await getListingWalletDetails(id, method);
    if (!details) return Response.json({ error: "This payment method is unavailable." }, { status: 404, headers });
    return Response.json(details, { headers });
  } catch {
    return Response.json({ error: "Could not load payment details. Try again." }, { status: 503, headers });
  }
}
