import { after } from "next/server";
import { MarketInputError, sendListingMessage } from "@/lib/server-market";
import { notifyAboutSavedMessage } from "@/lib/server-notifications";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Submit a valid message." }, { status: 400 });
  }

  try {
    const { id } = await params;
    const saved = await sendListingMessage(id, body);
    after(() => notifyAboutSavedMessage(saved));
    return Response.json({ id: saved.id }, { status: 201 });
  } catch (error) {
    if (error instanceof MarketInputError) {
      return Response.json({ error: error.message }, { status: error.status });
    }
    return Response.json({ error: "Could not save your message. Please try again." }, { status: 500 });
  }
}
