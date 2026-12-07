import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import { verifyWebhook } from "@waffo/pancake-ts";
import { handleReplicaApi } from "../lib/replica-api.ts";
import { waffoProducts, usdDisplay, WAFFO_STORE_ID, WAFFO_STORE_SLUG } from "../lib/waffo-catalog.ts";
import { handleWaffoPayments, waffoConfiguration } from "../lib/waffo-payments.ts";
import { createTestClient, createTestEnvironment } from "./d1-fixture.mjs";

function paymentFixture() {
  const fixture = createTestEnvironment();
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const sessions = new Map();
  const verifyKey = publicKey.export({ format: "pem", type: "spki" });
  const transport = {
    async checkout(params, idempotencyKey) {
      assert.equal(params.metadata.aw_order, idempotencyKey);
      sessions.set(idempotencyKey, params);
      return {
        sessionId: "cs_" + idempotencyKey,
        checkoutUrl: "https://pancake.waffo.ai/store/" + WAFFO_STORE_SLUG + "/checkout/cs_" + idempotencyKey,
        expiresAt: new Date(Date.now() + 900_000).toISOString(),
      };
    },
    verify(payload, signature, options) {
      return verifyWebhook(payload, signature, { ...options, publicKey: verifyKey });
    },
  };
  const env = { ...fixture.env, WAFFO_ENVIRONMENT: "test", WAFFO_MERCHANT_ID: "MER_test", WAFFO_PRIVATE_KEY: "test" };
  const handle = async (request) => await handleWaffoPayments(request, env, transport) ?? handleReplicaApi(request, env);
  const client = () => createTestClient(handle, env);
  function event(order, overrides = {}) {
    const params = sessions.get(order);
    const subtotal = Number(params.priceSnapshot.amount.replace(".", ""));
    const tax = 45;
    return {
      id: "delivery_" + order,
      eventId: "PAY_" + order,
      eventType: "order.completed",
      mode: "test",
      storeId: WAFFO_STORE_ID,
      timestamp: new Date().toISOString(),
      data: {
        orderId: "ORD_" + order,
        orderStatus: "completed",
        paymentStatus: "succeeded",
        currency: "USD",
        orderMerchantExternalId: order,
        orderMetadata: params.metadata,
        chargedAmount: usdDisplay(subtotal + tax),
        listPrice: { total: usdDisplay(subtotal + tax), subtotal: usdDisplay(subtotal), taxAmount: usdDisplay(tax) },
        ...overrides,
      },
    };
  }
  function deliver(payload, alteration) {
    const raw = JSON.stringify(payload);
    const time = Date.now();
    const signature = "t=" + time + ",v1=" + sign("RSA-SHA256", Buffer.from(time + "." + raw), privateKey).toString("base64");
    return handle(new Request("https://replica.example.test/_pay/webhook", {
      method: "POST",
      headers: { "X-Waffo-Signature": alteration === "unsigned" ? "" : signature, "Content-Type": "application/json" },
      body: alteration === "tampered" ? raw + " " : raw,
    }));
  }
  return { client, deliver, event, sessions, close: fixture.close };
}

test("both public hosts use production payment configuration over HTTPS", () => {
  const bindings = { WAFFO_ENVIRONMENT: "prod", WAFFO_MERCHANT_ID: "MER_fixture", WAFFO_PRIVATE_KEY: "fixture" };
  for (const host of ["adventwithfriends.team", "www.adventwithfriends.team"]) {
    assert.equal(waffoConfiguration(new URL(`https://${host}/_pay/products`), bindings)?.mode, "prod");
    assert.equal(waffoConfiguration(new URL(`http://${host}/_pay/products`), bindings), null);
    assert.equal(waffoConfiguration(new URL(`https://${host}/_pay/products`), { ...bindings, WAFFO_ENVIRONMENT: "test" }), null);
  }
  assert.equal(waffoConfiguration(new URL("https://replica.example.test"), bindings), null);
  assert.equal(waffoConfiguration(new URL("https://replica.example.test"), { ...bindings, WAFFO_ENVIRONMENT: "test" })?.mode, "test");
});

test("all eight SKUs route to the correct checkout and fulfill once on verified payment", async () => {
  const fixture = paymentFixture();
  try {
    const { client, deliver, event, sessions } = fixture;
    const calendarOwner = client();
    const sfBuyer = client();
    const prospective = await sfBuyer.request("/_pay/products");
    assert.equal(prospective.data.mode, "test");
    assert.equal(prospective.data.products.length, 8);
    const calendar = (await calendarOwner.request("/_p/cal/rec", { data: { name: "Checkout QA" } })).data.id;
    let earned = 0;
    let day = 0;
    for (const [sku, product] of Object.entries(waffoProducts)) {
      const buyer = product.kind === "snowflakes" ? sfBuyer : client();
      await buyer.request("/_p/me");
      if (product.kind === "door") day++;
      const wrap = product.wraps?.[0];
      const note = wrap && { to: calendar, d: day, k: "heart", w: wrap, text: "A note paid in the test environment", from: "QA" };
      const body = {
        product: sku, request_key: "request-for-" + sku, next: "/calendar?t=" + calendar,
        calendar_id: calendar, from: "QA", note, note_slot: 0,
      };
      const start = await buyer.request("/_pay/checkout", body);
      assert.equal(start.status, 200, JSON.stringify(start.data));
      const id = start.data.order;
      assert.match(start.data.url, /\/checkout\/cs_aw_/);
      const requested = sessions.get(id);
      assert.equal(requested.productId, product.test);
      assert.equal(requested.priceSnapshot.amount, usdDisplay(product.amount));
      assert.equal(requested.currency, "USD");
      assert.equal(requested.successUrl, "https://replica.example.test/_pay/return?order=" + id);
      assert.equal((await buyer.request("/_pay/checkout", body)).data.order, id);
      assert.equal((await buyer.request("/_pay/order/" + id)).data.status, "pending");
      assert.equal((await client().request("/_pay/order/" + id)).status, 404);
      assert.equal((await client().request("/_pay/order/" + id, undefined, {
        headers: { "x-gf-v": buyer.token },
      })).status, 404);
      const payload = event(id);
      assert.equal((await deliver(payload, "unsigned")).status, 401);
      assert.equal((await deliver(payload, "tampered")).status, 401);
      assert.equal((await deliver({ ...payload, mode: "prod" })).status, 401);
      assert.equal((await deliver(event(id, { paymentStatus: "failed" }))).status, 200);
      assert.equal((await buyer.request("/_pay/order/" + id)).data.status, "pending");

      assert.equal((await deliver(payload)).status, 200);
      assert.equal((await deliver(payload)).status, 200);
      const done = (await buyer.request("/_pay/order/" + id)).data;
      assert.equal(done.status, "paid");
      assert.equal(done.fulfillment.kind, product.kind);
      if (product.kind === "snowflakes") {
        earned += product.units;
        assert.equal(done.credits.paid, earned);
      } else {
        assert.equal(done.fulfillment.calendar_id, calendar);
        const record = (await buyer.request("/_p/" + product.kind + "/rec/" + done.fulfillment.record_id)).data;
        assert.equal(record.data.to, calendar);
        if (product.kind === "door") {
          assert.equal(record.data.w, wrap);
          assert.equal(record.data.d, day);
          assert.equal(record.data.text, note.text);
        }
      }
    }
    assert.equal((await calendarOwner.request("/_p/cal/board?scope=rec:" + calendar)).data.entries.length, 4);
    assert.equal((await calendarOwner.request("/_p/cal/board?scope=k:" + calendar + "-gold")).data.entries.length, 1);
  } finally {
    fixture.close();
  }
});

test("unpaid and mismatched payments never grant snowflakes", async () => {
  const fixture = paymentFixture();
  try {
    const { client, deliver, event } = fixture;
    const buyer = client();
    await buyer.request("/_p/me");
    const start = await buyer.request("/_pay/checkout", {
      product: "sf20", request_key: "attempt-without-payment", next: "//untrusted.example.test",
    });
    const order = start.data.order;
    const before = (await buyer.request("/_pay/order/" + order)).data;
    assert.equal(before.status, "pending");
    assert.equal(before.credits.paid, 0);
    assert.equal((await deliver(event(order, { currency: "CAD" }))).status, 200);
    const review = (await buyer.request("/_pay/order/" + order)).data;
    assert.equal(review.status, "review");
    assert.deepEqual(review.credits, before.credits);
  } finally {
    fixture.close();
  }
});
