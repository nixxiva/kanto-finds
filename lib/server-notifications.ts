import "server-only";

import type { SavedListingMessage } from "@/lib/server-market";

type Notification = {
  audience: "seller" | "buyer";
  email: string;
  subject: string;
  text: string;
  replyTo?: string;
};

export function getMarketplaceOrigin(): URL | null {
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = process.env.MARKETPLACE_ORIGIN || (vercelHost && `https://${vercelHost}`) ||
    (process.env.NODE_ENV === "development" ? "http://localhost:3000" : undefined);
  if (!origin) return null;
  try {
    const url = new URL(origin);
    return url.protocol === "https:" || url.protocol === "http:" ? url : null;
  } catch {
    return null;
  }
}

export function getBrevoSender() {
  const apiKey = process.env.BREVO_API_KEY;
  const sender = process.env.BREVO_SENDER_EMAIL;
  return apiKey && sender ? { apiKey, sender } : null;
}

export function sendBrevoEmail(
  config: NonNullable<ReturnType<typeof getBrevoSender>>,
  email: Omit<Notification, "audience">,
) {
  return fetch("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": config.apiKey },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    body: JSON.stringify({
      sender: { email: config.sender, name: "Kanto Finds" },
      to: [{ email: email.email }],
      subject: email.subject,
      textContent: email.text,
      replyTo: email.replyTo ? { email: email.replyTo } : undefined,
    }),
  });
}

export async function notifyAboutSavedMessage(saved: SavedListingMessage): Promise<void> {
  if (!process.env.BREVO_API_KEY && !process.env.BREVO_SENDER_EMAIL) return;
  const config = getBrevoSender();
  const origin = getMarketplaceOrigin();
  if (!config || !origin) {
    console.warn("Kanto Finds email configuration is incomplete.");
    return;
  }
  const link = new URL(`/item/${saved.listing_id}`, origin).href;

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
      const response = await sendBrevoEmail(config, notification);
      if (!response.ok) {
        console.warn(`Brevo rejected the ${notification.audience} email (HTTP ${response.status}).`);
      }
    } catch {
      console.warn(`The ${notification.audience} email request could not be completed.`);
    }
  }));
}
