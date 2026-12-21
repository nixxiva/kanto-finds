import "server-only";

const SANDBOX_ORIGIN = "https://api-m.sandbox.paypal.com";
const SANDBOX_CERTIFICATE_ORIGINS = new Set([SANDBOX_ORIGIN, "https://api.sandbox.paypal.com"]);
const MERCHANT_ID = /^[2-9A-HJ-NP-Z]{13}$/;
const REQUEST_TIMEOUT_MS = 10_000;

export type PayPalSandboxConfig = {
  clientId: string;
  clientSecret: string;
  partnerMerchantId: string;
  attributionId: string;
  webhookId: string | null;
};

type PayPalRequestOptions = {
  method?: "GET" | "POST";
  body?: unknown;
  rawBody?: string;
  requestId?: string;
  sellerId?: string;
};

export class PayPalSandboxError extends Error {
  constructor(
    public readonly status: number,
    public readonly code?: string,
    public readonly issues: readonly string[] = [],
  ) {
    super(`PayPal sandbox request failed (${status}).`);
    this.name = "PayPalSandboxError";
  }
}

export function getPayPalSandboxConfig(): PayPalSandboxConfig | null {
  const clientId = process.env.PAYPAL_SANDBOX_CLIENT_ID?.trim();
  const clientSecret = process.env.PAYPAL_SANDBOX_CLIENT_SECRET?.trim();
  const partnerMerchantId = process.env.PAYPAL_PARTNER_MERCHANT_ID?.trim();
  const attributionId = process.env.PAYPAL_PARTNER_ATTRIBUTION_ID?.trim();
  const webhookId = process.env.PAYPAL_SANDBOX_WEBHOOK_ID?.trim();

  if (!clientId || !/^[A-Za-z0-9_-]{1,256}$/.test(clientId) ||
      !clientSecret || !/^[A-Za-z0-9_-]{1,256}$/.test(clientSecret) ||
      !partnerMerchantId || !MERCHANT_ID.test(partnerMerchantId) ||
      !attributionId || !/^[A-Za-z0-9_-]{1,128}$/.test(attributionId)) return null;

  return {
    clientId, clientSecret, partnerMerchantId, attributionId,
    webhookId: webhookId && /^[A-Za-z0-9]{1,64}$/.test(webhookId) ? webhookId : null,
  };
}

export function paypalPaymentAvailability() {
  const config = process.env.MARKETPLACE_PAYPAL_ENABLED === "true" ? getPayPalSandboxConfig() : null;
  return { sellerOnboarding: config !== null, checkout: Boolean(config?.webhookId) };
}

function safeErrorCode(value: unknown) {
  return typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,79}$/.test(value) ? value : undefined;
}

type ErrorResponse = { name?: unknown; error?: unknown; details?: { issue?: unknown }[] };

async function fetchSandbox<T>(url: URL, init: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(url, {
      ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    throw new PayPalSandboxError(503, "SANDBOX_UNREACHABLE");
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = body as ErrorResponse | null;
    const issues = Array.isArray(error?.details)
      ? error.details.slice(0, 10).map(detail => safeErrorCode(detail?.issue)).filter(issue => issue !== undefined)
      : [];
    throw new PayPalSandboxError(response.status, safeErrorCode(error?.name) ?? safeErrorCode(error?.error), issues);
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new PayPalSandboxError(502, "INVALID_SANDBOX_RESPONSE");
  }
  return body as T;
}

let cachedToken: { clientId: string; clientSecret: string; value: string; validUntil: number } | null = null;

async function takeAccessToken(config: PayPalSandboxConfig) {
  if (cachedToken?.clientId === config.clientId && cachedToken.clientSecret === config.clientSecret &&
      cachedToken.validUntil > Date.now()) return cachedToken.value;

  const token = await fetchSandbox<{ access_token?: unknown; expires_in?: unknown }>(
    new URL("/v1/oauth2/token", SANDBOX_ORIGIN), {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${config.clientId}:${config.clientSecret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    },
  );
  if (typeof token.access_token !== "string" || !/^[\x21-\x7e]{1,2048}$/.test(token.access_token)) {
    throw new PayPalSandboxError(502, "INVALID_SANDBOX_TOKEN");
  }
  if (typeof token.expires_in === "number" && Number.isFinite(token.expires_in) && token.expires_in > 60) {
    cachedToken = {
      clientId: config.clientId, clientSecret: config.clientSecret, value: token.access_token,
      validUntil: Date.now() + (token.expires_in - 60) * 1000,
    };
  }
  return token.access_token;
}

export async function paypalRequest<T>(
  config: PayPalSandboxConfig, path: string, options: PayPalRequestOptions = {},
): Promise<T> {
  const { method = "GET", sellerId, requestId, body, rawBody } = options;
  if (!/^\/v[12]\/[A-Za-z0-9_/-]+(?:\?[^#\s]*)?$/.test(path) ||
      (sellerId !== undefined && !MERCHANT_ID.test(sellerId)) ||
      (requestId !== undefined && !/^[A-Za-z0-9_-]{1,38}$/.test(requestId)) ||
      (body !== undefined && rawBody !== undefined) ||
      (method === "GET" && (body !== undefined || rawBody !== undefined))) {
    throw new PayPalSandboxError(400, "INVALID_SANDBOX_REQUEST");
  }

  const headers = new Headers({
    Authorization: `Bearer ${await takeAccessToken(config)}`,
    Accept: "application/json",
    "PayPal-Partner-Attribution-Id": config.attributionId,
  });
  if (sellerId) {
    const jwtHeader = Buffer.from(JSON.stringify({ alg: "none" })).toString("base64url");
    const jwtPayload = Buffer.from(JSON.stringify({ iss: config.clientId, payer_id: sellerId })).toString("base64url");
    headers.set("PayPal-Auth-Assertion", `${jwtHeader}.${jwtPayload}.`);
  }
  if (requestId) headers.set("PayPal-Request-Id", requestId);
  if (method === "POST") {
    headers.set("Content-Type", "application/json");
    headers.set("Prefer", "return=representation");
  }

  try {
    return await fetchSandbox<T>(new URL(path, SANDBOX_ORIGIN), {
      method, headers, body: rawBody ?? (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch (error) {
    if (error instanceof PayPalSandboxError && error.status === 401) cachedToken = null;
    throw error;
  }
}

function isSandboxCertificateUrl(value: string) {
  try {
    const url = new URL(value);
    return SANDBOX_CERTIFICATE_ORIGINS.has(url.origin) && !url.username && !url.password &&
      !url.search && !url.hash && /^\/v1\/notifications\/certs\/CERT-[A-Za-z0-9-]{1,128}$/.test(url.pathname);
  } catch {
    return false;
  }
}

export async function paypalWebhookVerified(config: PayPalSandboxConfig, headers: Headers, rawBody: string) {
  const authAlgo = headers.get("paypal-auth-algo");
  const certUrl = headers.get("paypal-cert-url");
  const transmissionId = headers.get("paypal-transmission-id");
  const transmissionSig = headers.get("paypal-transmission-sig");
  const transmissionTime = headers.get("paypal-transmission-time");
  if (!config.webhookId || !authAlgo || !/^SHA256withRSA$/i.test(authAlgo) ||
      !certUrl || !isSandboxCertificateUrl(certUrl) ||
      !transmissionId || !/^[A-Za-z0-9-]{1,50}$/.test(transmissionId) ||
      !transmissionSig || !/^[A-Za-z0-9+/]{1,1024}={0,2}$/.test(transmissionSig) ||
      !transmissionTime || transmissionTime.length > 64 || !Number.isFinite(Date.parse(transmissionTime))) return false;
  if (!rawBody || rawBody.length > 256 * 1024) return false;

  try {
    const event: unknown = JSON.parse(rawBody);
    if (!event || typeof event !== "object" || Array.isArray(event)) return false;
  } catch {
    return false;
  }

  const metadata = JSON.stringify({
    auth_algo: authAlgo, cert_url: certUrl, transmission_id: transmissionId,
    transmission_sig: transmissionSig, transmission_time: transmissionTime, webhook_id: config.webhookId,
  });
  const result = await paypalRequest<{ verification_status?: unknown }>(
    config, "/v1/notifications/verify-webhook-signature", {
      method: "POST", rawBody: `${metadata.slice(0, -1)},"webhook_event":${rawBody}}`,
    },
  );
  if (result.verification_status === "SUCCESS") return true;
  if (result.verification_status === "FAILURE") return false;
  throw new PayPalSandboxError(502, "INVALID_VERIFICATION_RESPONSE");
}
