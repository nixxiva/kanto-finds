const tokenUrl = "https://api-m.sandbox.paypal.com/v1/oauth2/token";
const partnerReferralsScope = "https://uri.paypal.com/services/customer/partner-referrals/readwrite";

async function checkSandbox() {
  const id = process.env.PAYPAL_SANDBOX_CLIENT_ID?.trim();
  const secret = process.env.PAYPAL_SANDBOX_CLIENT_SECRET?.trim();
  if (!id || !secret) {
    console.error("Set PAYPAL_SANDBOX_CLIENT_ID and PAYPAL_SANDBOX_CLIENT_SECRET in .env.local.");
    return 1;
  }

  let response;
  try {
    response = await fetch(tokenUrl, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
      redirect: "error",
      signal: AbortSignal.timeout(12000),
    });
  } catch {
    console.error("Could not reach the PayPal sandbox token endpoint.");
    return 1;
  }

  if (!response.ok) {
    console.error(`PayPal sandbox authentication returned HTTP ${response.status}.`);
    return 1;
  }

  const token = await response.json().catch(() => null);
  if (typeof token?.access_token !== "string" || !token.access_token || typeof token.scope !== "string") {
    console.error("Could not verify the permissions in the PayPal sandbox token response.");
    return 1;
  }

  if (!token.scope.split(/\s+/).includes(partnerReferralsScope)) {
    console.error("PayPal sandbox authenticated, but the token lacks the Partner Referrals permission.");
    return 1;
  }

  console.log("PayPal sandbox authenticated and the Partner Referrals permission is present.");
  console.log("Verify Platform Fee separately with a completed sandbox purchase.");
  return 0;
}

process.exitCode = await checkSandbox();
