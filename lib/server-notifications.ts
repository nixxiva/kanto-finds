import "server-only";

import type { SavedListingMessage } from "@/lib/server-market";

type Notification = {
  audience: "seller" | "buyer";
  email: string;
  subject: string;
  text: string;
  replyTo?: string;
};

function listingLink(id: string): string | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = process.env.MARKETPLACE_ORIGIN || (vercelHost && `https://${vercelHost}`) ||
    (process.env.NODE_ENV === "development" ? "http://localhost:3000" : undefined);
  if (!origin) return null;
  try {
    const url = new URL(`/item/${id}`, origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

export async function notifyAboutSavedMessage(saved: SavedListingMessage): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_SENDER_EMAIL;
  if (!apiKey && !sender) return;
  const link = listingLink(saved.listing_id);
  if (!apiKey || !sender || !link) {
    console.warn("Kanto Finds email configuration is incomplete.");
    return;
  }

  const notifications: Notification[] = [
    {
      audience: "seller",
      email: saved.seller_email,
      subject: "New buyer message on Kanto Finds",
      text: `A buyer asked about ${saved.listingTitle}.\n\n${saved.message}\n\nView listing: ${link}\nReply to this email to contact the buyer.`,
      replyTo: saved.buyer_email,
    },
    {
      audience: "buyer",
      email: saved.buyer_email,
      subject: "Your Kanto Finds message was saved",
      text: `We saved your message about this listing: ${link}\n\nThe seller can reply to you by email.`,
    },
  ];

  await Promise.all(notifications.map(async (notification) => {
    try {
      const response = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "Content-Type": "application/json", "api-key": apiKey },
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
        body: JSON.stringify({
          sender: { email: sender, name: "Kanto Finds" },
          to: [{ email: notification.email }],
          subject: notification.subject,
          textContent: notification.text,
          replyTo: notification.replyTo ? { email: notification.replyTo } : undefined,
        }),
      });
      if (!response.ok) {
        console.warn(`Brevo rejected the ${notification.audience} email (HTTP ${response.status}).`);
      }
    } catch {
      console.warn(`The ${notification.audience} email request could not be completed.`);
    }
  }));
}
