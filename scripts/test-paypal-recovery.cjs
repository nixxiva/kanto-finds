const assert = require("node:assert/strict");
const { createHash, randomUUID } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { test } = require("node:test");
const ts = require("typescript");

// Run the server module against isolated PayPal and Supabase fixtures.
const source = readFileSync(require.resolve("../lib/server-paypal-checkout.ts"), "utf8");
const load = new Function("exports", "require", ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText);

function fixture() {
  const token = "a".repeat(64);
  const attempt = {
    id: randomUUID(), listing_id: randomUUID(), paypal_merchant_id: "SELLER", paypal_order_id: "ORDER",
    paypal_capture_started_at: new Date().toISOString(), status: "pending", currency: "usd",
    buyer_token_digest: createHash("sha256").update(token).digest("hex"), amount_cents: 1000, application_fee_cents: 100,
  };
  const amount = { currency_code: "USD", value: "10.00" };
  const platform_fees = [{ amount: { currency_code: "USD", value: "1.00" } }];
  const capture = {
    id: "CAPTURE", status: "COMPLETED", final_capture: true, amount,
    supplementary_data: { related_ids: { order_id: "ORDER" } },
    seller_receivable_breakdown: { gross_amount: amount, platform_fees },
  };
  const order = {
    id: "ORDER", status: "COMPLETED", intent: "CAPTURE",
    purchase_units: [{
      reference_id: attempt.id, amount, payee: { merchant_id: "SELLER" },
      payment_instruction: { platform_fees }, payments: { captures: [{ ...capture }] },
    }],
  };
  const calls = [];
  const db = {
    from() { return this; }, select() { return this; }, eq() { return this; },
    maybeSingle: () => ({ data: { ...attempt } }),
    rpc(name, params) {
      calls.push(name);
      assert.equal(params.p_order_id, attempt.id);
      if (name === "claim_paypal_capture") return { single: () => ({ data: { ...attempt } }) };
      if (name === "settle_paypal_checkout") {
        assert.equal(params.p_paypal_capture_id, capture.id);
        attempt.status = "paid";
        attempt.paypal_capture_id = capture.id;
      }
      return { data: true };
    },
  };
  const mocks = {
    "node:crypto": require("node:crypto"), "server-only": {},
    "@/lib/server-market": { supabase: () => db },
    "@/lib/server-checkout": { CheckoutInputError: Error },
    "@/lib/checkout-session": { BUYER_CHECKOUT_TOKEN_PATTERN: /^[a-f0-9]{64}$/, CHECKOUT_ID_PATTERN: /^[a-f0-9-]{36}$/ },
    "@/lib/server-paypal": {
      getPayPalSandboxConfig: () => ({ partnerMerchantId: "PARTNER" }),
      paypalPaymentAvailability: () => ({ checkout: true }),
      paypalRequest: async (_, path, opts) => {
        assert.equal(opts.sellerId, "SELLER");
        if (opts.method === "POST") {
          calls.push("capture");
          assert.equal(opts.requestId, attempt.id + "-c");
          order.status = "COMPLETED";
        }
        return path === "/v2/payments/captures/CAPTURE" ? capture : order;
      },
    },
  };
  const api = {};
  load(api, name => mocks[name] ?? {});
  return { api, args: [attempt.listing_id, token, attempt.id], attempt, calls, capture, order };
}

test("a missed webhook settles once without recapturing, even with a late webhook", async () => {
  const { api, args, calls, capture } = fixture();
  await api.updatePayPalCheckout(...args, "capture");
  assert.deepEqual(calls, ["settle_paypal_checkout"]);
  await api.settlePayPalCapture({ event_type: "PAYMENT.CAPTURE.COMPLETED", resource_type: "capture", resource: capture });
  assert.deepEqual(calls, ["settle_paypal_checkout"]);
});

test("receipt refresh recovers a missed webhook without a payment POST", async () => {
  const { api, args, calls } = fixture();
  await api.updatePayPalCheckout(...args, "refresh");
  await api.updatePayPalCheckout(...args, "refresh");
  assert.deepEqual(calls, ["settle_paypal_checkout"]);
});

test("only explicit completion can capture an approved order", async () => {
  const { api, args, calls, order } = fixture();
  order.status = "APPROVED";
  await assert.rejects(api.updatePayPalCheckout(...args, "refresh"), /confirmation-pending/);
  assert.deepEqual(calls, []);
  await api.updatePayPalCheckout(...args, "capture");
  assert.deepEqual(calls, ["claim_paypal_capture", "capture", "settle_paypal_checkout"]);
});

test("check availability can reconcile after the buyer leaves", async () => {
  const { api, args, calls } = fixture();
  await api.checkPayPalCheckoutAvailability(args[0]);
  assert.deepEqual(calls, ["settle_paypal_checkout"]);
});

test("a final decline corroborated by the completed order releases the reservation", async () => {
  const { api, args, calls, order, capture } = fixture();
  order.purchase_units[0].payments.captures[0].status = capture.status = "DECLINED";
  await api.updatePayPalCheckout(...args, "refresh");
  assert.deepEqual(calls, ["release_declined_paypal_checkout"]);
});

test("a verified v2 decline notification needs a matching provider decline", async () => {
  const { api, calls, order, capture } = fixture();
  const event = {
    event_type: "PAYMENT.CAPTURE.DECLINED", resource_type: "capture", resource: { ...capture, status: "DECLINED" },
  };
  await assert.rejects(api.settlePayPalCapture(event), /needs-review/);
  assert.deepEqual(calls, []);
  order.purchase_units[0].payments.captures[0].status = capture.status = "DECLINED";
  await api.settlePayPalCapture(event);
  assert.deepEqual(calls, ["release_declined_paypal_checkout"]);
});

for (const [name, change] of Object.entries({
  "wrong buyer": ({ args }) => args[1] = "f".repeat(64),
  "wrong seller": ({ order }) => order.purchase_units[0].payee.merchant_id = "OTHER",
  "wrong fee": ({ capture }) => capture.seller_receivable_breakdown.platform_fees = [],
  "wrong currency": ({ capture }) => capture.amount = { value: "10", currency_code: "PHP" },
  "wrong order": ({ capture }) => capture.supplementary_data.related_ids.order_id = "OTHER",
  "multiple captures": ({ order, capture }) => order.purchase_units[0].payments.captures.push(capture),
  "pending capture": ({ capture }) => capture.status = "PENDING",
  "unconfirmed decline": ({ capture }) => capture.status = "DECLINED",
  "ambiguous failure": ({ order, capture }) => order.purchase_units[0].payments.captures[0].status = capture.status = "FAILED",
})) {
  test(name + " never settles or releases", async () => {
    const state = fixture();
    change(state);
    await assert.rejects(state.api.updatePayPalCheckout(...state.args, "refresh"), /owner-only|needs-review|confirmation-pending/);
    assert.deepEqual(state.calls, []);
  });
}
