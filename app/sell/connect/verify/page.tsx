import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { confirmVerification } from "../actions";
import { requireSellerOnboardingEnabled } from "../session";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Verify listing email", referrer: "no-referrer" };

export default async function VerifyListingEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[] }>;
}) {
  requireSellerOnboardingEnabled();
  const { token } = await searchParams;
  const validFormat = typeof token === "string" && /^[0-9a-f]{64}$/.test(token);

  return (
    <main id="main-content" className="mx-auto max-w-lg px-4 py-8 sm:px-8">
      <div className="grid gap-4 rounded-2xl border border-border bg-card p-5 sm:p-6">
        <h1 className="font-serif text-3xl">Verify listing email</h1>
        {validFormat ? (
          <form action={confirmVerification}>
            <input type="hidden" name="token" value={token} />
            <Button type="submit">Verify email</Button>
          </form>
        ) : (
          <Link href="/sell/connect?notice=invalid-link" className="text-sm font-semibold text-primary underline">
            Request a new link
          </Link>
        )}
      </div>
    </main>
  );
}
