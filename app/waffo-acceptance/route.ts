import { env } from "cloudflare:workers";
import { handleReplicaApi, readReplicaKV, writeReplicaKV } from "@/lib/replica-api";
import { handleWaffoPayments } from "@/lib/waffo-payments";
import { resolveWaffoProduct, WAFFO_STORE_SLUG, usdDisplay } from "@/lib/waffo-catalog";

export const dynamic = "force-dynamic";

// Temporary acceptance surface. Remove this entire route before production.
const origin = "https://advent-friends-replica-k7m4.xx0903041.chatgpt.site";
const pathname = "/waffo-acceptance";
const skus = ["sf20", "sf45", "sf100", "wp1g", "wp1f", "wp1a", "wp2a", "g799"] as const;
type Sku = typeof skus[number];
type Item = { session?: string; calendar?: string; error?: string };
type Batch = { owner: string; created: number; fixtureOwner?: string; items: Partial<Record<Sku, Item>> };
type Order = {
  id: string; sku: string; status: string; kind: string; units: number;
  fulfillment_id: string; checkout_url: string | null; expires_at: number;
};
const headers = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "private, no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex, nofollow",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
};

function unavailable() { return new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } }); }
function allowed(request: Request): boolean {
  return new URL(request.url).origin === origin && env.WAFFO_ENVIRONMENT === "test" &&
    Boolean(request.headers.get("oai-authenticated-user-id")?.trim()) && Boolean(env.DB);
}
function escape(value: unknown): string {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]!);
}
async function actor(request: Request): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(request.headers.get("oai-authenticated-user-id")!));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function nonce(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function key(owner: string, batch: string) { return "waffo-acceptance:" + owner + ":" + batch; }
function requestKey(batch: string, sku: Sku) { return "qa_" + batch + "_" + sku; }
function internal(method: string, path: string, cookie?: string, body?: unknown): Request {
  return new Request(origin + path, {
    method,
    headers: { Origin: origin, "x-aw-timezone": "Asia/Shanghai", ...(cookie ? { Cookie: cookie } : {}), ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}
async function cookieFor(session: string): Promise<string | null> {
  const row = await env.DB!.prepare("SELECT cookie_key FROM replica_sessions WHERE id=?").bind(session).first<{ cookie_key: string }>();
  return row?.cookie_key ? "aw_session=" + row.cookie_key : null;
}
async function newSession(): Promise<{ id: string; cookie: string }> {
  const response = await handleReplicaApi(internal("GET", "/_p/me"), { DB: env.DB! });
  if (!response?.ok) throw new Error("qa_session_failed");
  const cookie = response.headers.get("Set-Cookie")?.match(/^aw_session=[A-Za-z0-9_-]{32,80}/)?.[0];
  if (!cookie) throw new Error("qa_session_failed");
  const token = cookie.slice("aw_session=".length);
  const row = await env.DB!.prepare("SELECT id FROM replica_sessions WHERE cookie_key=?").bind(token).first<{ id: string }>();
  if (!row) throw new Error("qa_session_failed");
  return { id: row.id, cookie };
}
async function orderFor(batch: string, sku: Sku, item?: Item): Promise<Order | null> {
  if (!item?.session) return null;
  return env.DB!.prepare("SELECT id,sku,status,kind,units,fulfillment_id,checkout_url,expires_at FROM waffo_orders WHERE session_id=? AND request_key=? AND mode='test'")
    .bind(item.session, requestKey(batch, sku)).first<Order>();
}
function checkoutLink(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === "https://pancake.waffo.ai" && !url.username && !url.password &&
      url.pathname.startsWith("/store/" + WAFFO_STORE_SLUG + "/checkout/") ? url.href : null;
  } catch { return null; }
}
async function fulfillment(order: Order, item: Item): Promise<string> {
  if (order.status !== "paid") return "Not fulfilled";
  const row = order.kind === "snowflakes"
    ? await env.DB!.prepare("SELECT 1 AS yes FROM waffo_credit_ledger WHERE order_id=? AND session_id=? AND kind='purchase' AND delta_paid=?").bind(order.id, item.session!, order.units).first()
    : await env.DB!.prepare("SELECT 1 AS yes FROM replica_records WHERE id=? AND game=? AND owner_id=? AND deleted_at IS NULL")
      .bind(order.fulfillment_id, order.kind === "door" ? "door" : "gold", item.session!).first();
  return row ? (order.kind === "snowflakes" ? "Fulfilled: " + order.units + " snowflakes" : "Fulfilled: " + (order.kind === "door" ? "wrapped note" : "golden calendar")) : "PAID — fulfillment row missing";
}

export async function GET(request: Request): Promise<Response> {
  if (!allowed(request)) return unavailable();
  const url = new URL(request.url), requestedBatch = url.searchParams.get("nonce");
  const batchId = requestedBatch || nonce();
  if (!/^[a-f0-9]{32}$/.test(batchId)) return unavailable();
  const owner = await actor(request);
  const database = { DB: env.DB! };
  const stateKey = key(owner, batchId);
  const batch = requestedBatch
    ? await readReplicaKV<Batch | null>(database, stateKey, null)
    : { owner, created: Date.now(), items: {} as Batch["items"] };
  if (batch && batch.owner !== owner) return unavailable();
  if (!requestedBatch && batch) await writeReplicaKV(database, stateKey, batch);
  const rows = await Promise.all(skus.map(async (sku) => {
    const product = resolveWaffoProduct(sku)!, item = batch?.items[sku];
    const order = await orderFor(batchId, sku, item);
    const status = order ? (order.status === "pending" && order.expires_at <= Date.now() ? "expired" : order.status) : "not created";
    const link = order && checkoutLink(order.checkout_url);
    return "<tr><td><b>" + escape(sku) + "</b><br>" + escape(product.name) + "</td><td>$" + usdDisplay(product.amount) +
      "</td><td>" + escape(status) + (item?.error ? "<br><small>" + escape(item.error) + "</small>" : "") +
      "</td><td>" + escape(order && item ? await fulfillment(order, item) : "Not fulfilled") +
      "</td><td>" + (link ? '<a target="_blank" rel="noopener noreferrer" href="' + escape(link) + '">Open test checkout</a>' : "—") + "</td></tr>";
  }));
  const refresh = pathname + "?nonce=" + batchId;
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Waffo private test acceptance</title><style>body{font:16px/1.5 system-ui;margin:24px auto;padding:0 18px;max-width:1100px;background:#f6f7fb;color:#152039}h1{font-size:26px}.notice{padding:14px 18px;border-radius:10px;background:#fff2c8}table{border-collapse:collapse;width:100%;background:white;margin:20px 0}td,th{border:1px solid #d8deea;padding:10px;text-align:left}button,a{font:inherit}button{padding:10px 16px;cursor:pointer}small{color:#7b2638}.scroll{overflow:auto}</style></head><body><h1>Waffo private test acceptance</h1><p class="notice"><b>TEST MODE ONLY.</b> The form creates independent QA sessions and pending test checkout sessions for all eight products. It does not charge a card. Use test payment methods only.</p><p>These sessions are isolated from your normal calendar browser session. After returning from checkout, refresh this acceptance page to inspect the signed-webhook results directly in D1. No session tokens, note content, customer data, or keys are displayed.</p><form method="post" action="' + pathname + '"><input type="hidden" name="nonce" value="' + batchId + '"><button type="submit">Create missing test checkout links for all 8 SKUs</button></form><p><a href="' + refresh + '">Refresh status and fulfillment</a></p><div class="scroll"><table><thead><tr><th>Product</th><th>USD</th><th>Order status</th><th>D1 fulfillment</th><th>Direct Waffo test link</th></tr></thead><tbody>' + rows.join("") + "</tbody></table></div><p>Existing orders and links are retained when the form is submitted again. This temporary route is unavailable outside this exact private host, test mode, and authenticated access.</p></body></html>";
  return new Response(html, { headers });
}

export async function POST(request: Request): Promise<Response> {
  if (!allowed(request)) return unavailable();
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(request.headers.get("Content-Type") || "") ||
      Number(request.headers.get("Content-Length") || 0) > 2048) return new Response("Invalid form", { status: 400, headers });
  const raw = await request.text();
  if (raw.length > 2048) return new Response("Invalid form", { status: 400, headers });
  const batchId = new URLSearchParams(raw).get("nonce") || "";
  if (!/^[a-f0-9]{32}$/.test(batchId)) return unavailable();
  const owner = await actor(request), stateKey = key(owner, batchId);
  // The preview browser can use an opaque Origin. Require the unpredictable
  // batch issued by our GET to the same authenticated owner.
  const batch = await readReplicaKV<Batch | null>({ DB: env.DB! }, stateKey, null);
  if (!batch || batch.owner !== owner || Date.now() - batch.created > 25 * 60 * 1000) return unavailable();
  const state = batch;
  const save = () => writeReplicaKV({ DB: env.DB! }, stateKey, state);
  const lockKey = stateKey + ":lock";
  await env.DB!.prepare("DELETE FROM replica_kv WHERE key=? AND updated_at<?").bind(lockKey, Date.now() - 300_000).run();
  const lock = await env.DB!.prepare("INSERT OR IGNORE INTO replica_kv(key,value,updated_at) VALUES(?,?,?)").bind(lockKey, "1", Date.now()).run();
  if (!lock.meta.changes) return new Response(null, { status: 303, headers: { ...headers, Location: pathname + "?nonce=" + batchId } });
  try {
    await save();
    let ownerCookie = state.fixtureOwner ? await cookieFor(state.fixtureOwner) : null;
    if (!ownerCookie) { const session = await newSession(); state.fixtureOwner = session.id; ownerCookie = session.cookie; await save(); }
    for (const sku of skus) {
      const item = state.items[sku] ||= {};
      try {
        const existing = await orderFor(batchId, sku, item);
        if (existing?.checkout_url || existing && existing.status !== "pending") { delete item.error; continue; }
        let buyerCookie = item.session ? await cookieFor(item.session) : null;
        if (!buyerCookie) { const session = await newSession(); item.session = session.id; buyerCookie = session.cookie; await save(); }
        const product = resolveWaffoProduct(sku)!;
        if (product.kind !== "snowflakes" && !item.calendar) {
          const response = await handleReplicaApi(internal("POST", "/_p/cal/rec", ownerCookie, {
            k: "qa_" + batchId + "_" + sku + "_calendar",
            data: { name: "Waffo QA " + sku, th: "ginger" },
          }), { DB: env.DB! });
          const calendar = response?.ok ? await response.json() as { id?: string } : null;
          if (!calendar?.id) throw new Error("qa_calendar_failed");
          item.calendar = calendar.id; await save();
        }
        const body = {
          product: sku, request_key: requestKey(batchId, sku),
          next: item.calendar ? "/calendar?t=" + item.calendar + "&nofill=1" : "/calendar?nofill=1",
          ...(item.calendar ? { calendar_id: item.calendar } : {}),
          ...(product.kind === "gold" ? { from: "Waffo QA" } : {}),
          ...(product.kind === "door" ? { note_slot: 0, note: {
            to: item.calendar, d: 1, from: "Waffo QA", text: "Test-only acceptance note for " + sku + ".",
            k: "star", w: product.wraps![0],
          } } : {}),
        };
        const response = await handleWaffoPayments(internal("POST", "/_pay/checkout", buyerCookie, body), {
          DB: env.DB!, WAFFO_ENVIRONMENT: env.WAFFO_ENVIRONMENT,
          WAFFO_MERCHANT_ID: env.WAFFO_MERCHANT_ID, WAFFO_PRIVATE_KEY: env.WAFFO_PRIVATE_KEY,
        });
        if (!response?.ok) throw new Error("checkout_http_" + (response?.status || "unavailable"));
        // Do not forward the synthetic QA session's Set-Cookie to this browser.
        delete item.error;
      } catch (error) {
        item.error = error instanceof Error && /^(?:qa_session_failed|qa_calendar_failed|checkout_http_(?:[0-9]{3}|unavailable))$/.test(error.message)
          ? error.message : "qa_checkout_failed";
      }
      await save();
    }
  } finally {
    await env.DB!.prepare("DELETE FROM replica_kv WHERE key=?").bind(lockKey).run();
  }
  return new Response(null, { status: 303, headers: { ...headers, Location: pathname + "?nonce=" + batchId } });
}
