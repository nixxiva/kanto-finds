"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import Stripe from "stripe";
import { BUYER_CHECKOUT_COOKIE, CHECKOUT_ID_PATTERN } from "@/lib/checkout-session";
import {
  cancelListingCheckout,
  checkListingCheckoutAvailability,
  CheckoutInputError,
  startListingCheckout,
} from "@/lib/server-checkout";
import {
  cancelPayPalCheckout,
  updatePayPalCheckout,
  checkPayPalCheckoutAvailability,
  startPayPalCheckout,
} from "@/lib/server-paypal-checkout";
import { PayPalSandboxError } from "@/lib/server-paypal";

function idFromForm(form: FormData, field: string) {
  const id = form.get(field);
  if (typeof id !== "string" || !CHECKOUT_ID_PATTERN.test(id)) redirect("/");
  return id;
}

function checkoutError(operation: string, error: unknown) {
  if (error instanceof CheckoutInputError) return error.code;
  if (error instanceof Stripe.errors.StripeError) {
    console.error("Stripe checkout request failed.", {
      operation, type: error.type, code: error.code, status: error.statusCode, requestId: error.requestId,
    });
  } else if (error instanceof PayPalSandboxError) {
    console.error("PayPal sandbox checkout request failed.", { operation, status: error.status });
  } else {
    console.error("Marketplace checkout operation failed.", { operation });
  }
  return "try-again";
}

export async function buyListing(form: FormData) {
  const id = idFromForm(form, "listing");
  const orderId = form.has("order") ? idFromForm(form, "order") : undefined;
  const buyer = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  if (!buyer) redirect(`/item/${id}?checkout=retry-browser`);

  let url: string;
  try {
    url = await (form.get("provider") === "paypal"
      ? startPayPalCheckout(id, buyer, orderId)
      : startListingCheckout(id, buyer, orderId));
  } catch (error) {
    redirect(`/item/${id}?checkout=${checkoutError("start", error)}`);
  }
  redirect(url);
}

export async function cancelCheckout(form: FormData) {
  const id = idFromForm(form, "listing");
  const orderId = idFromForm(form, "order");
  const buyer = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  if (!buyer) redirect(`/item/${id}?checkout=owner-only`);

  try {
    if (form.get("provider") === "paypal") await cancelPayPalCheckout(id, buyer, orderId);
    else await cancelListingCheckout(id, buyer, orderId);
  } catch (error) {
    redirect(`/item/${id}?checkout=${checkoutError("cancel", error)}`);
  }
  redirect(`/item/${id}?checkout=released`);
}

export async function checkCheckoutAvailability(form: FormData) {
  const id = idFromForm(form, "listing");
  try {
    if (form.get("provider") === "paypal") await checkPayPalCheckoutAvailability(id);
    else await checkListingCheckoutAvailability(id);
  } catch (error) {
    redirect(`/item/${id}?checkout=${checkoutError("check availability", error)}`);
  }
  redirect(`/item/${id}`);
}

export async function completePayPalPayment(form: FormData) {
  return paypalPaymentAction(form, "capture");
}

export async function refreshPayPalPayment(form: FormData) {
  return paypalPaymentAction(form, "refresh");
}

async function paypalPaymentAction(form: FormData, operation: "capture" | "refresh") {
  const id = idFromForm(form, "listing");
  const orderId = idFromForm(form, "order");
  const buyer = (await cookies()).get(BUYER_CHECKOUT_COOKIE)?.value;
  const receipt = `/item/${id}/checkout/${orderId}`;
  if (!buyer) redirect(`/item/${id}?checkout=retry-browser`);

  try {
    await updatePayPalCheckout(id, buyer, orderId, operation);
  } catch (error) {
    redirect(`${receipt}?checkout=${checkoutError(operation, error)}`);
  }
  redirect(`${receipt}?checkout=confirmation-pending`);
}
