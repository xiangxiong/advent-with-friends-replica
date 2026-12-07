import type { ReplicaEnvironment, ReplicaIdentity } from "./replica-api";

export class WaffoStorageError extends Error {
  constructor(public code: string, message: string, public status = 409) { super(message); this.name = "WaffoStorageError"; }
}
export type WaffoKind = "snowflakes" | "gold" | "door";
export type WaffoFulfillment = { kind: WaffoKind; record_id?: string; calendar_id?: string; door?: number; units?: number };
export interface WaffoOrder {
  id: string; session_id: string; request_key: string; sku: string; provider_product_id: string;
  amount: number; currency: "USD"; mode: "test" | "prod"; kind: WaffoKind; units: number;
  calendar_id: string | null; door: number | null; note_slot: number | null; note_json: string | null;
  status: "pending" | "paid" | "expired" | "review"; return_path: string; binding_key: string;
  fulfillment_id: string; fulfillment_json: string | null; fulfillment?: WaffoFulfillment;
  provider_order_id: string | null; event_id: string | null; checkout_session_id: string | null; checkout_url: string | null;
  expires_at: number; created_at: number; updated_at: number; paid_at: number | null; review_reason: string | null;
}
export interface PrepareWaffoOrderSpec {
  id: string; requestKey: string; sku: string; providerProductId: string;
  amount: number; currency: "USD"; mode: "test" | "prod"; expiresAt: number;
  kind: WaffoKind; units?: number; calendarId?: string; note?: unknown; noteSlot?: number;
  returnPath: string; bindingKey: string;
}
export const WRAP_COSTS: Record<string, number> = { classic: 0, gold: 5, frost: 8, aurora: 12, cocoa: 12, wreath: 12, globe: 12, ginger: 12, crown: 12, deer: 12 };
const ICONS = new Set(["star", "gift", "bell", "tree", "heart", "snow", "cocoa", "candy"]);
const RECORD_ID = /^[a-z0-9]{10}$/;
const ORDER_ID = /^[A-Za-z0-9_-]{8,128}$/;
function error(code: string, message: string, status = 409): never { throw new WaffoStorageError(code, message, status); }
function str(value: unknown): string { return typeof value === "string" ? value.trim() : ""; }
function obj(value: unknown): Record<string, any> { return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, any> : {}; }
function id(): string { return [...crypto.getRandomValues(new Uint8Array(10))].map((value) => "0123456789abcdefghijklmnopqrstuvwxyz"[value % 36]).join(""); }
function slotScope(calendarId: string, slot: number): string { return slot === 0 ? `rec:${calendarId}` : `k:${calendarId}-${slot + 1}`; }

export function storageError(errorValue: unknown): WaffoStorageError | null {
  if (errorValue instanceof WaffoStorageError) return errorValue;
  const message = errorValue instanceof Error ? errorValue.message : String(errorValue);
  for (const [code, description] of Object.entries({
    door_taken: "That door has already been filled. Choose another door.",
    door_reserved: "Someone is checking out for this door. Choose another door or try again after checkout expires.",
    slots_full: "You have already used all three notes on this calendar.",
    slot_unavailable: "That note slot is already in use. Refresh the calendar and try again.",
    not_enough_credits: "You do not have enough snowflakes for this wrapping.",
    calendar_checkout_pending: "This calendar has a checkout in progress. Please wait for it to finish or expire before deleting it.",
    calendar_not_found: "This calendar is no longer available.",
    entitlement_required: "This gift must be completed through verified checkout.",
    already_golden: "This calendar is already golden.",
  })) if (message.includes(code)) return new WaffoStorageError(code, description, code === "calendar_not_found" ? 404 : 409);
  if (message.includes("replica_records_calendar_door")) return new WaffoStorageError("door_taken", "That door has already been filled.", 409);
  return null;
}

export async function ensureSnowflakeWallet(env: ReplicaEnvironment, identity: Pick<ReplicaIdentity, "id">): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO waffo_wallets(session_id,free,paid,updated_at) VALUES(?,5,0,?)").bind(identity.id, Date.now()).run();
}
export async function readSnowflakes(env: ReplicaEnvironment, identity: Pick<ReplicaIdentity, "id">): Promise<{ total: number; free: number; paid: number }> {
  await ensureSnowflakeWallet(env, identity);
  const row = await env.DB.prepare("SELECT free,paid FROM waffo_wallets WHERE session_id=?").bind(identity.id).first<{ free: number; paid: number }>();
  const free = row?.free || 0, paid = row?.paid || 0;
  return { total: free + paid, free, paid };
}
export async function readSnowflakeHistory(env: ReplicaEnvironment, identity: Pick<ReplicaIdentity, "id">): Promise<Record<string, unknown>[]> {
  const rows = await env.DB.prepare("SELECT id,delta_free,delta_paid,kind,note,created_at AS at FROM waffo_credit_ledger WHERE session_id=? ORDER BY created_at DESC,id DESC LIMIT 100").bind(identity.id).all<Record<string, unknown>>();
  return rows.results;
}

/** Repair only legacy slots needed for this author/calendar; do not rewrite old notes or wallets. */
export async function normalizeLegacyNoteSlots(env: ReplicaEnvironment, calendarId: string, sessionId: string): Promise<void> {
  const notes = (await env.DB.prepare("SELECT id,note_slot FROM replica_records WHERE game='door' AND calendar_id=? AND owner_id=? AND deleted_at IS NULL ORDER BY created_at,id").bind(calendarId, sessionId).all<{ id: string; note_slot: number | null }>()).results;
  if (!notes.some((note) => note.note_slot == null)) return;
  const scores = (await env.DB.prepare("SELECT scope,score FROM replica_scores WHERE game='cal' AND session_id=? AND scope IN(?,?,?)").bind(sessionId, slotScope(calendarId, 0), slotScope(calendarId, 1), slotScope(calendarId, 2)).all<{ scope: string; score: number }>()).results;
  const used = new Set(notes.filter((note) => note.note_slot != null).map((note) => note.note_slot));
  const updates: D1PreparedStatement[] = [];
  for (const note of notes.filter((item) => item.note_slot == null)) {
    const existing = scores.find((score) => score.score === parseInt(note.id, 36));
    const preferred = existing ? [0, 1, 2].find((slot) => slotScope(calendarId, slot) === existing.scope) : undefined;
    const slot = preferred !== undefined && !used.has(preferred) ? preferred : [0, 1, 2].find((candidate) => !used.has(candidate));
    if (slot === undefined) error("slots_full", "This calendar already contains three notes from you.");
    used.add(slot);
    updates.push(env.DB.prepare("UPDATE replica_records SET note_slot=? WHERE id=? AND note_slot IS NULL").bind(slot, note.id));
  }
  if (updates.length) await env.DB.batch(updates);
}
export async function expireWaffoReservations(env: ReplicaEnvironment): Promise<void> {
  await env.DB.prepare("UPDATE waffo_reservations SET state='expired' WHERE state='held' AND expires_at<=?").bind(Date.now()).run();
}
async function calendar(env: ReplicaEnvironment, calendarId: string): Promise<{ id: string; owner_id: string; created_at: number }> {
  if (!RECORD_ID.test(calendarId)) error("calendar_not_found", "Choose an available calendar.", 404);
  const row = await env.DB.prepare("SELECT id,owner_id,created_at FROM replica_records WHERE game='cal' AND id=? AND deleted_at IS NULL").bind(calendarId).first<{ id: string; owner_id: string; created_at: number }>();
  if (!row) error("calendar_not_found", "This calendar is no longer available.", 404);
  return row;
}

function normalizePaidNote(value: unknown, calendarId: string): Record<string, unknown> {
  const input = obj(value), content = str(input.text), from = input.anon ? "Anonymous" : str(input.from);
  if (!content || content.length > 200 || !from || from.length > 20) error("bad_request", "Enter a name and a note of up to 200 characters.", 400);
  if (input.to != null && input.to !== calendarId) error("bad_request", "That note belongs to a different calendar.", 400);
  if (!Number.isInteger(input.d) || input.d < 1 || input.d > 24) error("bad_request", "Choose a door from 1 to 24.", 400);
  const wrap = str(input.w) || "classic";
  if (!(wrap in WRAP_COSTS) || wrap === "classic") error("bad_request", "Choose a paid door style.", 400);
  if (/\b(?:https?:\/\/|www\.)/i.test(content) || /\b(?:https?:\/\/|www\.)/i.test(from)) error("bad_request", "Notes cannot contain links.", 400);
  const result: Record<string, unknown> = { to: calendarId, d: input.d, from, text: content, k: ICONS.has(input.k) ? input.k : "star", w: wrap };
  if (input.anon) result.anon = true;
  else if (RECORD_ID.test(str(input.back))) result.back = input.back;
  return result;
}
async function firstSlot(env: ReplicaEnvironment, sessionId: string, calendarId: string): Promise<number | undefined> {
  const rows = await env.DB.prepare("SELECT note_slot FROM replica_records WHERE game='door' AND calendar_id=? AND owner_id=? AND deleted_at IS NULL UNION SELECT note_slot FROM waffo_reservations WHERE kind='door' AND calendar_id=? AND session_id=? AND state='held' AND expires_at>?").bind(calendarId, sessionId, calendarId, sessionId, Date.now()).all<{ note_slot: number | null }>();
  return [0, 1, 2].find((slot) => !rows.results.some((row) => row.note_slot === slot));
}

function projectOrder(row: WaffoOrder | null): WaffoOrder | null {
  if (!row) return null;
  let fulfillment: WaffoFulfillment | undefined;
  try { if (row.fulfillment_json) fulfillment = JSON.parse(row.fulfillment_json); } catch { /* A malformed receipt is never inferred successful. */ }
  return { ...row, ...(row.status === "pending" && row.expires_at <= Date.now() ? { status: "expired" as const } : {}), ...(fulfillment ? { fulfillment } : {}) };
}
export async function getWaffoOrder(env: ReplicaEnvironment, orderId: string): Promise<WaffoOrder | null> {
  return projectOrder(await env.DB.prepare("SELECT * FROM waffo_orders WHERE id=?").bind(orderId).first<WaffoOrder>());
}
export async function getWaffoOrderForRequest(env: ReplicaEnvironment, sessionId: string, requestKey: string): Promise<WaffoOrder | null> {
  return projectOrder(await env.DB.prepare("SELECT * FROM waffo_orders WHERE session_id=? AND request_key=?").bind(sessionId, requestKey).first<WaffoOrder>());
}

export async function prepareWaffoOrder(env: ReplicaEnvironment, identity: ReplicaIdentity, spec: PrepareWaffoOrderSpec): Promise<WaffoOrder> {
  if (!ORDER_ID.test(spec.id) || !/^[A-Za-z0-9:_-]{8,128}$/.test(spec.requestKey) || !str(spec.sku) || !str(spec.providerProductId) || !/^[A-Za-z0-9_-]{16,256}$/.test(spec.bindingKey)) error("bad_request", "The checkout could not be prepared.", 400);
  if (!Number.isSafeInteger(spec.amount) || spec.amount <= 0 || spec.amount > 1_000_000 || spec.currency !== "USD" || !["test", "prod"].includes(spec.mode)) error("bad_request", "This checkout has invalid pricing.", 400);
  if (!spec.returnPath.startsWith("/") || /^[/\\]{2}|[\\\u0000-\u001f]/.test(spec.returnPath) || spec.returnPath.length > 1000) error("bad_request", "The return path must stay on this site.", 400);
  if (!Number.isSafeInteger(spec.expiresAt) || spec.expiresAt <= Date.now()) error("bad_request", "This checkout has already expired.", 400);
  if (!["snowflakes", "gold", "door"].includes(spec.kind)) error("bad_request", "Choose an available product.", 400);
  const units = spec.kind === "snowflakes" ? Number(spec.units) : 0;
  if (spec.kind === "snowflakes" && (!Number.isSafeInteger(units) || units < 1 || units > 100_000)) error("bad_request", "Choose an available snowflake pack.", 400);
  const calendarId = spec.kind === "snowflakes" ? null : str(spec.calendarId);
  let note: Record<string, unknown> | null = null, noteSlot: number | null = null, door: number | null = null;
  if (calendarId) {
    await calendar(env, calendarId);
    if (spec.kind === "door") { note = normalizePaidNote(spec.note, calendarId); door = Number(note.d); }
    else note = { to: calendarId, from: str(obj(spec.note).from).slice(0, 20) || identity.name || "A friend" };
  } else if (spec.kind !== "snowflakes") error("calendar_not_found", "Choose an available calendar.", 404);
  const existing = await getWaffoOrderForRequest(env, identity.id, spec.requestKey);
  if (existing) {
    if (existing.sku !== spec.sku || existing.provider_product_id !== spec.providerProductId || existing.mode !== spec.mode || existing.amount !== spec.amount || existing.currency !== spec.currency || existing.kind !== spec.kind || existing.units !== units || existing.calendar_id !== calendarId || existing.note_json !== (note ? JSON.stringify(note) : null) || (spec.kind === "door" && spec.noteSlot != null && existing.note_slot !== spec.noteSlot)) error("idempotency_conflict", "This checkout key belongs to a different purchase.");
    return existing;
  }
  await expireWaffoReservations(env);
  if (spec.kind === "door" && calendarId) {
    await normalizeLegacyNoteSlots(env, calendarId, identity.id);
    noteSlot = spec.noteSlot ?? await firstSlot(env, identity.id, calendarId) ?? null;
    if (noteSlot == null) error("slots_full", "You have already used all three notes on this calendar.");
    if (!Number.isInteger(noteSlot) || noteSlot < 0 || noteSlot > 2) error("bad_request", "Choose an available note slot.", 400);
  }
  const now = Date.now(), fulfillmentId = spec.kind === "snowflakes" ? `purchase:${spec.id}` : id();
  const insert = env.DB.prepare("INSERT INTO waffo_orders(id,session_id,request_key,sku,provider_product_id,amount,currency,mode,kind,units,calendar_id,door,note_slot,note_json,status,return_path,binding_key,fulfillment_id,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?)").bind(spec.id, identity.id, spec.requestKey, spec.sku, spec.providerProductId, spec.amount, spec.currency, spec.mode, spec.kind, units, calendarId, door, noteSlot, note ? JSON.stringify(note) : null, spec.returnPath, spec.bindingKey, fulfillmentId, spec.expiresAt, now, now);
  const statements = [insert];
  if (calendarId) statements.push(env.DB.prepare("INSERT INTO waffo_reservations(order_id,kind,calendar_id,door,session_id,note_slot,state,expires_at) VALUES(?,?,?,?,?,?,'held',?)").bind(spec.id, spec.kind, calendarId, door, identity.id, noteSlot, spec.expiresAt));
  try { await env.DB.batch(statements); }
  catch (cause) {
    const concurrent = await getWaffoOrderForRequest(env, identity.id, spec.requestKey);
    if (concurrent) return concurrent;
    throw storageError(cause) || cause;
  }
  return (await getWaffoOrder(env, spec.id))!;
}

export async function setWaffoCheckout(env: ReplicaEnvironment, orderId: string, session: string, checkoutUrl: string, expiresAt: number): Promise<WaffoOrder> {
  if (!str(session) || !Number.isSafeInteger(expiresAt)) error("bad_checkout", "The payment provider returned an invalid checkout.", 502);
  const target = new URL(checkoutUrl);
  if (target.protocol !== "https:" || target.username || target.password) error("bad_checkout", "The payment provider returned an invalid URL.", 502);
  await env.DB.batch([
    env.DB.prepare("UPDATE waffo_orders SET checkout_session_id=?,checkout_url=?,expires_at=?,updated_at=? WHERE id=? AND status='pending' AND (checkout_session_id IS NULL OR checkout_session_id=?)").bind(session, checkoutUrl, expiresAt, Date.now(), orderId, session),
    env.DB.prepare("UPDATE waffo_reservations SET expires_at=? WHERE order_id=? AND state='held'").bind(expiresAt, orderId),
  ]);
  const row = await getWaffoOrder(env, orderId);
  if (!row) error("order_not_found", "This checkout could not be found.", 404);
  if (row.checkout_session_id !== session) error("checkout_conflict", "This order is already bound to another checkout.");
  return row;
}

export async function markWaffoOrderReview(env: ReplicaEnvironment, orderId: string, reason: string, providerOrderId?: string, eventId?: string): Promise<WaffoOrder | null> {
  // Never revoke or repeat an already delivered payment on an anomalous callback.
  await env.DB.batch([
    env.DB.prepare("UPDATE waffo_orders SET status='review',review_reason=?,updated_at=?,paid_at=CASE WHEN ? IS NOT NULL THEN COALESCE(paid_at,?) ELSE paid_at END,event_id=COALESCE(event_id,?),provider_order_id=CASE WHEN provider_order_id IS NULL AND NOT EXISTS(SELECT 1 FROM waffo_orders other WHERE other.mode=waffo_orders.mode AND other.provider_order_id=? AND other.id!=waffo_orders.id) THEN ? ELSE provider_order_id END WHERE id=? AND status!='paid'").bind(reason.slice(0, 200), Date.now(), providerOrderId || null, Date.now(), eventId || null, providerOrderId || null, providerOrderId || null, orderId),
    env.DB.prepare("UPDATE waffo_reservations SET state='released' WHERE order_id=? AND state='held' AND EXISTS(SELECT 1 FROM waffo_orders WHERE id=? AND status='review')").bind(orderId, orderId),
  ]);
  return getWaffoOrder(env, orderId);
}

/** Call only after server-side signature, order binding, currency and money validation. */
export async function fulfillWaffoOrder(env: ReplicaEnvironment, orderId: string, providerOrderId: string, eventId: string): Promise<WaffoOrder> {
  if (!str(providerOrderId) || !str(eventId) || providerOrderId.length > 200 || eventId.length > 200) error("bad_payment", "This payment confirmation is incomplete.", 400);
  const row = await getWaffoOrder(env, orderId);
  if (!row) error("order_not_found", "This checkout could not be found.", 404);
  if (row.status === "paid" || row.status === "review") {
    if (row.provider_order_id && row.provider_order_id !== providerOrderId) error("payment_binding_conflict", "This order already has a different payment.");
    return row;
  }
  await expireWaffoReservations(env);
  if (row.kind === "door" && row.calendar_id) await normalizeLegacyNoteSlots(env, row.calendar_id, row.session_id);
  try {
    await env.DB.prepare("UPDATE waffo_orders SET status='paid',provider_order_id=?,event_id=?,paid_at=?,updated_at=? WHERE id=? AND status IN('pending','expired')").bind(providerOrderId, eventId, Date.now(), Date.now(), orderId).run();
  } catch (cause) {
    const resourceError = storageError(cause);
    if (resourceError) return (await markWaffoOrderReview(env, orderId, resourceError.code, providerOrderId, eventId))!;
    throw cause;
  }
  return (await getWaffoOrder(env, orderId))!;
}

export async function earnDoorSnowflake(request: Request, env: ReplicaEnvironment, identity: ReplicaIdentity, calendarId: string, door: number): Promise<{ total: number; free: number; paid: number }> {
  const cal = await calendar(env, calendarId);
  const own = cal.owner_id === identity.id || Boolean(await env.DB.prepare("SELECT 1 AS yes FROM replica_claims WHERE record_id=? AND session_id=?").bind(calendarId, identity.id).first());
  if (!own) error("forbidden", "Only the calendar owner can open its doors.", 403);
  if (!Number.isInteger(door) || door < 1 || door > 24) error("bad_request", "Choose a door from 1 to 24.", 400);
  let zone = request.headers.get("x-aw-timezone") || "Asia/Shanghai";
  try { new Intl.DateTimeFormat("en", { timeZone: zone }).format(); } catch { zone = "Asia/Shanghai"; }
  const date = (at: number) => Object.fromEntries(new Intl.DateTimeFormat("en", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(at)).map((item) => [item.type, Number(item.value)]));
  const now = date(Date.now()), created = date(cal.created_at);
  if (!(now.year > created.year || (now.year === created.year && now.month === 12 && now.day >= door))) error("door_locked", "This door is not ready to open yet.");
  if (!await env.DB.prepare("SELECT 1 AS yes FROM replica_records WHERE game='door' AND calendar_id=? AND door=? AND deleted_at IS NULL").bind(calendarId, door).first()) error("empty_door", "This door does not contain a note yet.");
  await ensureSnowflakeWallet(env, identity);
  await env.DB.prepare("INSERT OR IGNORE INTO waffo_credit_ledger(id,session_id,delta_free,delta_paid,kind,note,created_at) VALUES(?,?,1,0,'open','Opened an advent door',?)").bind(`open:${calendarId}:${door}`, identity.id, Date.now()).run();
  return readSnowflakes(env, identity);
}
