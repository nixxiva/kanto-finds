import "server-only";

import Stripe from "stripe";

export function getStripe() {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey || !/^sk_test_[a-zA-Z0-9]+$/.test(secretKey)) {
    throw new Error("Set STRIPE_SECRET_KEY to a Stripe sandbox secret key.");
  }

  return new Stripe(secretKey);
}
