import { TaxCategory, verifyWebhook, WaffoPancake, type WebhookEventData } from "@waffo/pancake-ts";
import { getReplicaSession, replicaJson, type ReplicaEnvironment, type ReplicaIdentity } from "./replica-api";
import { resolveWaffoProduct, usdDisplay, waffoProducts, WAFFO_STORE_ID, WAFFO_STORE_SLUG, type WaffoMode } from "./waffo-catalog";
import {
  earnDoorSnowflake,
  fulfillWaffoOrder,
  getWaffoOrder,
  markWaffoOrderReview,
  prepareWaffoOrder,
  readSnowflakes,
  setWaffoCheckout,
  WaffoStorageError,
  type WaffoOrder,
} from "./waffo-storage";

export interface WaffoBindings {
  WAFFO_ENVIRONMENT?: string;
  WAFFO_MERCHANT_ID?: string;
  WAFFO_PRIVATE_KEY?: string;
}

type PaymentEnvironment = ReplicaEnvironment & WaffoBindings;
type PaymentConfig = { mode: WaffoMode; merchantId: string; privateKey: string };
type Input = Record<string, unknown>;

const productionHosts = new Set(["adventwithfriends.team", "www.adventwithfriends.team"]);
const checkoutLifetimeSeconds = 15 * 60;
const siteOrderId = /^aw_[a-f0-9-]{36}$/;
const clientRequestKey = /^[a-zA-Z0-9_-]{12,100}$/;
const privateHeaders = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export function waffoConfiguration(url: URL, env: WaffoBindings): PaymentConfig | null {
  const mode = env.WAFFO_ENVIRONMENT;
  if ((mode !== "test" && mode !== "prod") || !env.WAFFO_MERCHANT_ID || !env.WAFFO_PRIVATE_KEY) return null;
  const productionHost = productionHosts.has(url.hostname);
  if (mode === "prod" && (url.protocol !== "https:" || !productionHost)) return null;
  if (mode === "test" && productionHost) return null;
  return { mode, merchantId: env.WAFFO_MERCHANT_ID, privateKey: env.WAFFO_PRIVATE_KEY };
}

function plainObject(input: unknown): Input {
  return input && typeof input === "object" && !Array.isArray(input) ? input as Input : {};
}

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status, headers: privateHeaders });
}

function error(code: string, message: string, status: number): Response {
  return json({ error: code, message }, status);
}

function safeReturnPath(value: unknown, origin: string): string {
  if (typeof value !== "string" || !value.startsWith("/") || value.length > 1500) return "/";
  const url = new URL(value, origin);
  if (url.origin !== origin || !["/", "/calendar", "/pricing"].includes(url.pathname)) return "/";
  url.searchParams.delete("payment_order");
  url.searchParams.delete("paid");
  return url.pathname + url.search;
}

function hostedCheckout(url: string): string | null {
  try {
    const checkout = new URL(url);
    const expectedPath = "/store/" + WAFFO_STORE_SLUG + "/checkout/";
    if (checkout.protocol === "https:" && checkout.origin === "https://pancake.waffo.ai" &&
        checkout.pathname.startsWith(expectedPath) && !checkout.username && !checkout.password) return checkout.href;
  } catch {
    return null;
  }
  return null;
}

async function readLimitedText(request: Request, limit: number): Promise<string> {
  if (Number(request.headers.get("Content-Length") || 0) > limit) throw new RangeError("Request too large");
  if (!request.body) return "";
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let raw = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.byteLength;
    if (length > limit) {
      await reader.cancel();
      throw new RangeError("Request too large");
    }
    raw += decoder.decode(value, { stream: true });
  }
  return raw + decoder.decode();
}

function cents(value: unknown): number | null {
  if (typeof value !== "string" || !/^\d{1,7}(?:\.\d{1,2})?$/.test(value)) return null;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
}

export function waffoAmountMatches(data: WebhookEventData, expected: number): boolean {
  if (data.currency !== "USD") return false;
  const price = data.listPrice;
  const charged = cents(data.chargedAmount ?? data.amount);
  const gross = cents(price?.total ?? data.total) ?? charged;
  const taxValue = price?.taxAmount ?? data.taxAmount;
  const tax = taxValue == null ? 0 : cents(taxValue);
  const subtotalValue = price?.subtotal ?? data.subtotal;
  const subtotal = subtotalValue == null ? null : cents(subtotalValue);
  if (gross == null || charged !== gross || tax == null || tax > gross) return false;
  if (price?.discountAmount != null && cents(price.discountAmount) !== 0) return false;
  if (price?.listTotal != null && cents(price.listTotal) !== gross) return false;
  if (subtotalValue != null && (subtotal == null || subtotal + tax !== gross)) return false;
  return gross === expected || gross - tax === expected;
}

type PaymentTransport = {
  checkout(params: Parameters<WaffoPancake["checkout"]["createSession"]>[0], idempotencyKey: string):
    ReturnType<WaffoPancake["checkout"]["createSession"]>;
  verify: typeof verifyWebhook;
};

function createTransport(config: PaymentConfig): PaymentTransport {
  return {
    checkout(params, idempotencyKey) {
      const client = new WaffoPancake({
        merchantId: config.merchantId,
        privateKey: config.privateKey,
        environment: config.mode,
      });
      return client.checkout.createSession(params, { idempotencyKey });
    },
    verify: verifyWebhook,
  };
}

async function checkout(
  env: PaymentEnvironment, url: URL, config: PaymentConfig, transport: PaymentTransport,
  identity: ReplicaIdentity, input: Input,
): Promise<Response> {
  const reply = (data: unknown, status = 200) => replicaJson(data, identity, status);
  const sku = typeof input.product === "string" ? input.product : "";
  const product = resolveWaffoProduct(sku);
  if (!product) return reply({ error: "invalid_product", message: "Choose an available product." }, 400);
  if (typeof input.request_key !== "string" || !clientRequestKey.test(input.request_key)) {
    return reply({ error: "invalid_request", message: "Open the purchase again to start checkout." }, 400);
  }
  const note = plainObject(input.note);
  if (product.kind === "door" && !product.wraps?.some((wrap) => wrap === note.w)) {
    return reply({ error: "invalid_product", message: "The selected door style doesn't match this product." }, 400);
  }
  const calendarId = product.kind === "door" ? note.to : input.calendar_id;
  const returnPath = safeReturnPath(input.next, url.origin);
  const order = await prepareWaffoOrder(env, identity, {
    id: "aw_" + crypto.randomUUID(),
    requestKey: input.request_key,
    sku,
    providerProductId: product[config.mode],
    amount: product.amount,
    currency: "USD",
    mode: config.mode,
    kind: product.kind,
    units: product.units,
    calendarId: typeof calendarId === "string" ? calendarId : undefined,
    note: product.kind === "door" ? note : product.kind === "gold" ? { from: input.from } : undefined,
    noteSlot: product.kind === "door" && typeof input.note_slot === "number" ? input.note_slot : undefined,
    expiresAt: Date.now() + (checkoutLifetimeSeconds + 60) * 1000,
    returnPath,
    bindingKey: crypto.randomUUID(),
  });
  if (order.sku !== sku || order.mode !== config.mode || order.session_id !== identity.id ||
      order.status !== "pending" || order.expires_at <= Date.now()) {
    return reply({ error: "checkout_changed", message: "This checkout is no longer available. Please start again." }, 409);
  }
  const existingUrl = order.checkout_url && hostedCheckout(order.checkout_url);
  if (existingUrl) return reply({ order: order.id, url: existingUrl });
  const successUrl = new URL("/_pay/return", url.origin);
  successUrl.searchParams.set("order", order.id);
  if (successUrl.protocol !== "https:") {
    return reply({ error: "https_required", message: "Checkout is available from the secure site." }, 503);
  }
  const result = await transport.checkout({
    productId: order.provider_product_id,
    currency: order.currency,
    priceSnapshot: { amount: usdDisplay(order.amount), taxCategory: TaxCategory.DigitalGoods },
    orderMerchantExternalId: order.id,
    successUrl: successUrl.href,
    expiresInSeconds: checkoutLifetimeSeconds,
    allowPromotionCodes: false,
    metadata: {
      aw_order: order.id,
      aw_binding: order.binding_key,
      aw_product: order.provider_product_id,
    },
  }, order.id);
  const destination = hostedCheckout(result.checkoutUrl);
  const expiresAt = Date.parse(result.expiresAt);
  if (!destination || !result.sessionId || !Number.isFinite(expiresAt) || expiresAt <= Date.now()) {
    throw new Error("Invalid Waffo checkout response");
  }
  await setWaffoCheckout(env, order.id, result.sessionId, destination, expiresAt);
  return reply({ order: order.id, url: destination });
}

async function acceptWebhook(
  request: Request, env: PaymentEnvironment, config: PaymentConfig, transport: PaymentTransport,
): Promise<Response> {
  const signature = request.headers.get("X-Waffo-Signature");
  if (!signature) return error("invalid_signature", "Webhook signature required.", 401);
  const raw = await readLimitedText(request, 128 * 1024);
  let event;
  try {
    event = transport.verify<WebhookEventData>(raw, signature, { environment: config.mode });
    if (event.storeId !== WAFFO_STORE_ID || event.mode !== config.mode) throw new Error("Unexpected Waffo store or mode");
  } catch {
    return error("invalid_signature", "Webhook signature or scope was invalid.", 401);
  }
  if (event.eventType !== "order.completed") return json({ ok: true, ignored: true });
  const data = event.data;
  const id = data?.orderMerchantExternalId ?? "";
  if (!siteOrderId.test(id)) return json({ ok: true, ignored: true });
  const order = await getWaffoOrder(env, id);
  if (!order || order.mode !== config.mode) return json({ ok: true, ignored: true });
  const metadata = data.orderMetadata;
  if (!metadata || metadata.aw_order !== order.id || metadata.aw_binding !== order.binding_key ||
      metadata.aw_product !== order.provider_product_id || typeof event.eventId !== "string" || !event.eventId ||
      typeof data.orderId !== "string" || !data.orderId) {
    return error("payment_binding_mismatch", "The payment does not match this order.", 409);
  }
  if (data.orderStatus !== "completed" || data.paymentStatus !== "succeeded") {
    return json({ ok: true, ignored: true });
  }
  if (!waffoAmountMatches(data, order.amount)) {
    await markWaffoOrderReview(env, order.id, "payment_amount_or_currency", data.orderId, event.eventId);
    return json({ ok: true });
  }
  await fulfillWaffoOrder(env, order.id, data.orderId, event.eventId);
  return json({ ok: true });
}

function orderDetails(order: WaffoOrder) {
  const status = order.status === "pending" && order.expires_at <= Date.now() ? "expired" : order.status;
  return {
    order: order.id,
    product: order.sku,
    status,
    ...(status === "paid" && {
      fulfillment: {
        kind: order.kind,
        record_id: order.fulfillment_id,
        calendar_id: order.calendar_id,
        door: order.door,
        units: order.units,
      },
    }),
  };
}

/** A redirect is only a return to the private order status display. */
function redirectToSite(url: URL, order: WaffoOrder | null, identity: ReplicaIdentity): Response {
  const returnUrl = new URL(order ? safeReturnPath(order.return_path, url.origin) : "/", url.origin);
  if (order) returnUrl.searchParams.set("payment_order", order.id);
  const headers = new Headers(privateHeaders);
  headers.set("Location", returnUrl.href);
  const cookie = replicaJson(null, identity).headers.get("Set-Cookie");
  if (cookie) headers.set("Set-Cookie", cookie);
  return new Response(null, { status: 303, headers });
}

export async function handleWaffoPayments(
  request: Request, env: PaymentEnvironment, override?: PaymentTransport,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "");
  if (!path.startsWith("/_pay/")) return null;
  const config = waffoConfiguration(url, env);
  if (path === "/_pay/products" && request.method === "GET") {
    return json({
      configured: Boolean(config),
      ...(config && { mode: config.mode }),
      products: Object.entries(waffoProducts).map(([key, product]) => ({
        key, name: product.name, price: product.amount, price_text: "$" + usdDisplay(product.amount),
        currency: "usd", credits: "units" in product ? product.units : 0,
        guest: true, providers: ["waffo"],
      })),
    });
  }
  if (!config) return null;
  if (path === "/_pay/webhook" && request.method !== "POST") {
    return error("method_not_allowed", "Use POST for payment events.", 405);
  }
  const origin = request.headers.get("Origin");
  if (path !== "/_pay/webhook" && request.method !== "GET" && origin && origin !== url.origin) {
    return error("forbidden_origin", "Open checkout from this site.", 403);
  }
  const transport = override ?? createTransport(config);
  let identity: ReplicaIdentity | undefined;
  try {
    if (path === "/_pay/webhook") return await acceptWebhook(request, env, config, transport);
    identity = await getReplicaSession(request, env);
    if (request.method === "POST" && (path === "/_pay/checkout" || path === "/_pay/snowflakes/open")) {
      if (!/^application\/json(?:;|$)/i.test(request.headers.get("Content-Type") ?? "")) {
        return replicaJson({ error: "invalid_request", message: "Send this request as JSON." }, identity, 415);
      }
      const input = plainObject(JSON.parse(await readLimitedText(request, 16 * 1024)));
      if (path === "/_pay/checkout") return await checkout(env, url, config, transport, identity, input);
      if (typeof input.calendar_id !== "string" || !Number.isInteger(input.door) || typeof input.door !== "number") {
        return replicaJson({ error: "invalid_door", message: "Choose a calendar and door." }, identity, 400);
      }
      await earnDoorSnowflake(request, env, identity, input.calendar_id, input.door);
      return replicaJson({ credits: await readSnowflakes(env, identity) }, identity);
    }
    if (request.method === "GET" && (path.startsWith("/_pay/order/") || path === "/_pay/return")) {
      const isReturn = path === "/_pay/return";
      const id = (isReturn ? url.searchParams.get("order") : path.slice("/_pay/order/".length)) ?? "";
      const found = siteOrderId.test(id) ? await getWaffoOrder(env, id) : null;
      const order = found?.session_id === identity.id && found.mode === config.mode ? found : null;
      if (isReturn) return redirectToSite(url, order, identity);
      if (!order) return replicaJson({ error: "order_not_found", message: "This order could not be found." }, identity, 404);
      return replicaJson({ ...orderDetails(order), credits: await readSnowflakes(env, identity) }, identity);
    }
    return error("not_found", "This payment endpoint could not be found.", 404);
  } catch (failure) {
    if (failure instanceof WaffoStorageError && identity) {
      return replicaJson({ error: failure.code, message: failure.message }, identity, failure.status);
    }
    if (failure instanceof RangeError) return error("payload_too_large", "The request is too large.", 413);
    if (failure instanceof SyntaxError) return error("invalid_request", "The request could not be read.", 400);
    // Provider errors can contain order metadata or checkout credentials.
    console.error("Waffo request could not be completed", path);
    return error("payment_unavailable", "The payment service could not complete this request. Please try again.", 503);
  }
}
