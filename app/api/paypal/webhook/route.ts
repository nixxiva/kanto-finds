import { getPayPalSandboxConfig, paypalWebhookVerified, PayPalSandboxError } from "@/lib/server-paypal";
import { settlePayPalCapture } from "@/lib/server-paypal-checkout";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const config = getPayPalSandboxConfig();
  if (!config?.webhookId) return Response.json({ error: "Webhook configuration is missing." }, { status: 503 });

  const raw = await request.text();
  if (Buffer.byteLength(raw) > 256 * 1024) return Response.json({ error: "Webhook is too large." }, { status: 413 });
  let event: unknown;
  try {
    event = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Webhook is invalid." }, { status: 400 });
  }

  try {
    if (!await paypalWebhookVerified(config, request.headers, raw)) {
      return Response.json({ error: "Webhook signature verification failed." }, { status: 400 });
    }
    await settlePayPalCapture(event);
    return Response.json({ received: true });
  } catch (error) {
    console.error("PayPal webhook processing failed.", error instanceof PayPalSandboxError ? { status: error.status } : {});
    return Response.json({ error: "Webhook processing failed." }, { status: 500 });
  }
}
