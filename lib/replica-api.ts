/** Independent, persistent implementation of the public GFS browser protocol. */
import { normalizeLegacyNoteSlots, readSnowflakes, storageError, WaffoStorageError } from "./waffo-storage";
export interface ReplicaEnvironment { DB: D1Database }
export interface ReplicaIdentity { id: string; cookieKey: string; name: string; createdAt: number; isNew: boolean; secure: boolean }
type JsonObject = Record<string, any>;
interface StoredRecord {
  id: string; game: string; owner_id: string; data_json: string; secret_json: string;
  owner_key: string | null; calendar_id: string | null; door: number | null;
  request_key: string | null; created_at: number; updated_at: number; deleted_at: number | null;
  note_slot: number | null;
}
interface ScoreRow { id: string; game: string; scope: string; session_id: string; name: string; score: number; created_at: number; updated_at: number }

const COOKIE = "aw_session";
const ID = /^[a-z0-9]{10}$/;
const GAME = /^[a-zA-Z0-9_-]{1,40}$/;
const THEMES = new Set(["ginger", "snow", "candy", "aurora", "royal", "plum"]);
const ICONS = new Set(["star", "gift", "bell", "tree", "heart", "snow", "cocoa", "candy"]);
const WRAPS = new Set(["classic", "gold", "frost", "aurora", "cocoa", "wreath", "globe", "ginger", "crown", "deer"]);
const encoder = new TextEncoder();

class ApiError extends Error {
  constructor(public code: string, message: string, public status = 400) { super(message); }
}
function fail(code: string, message: string, status = 400): never { throw new ApiError(code, message, status); }
function object(value: unknown): JsonObject { return value && typeof value === "object" && !Array.isArray(value) ? value as JsonObject : {}; }
function text(value: unknown, length = 200): string { return typeof value === "string" ? value.trim().slice(0, length) : ""; }
function randomToken(bytes = 32): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  return btoa(String.fromCharCode(...values)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function recordId(): string {
  return [...crypto.getRandomValues(new Uint8Array(10))].map((n) => "0123456789abcdefghijklmnopqrstuvwxyz"[n % 36]).join("");
}
function defaultName(identity: ReplicaIdentity): string { return `Player ${identity.id.slice(0, 4)}`; }
function normalizeSecret(value: unknown): string { return text(value, 400).toLowerCase().replace(/\s+/g, " "); }
async function secretDigest(id: string, field: string, value: unknown): Promise<string> {
  const material = await crypto.subtle.importKey("raw", encoder.encode(normalizeSecret(value)), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: encoder.encode(`advent-replica:${id}:${field}`), iterations: 100_000, hash: "SHA-256" }, material, 256);
  return [...new Uint8Array(bits)].map((n) => n.toString(16).padStart(2, "0")).join("");
}

/** Session helper shared with comments, support and optional-service adapters. */
export async function getReplicaSession(request: Request, env: ReplicaEnvironment): Promise<ReplicaIdentity> {
  const cookie = /(?:^|;\s*)aw_session=([A-Za-z0-9_-]{32,80})(?:;|$)/.exec(request.headers.get("cookie") || "")?.[1];
  const secure = new URL(request.url).protocol === "https:";
  if (cookie) {
    const row = await env.DB.prepare("SELECT id,cookie_key,name,created_at FROM replica_sessions WHERE cookie_key=?").bind(cookie).first<{ id: string; cookie_key: string; name: string; created_at: number }>();
    if (row) return { id: row.id, cookieKey: row.cookie_key, name: row.name, createdAt: row.created_at, isNew: false, secure };
    // One-time migration accepts only the old HttpOnly cookie, never the SDK's
    // URL/header visitor id. Once claimed, that old id is permanently retired.
    const migratedKey = randomToken();
    const migrated = await env.DB.prepare("UPDATE replica_sessions SET cookie_key=? WHERE id=? AND cookie_key IS NULL").bind(migratedKey, cookie).run();
    if (migrated.meta.changes) {
      const legacy = await env.DB.prepare("SELECT id,name,created_at FROM replica_sessions WHERE cookie_key=?").bind(migratedKey).first<{ id: string; name: string; created_at: number }>();
      if (legacy) return { id: legacy.id, cookieKey: migratedKey, name: legacy.name, createdAt: legacy.created_at, isNew: false, secure };
    }
  }
  const id = randomToken(), cookieKey = randomToken();
  const now = Date.now();
  await env.DB.prepare("INSERT INTO replica_sessions(id,cookie_key,name,created_at,updated_at) VALUES(?,?,?,?,?)").bind(id, cookieKey, "", now, now).run();
  return { id, cookieKey, name: "", createdAt: now, isNew: true, secure };
}

export function replicaJson(data: unknown, identity: ReplicaIdentity, status = 200): Response {
  return Response.json(data, { status, headers: {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "x-gf-v": identity.id,
    "Set-Cookie": `${COOKIE}=${identity.cookieKey}; Path=/; Max-Age=31536000; HttpOnly; SameSite=Lax${identity.secure ? "; Secure" : ""}`,
  } });
}
export async function readReplicaKV<T>(env: ReplicaEnvironment, key: string, fallback: T): Promise<T> {
  const row = await env.DB.prepare("SELECT value FROM replica_kv WHERE key=?").bind(key).first<{ value: string }>();
  if (!row) return fallback;
  try { return JSON.parse(row.value) as T; } catch { return fallback; }
}
export async function writeReplicaKV(env: ReplicaEnvironment, key: string, value: unknown): Promise<void> {
  await env.DB.prepare("INSERT INTO replica_kv(key,value,updated_at) VALUES(?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(key, JSON.stringify(value), Date.now()).run();
}

async function body(request: Request): Promise<JsonObject> {
  if (Number(request.headers.get("content-length") || 0) > 24_000) fail("too_large", "This request is too large.", 413);
  const raw = await request.text();
  if (raw.length > 24_000) fail("too_large", "This request is too large.", 413);
  try { return object(JSON.parse(raw || "{}")); } catch { return fail("bad_request", "Please send valid JSON."); }
}
async function getRecord(env: ReplicaEnvironment, game: string, id: string): Promise<StoredRecord> {
  if (!ID.test(id)) fail("not_found", "This calendar or note could not be found.", 404);
  const row = await env.DB.prepare("SELECT * FROM replica_records WHERE game=? AND id=? AND deleted_at IS NULL").bind(game, id).first<StoredRecord>();
  if (!row) fail("not_found", "This calendar or note could not be found.", 404);
  return row;
}
async function ownsRecord(env: ReplicaEnvironment, identity: ReplicaIdentity, record: StoredRecord): Promise<boolean> {
  if (record.owner_id === identity.id) return true;
  return Boolean(await env.DB.prepare("SELECT 1 AS yes FROM replica_claims WHERE record_id=? AND session_id=?").bind(record.id, identity.id).first());
}
async function requireOwner(env: ReplicaEnvironment, identity: ReplicaIdentity, record: StoredRecord): Promise<void> {
  if (!await ownsRecord(env, identity, record)) fail("forbidden", "Open this calendar with its owner link or password first.", 403);
}
async function claimRecord(env: ReplicaEnvironment, identity: ReplicaIdentity, record: StoredRecord): Promise<void> {
  await env.DB.prepare("INSERT OR IGNORE INTO replica_claims(record_id,session_id,created_at) VALUES(?,?,?)").bind(record.id, identity.id, Date.now()).run();
}
function dateParts(request: Request, at = Date.now()): { year: number; month: number; day: number } {
  // The browser sends its IANA time zone. Existing clients fall back to Shanghai.
  const requested = request.headers.get("x-aw-timezone") || "Asia/Shanghai";
  let zone = requested;
  try { new Intl.DateTimeFormat("en", { timeZone: zone }).format(); } catch { zone = "Asia/Shanghai"; }
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "numeric", day: "numeric" }).formatToParts(new Date(at)).map((part) => [part.type, part.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day) };
}
async function publicRecord(env: ReplicaEnvironment, identity: ReplicaIdentity, record: StoredRecord, request: Request): Promise<JsonObject> {
  const mine = await ownsRecord(env, identity, record);
  let data = object(JSON.parse(record.data_json));
  if (record.game === "door" || record.game === "song") {
    let canRead = mine;
    try {
      const calendar = await getRecord(env, "cal", String(data.to));
      if (await ownsRecord(env, identity, calendar)) {
        const today = dateParts(request);
        const year = dateParts(request, calendar.created_at).year;
        canRead = canRead || today.year > year || (today.year === year && today.month === 12 && today.day >= Number(data.d));
      }
    } catch { /* Missing calendars do not reveal their notes. */ }
    if (!canRead) {
      data = { to: data.to, d: data.d, k: data.k, w: data.w, from: data.anon ? "Anonymous" : data.from, anon: Boolean(data.anon), locked: true };
    }
  }
  return { id: record.id, created_at: record.created_at, mine, data };
}
async function hashSecrets(id: string, raw: JsonObject): Promise<JsonObject> {
  const secret: JsonObject = {};
  for (const field of ["pw", "qa"]) if (typeof raw[field] === "string" && raw[field].trim()) secret[field] = await secretDigest(id, field, raw[field]);
  return secret;
}
function validateRecordData(game: string, input: unknown): JsonObject {
  const data = { ...object(input) };
  if (JSON.stringify(data).length > 12_000) fail("bad_request", "That calendar contains too much data.");
  if (game === "cal") {
    const name = text(data.name, 40);
    if (!name) fail("bad_request", "Please enter a calendar name.");
    if (typeof data.th !== "string" || !THEMES.has(data.th)) data.th = "ginger";
    data.name = name;
  } else if (["door", "song", "gold"].includes(game)) {
    if (!ID.test(String(data.to || ""))) fail("bad_request", "Choose a valid calendar.");
    if (game === "door") {
      const note = text(data.text, 201);
      if (!note || note.length > 200) fail("bad_request", "A note must contain 1 to 200 characters.");
      const from = data.anon ? "Anonymous" : text(data.from, 20);
      if (!from) fail("bad_request", "Please enter your name.");
      if (!Number.isInteger(data.d) || data.d < 1 || data.d > 24) fail("bad_request", "Choose a door from 1 to 24.");
      if (/\b(?:https?:\/\/|www\.)/i.test(note) || /\b(?:https?:\/\/|www\.)/i.test(from)) fail("bad_request", "Notes cannot contain links.");
      if (data.w != null && !WRAPS.has(data.w)) fail("bad_request", "Choose one of the available gift styles.");
      data.text = note; data.from = from; data.k = ICONS.has(data.k) ? data.k : "star";
      if (data.anon) { data.from = "Anonymous"; delete data.back; }
      delete data.locked;
    }
  }
  return data;
}

async function createRecord(env: ReplicaEnvironment, identity: ReplicaIdentity, game: string, input: JsonObject): Promise<JsonObject> {
  const key = typeof input.k === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(input.k) ? input.k : null;
  if (key) {
    const existing = await env.DB.prepare("SELECT id,created_at,owner_key,note_slot FROM replica_records WHERE owner_id=? AND game=? AND request_key=? AND deleted_at IS NULL").bind(identity.id, game, key).first<{ id: string; created_at: number; owner_key: string | null; note_slot: number | null }>();
    if (existing) return { id: existing.id, created_at: existing.created_at, ...(existing.note_slot != null ? { note_slot: existing.note_slot, credits: await readSnowflakes(env, identity) } : {}), ...(input.owner_key && existing.owner_key ? { owner_key: existing.owner_key } : {}) };
  }
  if (game === "gold") fail("entitlement_required", "Golden calendars must be completed through verified checkout.", 409);
  const data = validateRecordData(game, input.data);
  if (["door", "song", "gold"].includes(game)) await getRecord(env, "cal", data.to);
  const id = recordId();
  const now = Date.now();
  const ownerKey = input.owner_key ? randomToken() : null;
  const secret = await hashSecrets(id, object(input.secret));
  const values = [id, game, identity.id, JSON.stringify(data), JSON.stringify(secret), ownerKey, game === "door" ? data.to : null, game === "door" ? data.d : null, key, now, now];
  try {
    if (game === "door") {
      await normalizeLegacyNoteSlots(env, data.to, identity.id);
      const result = await env.DB.prepare("INSERT INTO replica_records(id,game,owner_id,data_json,secret_json,owner_key,calendar_id,door,request_key,created_at,updated_at,note_slot) SELECT ?,?,?,?,?,?,?,?,?,?,?,s.slot FROM (SELECT 0 AS slot UNION ALL SELECT 1 UNION ALL SELECT 2) s WHERE NOT EXISTS(SELECT 1 FROM replica_records WHERE game='door' AND calendar_id=? AND owner_id=? AND note_slot=s.slot AND deleted_at IS NULL) AND NOT EXISTS(SELECT 1 FROM waffo_reservations WHERE kind='door' AND calendar_id=? AND session_id=? AND note_slot=s.slot AND state='held' AND expires_at>?) ORDER BY s.slot LIMIT 1").bind(...values, data.to, identity.id, data.to, identity.id, now).run();
      if (!result.meta.changes) fail("slots_full", "Your three note slots are already filled or in checkout.", 409);
    } else {
      await env.DB.prepare("INSERT INTO replica_records(id,game,owner_id,data_json,secret_json,owner_key,calendar_id,door,request_key,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)").bind(...values).run();
    }
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const paymentError = storageError(error);
    if (paymentError) throw paymentError;
    if (/unique|constraint/i.test(String(error))) {
      if (key) {
        const existing = await env.DB.prepare("SELECT id,created_at FROM replica_records WHERE owner_id=? AND game=? AND request_key=? AND deleted_at IS NULL").bind(identity.id, game, key).first();
        if (existing) return existing;
      }
      fail("door_taken", "Someone has just filled that door. Please choose another one.", 409);
    }
    throw error;
  }
  const slot = game === "door" ? await env.DB.prepare("SELECT note_slot FROM replica_records WHERE id=?").bind(id).first<{ note_slot: number }>() : null;
  return { id, created_at: now, ...(slot ? { note_slot: slot.note_slot, credits: await readSnowflakes(env, identity) } : {}), ...(ownerKey ? { owner_key: ownerKey } : {}) };
}

async function deleteRecord(env: ReplicaEnvironment, record: StoredRecord): Promise<void> {
  const statements = [env.DB.prepare("UPDATE replica_records SET deleted_at=?,calendar_id=NULL,door=NULL,updated_at=? WHERE id=?").bind(Date.now(), Date.now(), record.id)];
  if (record.game === "cal") {
    statements.push(env.DB.prepare("UPDATE replica_records SET deleted_at=?,calendar_id=NULL,door=NULL,updated_at=? WHERE calendar_id=?").bind(Date.now(), Date.now(), record.id));
    statements.push(env.DB.prepare("DELETE FROM replica_scores WHERE game='cal' AND (scope=? OR scope LIKE ?)").bind(`rec:${record.id}`, `k:${record.id}-%`));
  } else {
    statements.push(env.DB.prepare("DELETE FROM replica_scores WHERE game='cal' AND score=?").bind(parseInt(record.id, 36)));
  }
  await env.DB.batch(statements);
}

async function recordRoute(request: Request, env: ReplicaEnvironment, identity: ReplicaIdentity, game: string, parts: string[], input: JsonObject, url: URL): Promise<JsonObject> {
  const id = parts[0];
  const action = parts[1];
  if (!id) {
    if (request.method === "POST") return createRecord(env, identity, game, input);
    if (request.method === "GET" && url.searchParams.get("mine") === "1") {
      const rows = await env.DB.prepare("SELECT r.* FROM replica_records r WHERE r.game=? AND r.deleted_at IS NULL AND (r.owner_id=? OR EXISTS(SELECT 1 FROM replica_claims c WHERE c.record_id=r.id AND c.session_id=?)) ORDER BY r.created_at DESC LIMIT 100").bind(game, identity.id, identity.id).all<StoredRecord>();
      return { items: await Promise.all(rows.results.map((row) => publicRecord(env, identity, row, request))) };
    }
    fail("bad_request", "Choose a record.");
  }
  const record = await getRecord(env, game, id);
  if (!action && request.method === "GET") return publicRecord(env, identity, record, request);
  if (request.method !== "POST") fail("method_not_allowed", "Use POST for this action.", 405);
  if (action === "check" || action === "claim") {
    const secret = object(JSON.parse(record.secret_json));
    let ok = await ownsRecord(env, identity, record);
    if (!ok && typeof input.key === "string" && record.owner_key) ok = input.key === record.owner_key;
    if (!ok && (input.field === "pw" || input.field === "qa") && typeof input.value === "string" && secret[input.field]) ok = secret[input.field] === await secretDigest(record.id, input.field, input.value);
    if (ok) {
      await claimRecord(env, identity, record);
      return action === "check" ? { ok: true } : publicRecord(env, identity, record, request);
    }
    if (action === "check") return { ok: false };
    fail("wrong", "That owner link or answer does not match.", 403);
  }
  if (action === "report") {
    await writeReplicaKV(env, `report:${record.id}:${identity.id}`, { record: record.id, game, reason: text(input.reason, 500), created_at: Date.now() });
    return { ok: true, received: true };
  }
  await requireOwner(env, identity, record);
  if (action === "owner_key") {
    const key = !record.owner_key || input.reset ? randomToken() : record.owner_key;
    if (key !== record.owner_key) await env.DB.prepare("UPDATE replica_records SET owner_key=?,updated_at=? WHERE id=?").bind(key, Date.now(), id).run();
    return { owner_key: key };
  }
  if (action === "delete") { await deleteRecord(env, record); return { ok: true }; }
  if (action === "remove") {
    const entry = typeof input.entry === "string" ? input.entry : "";
    const score = await env.DB.prepare("SELECT * FROM replica_scores WHERE id=? AND game=? AND scope=?").bind(entry, game, `rec:${id}`).first<ScoreRow>();
    if (!score) fail("not_found", "That note could not be found.", 404);
    const noteId = Math.round(score.score).toString(36).padStart(10, "0");
    const note = await getRecord(env, "door", noteId);
    if (JSON.parse(note.data_json).to !== id) fail("forbidden", "That note belongs to a different calendar.", 403);
    await deleteRecord(env, note);
    return { ok: true };
  }
  if (action === "update") {
    const previous = object(JSON.parse(record.data_json));
    const patch = object(input.data);
    if (game === "gold" && Object.keys(patch).length) fail("entitlement_required", "A purchased golden gift cannot be moved or modified.", 409);
    if (game === "door" && patch.w != null && (patch.w || "classic") !== (previous.w || "classic")) fail("entitlement_required", "Choose gift wrapping when writing the note.", 409);
    if (game === "cal" && patch.name && patch.name !== previous.name) fail("bad_request", "A calendar name cannot be changed after creation.");
    const data = validateRecordData(game, { ...previous, ...patch });
    const secret = { ...object(JSON.parse(record.secret_json)), ...await hashSecrets(id, object(input.secret)) };
    if (game === "door" && (data.to !== previous.to || data.d !== previous.d)) fail("bad_request", "Choose a new door by deleting and rewriting the note.");
    await env.DB.prepare("UPDATE replica_records SET data_json=?,secret_json=?,updated_at=? WHERE id=?").bind(JSON.stringify(data), JSON.stringify(secret), Date.now(), id).run();
    return publicRecord(env, identity, { ...record, data_json: JSON.stringify(data), secret_json: JSON.stringify(secret), updated_at: Date.now() }, request);
  }
  fail("not_found", "That action could not be found.", 404);
}

function scopeValue(value: unknown): string {
  const result = text(value, 160) || "all";
  if (!/^[a-zA-Z0-9:_.,-]{1,160}$/.test(result)) fail("bad_request", "Choose a valid score board.");
  return result;
}
async function scoreBoard(env: ReplicaEnvironment, identity: ReplicaIdentity, game: string, scope: string, limit: number): Promise<JsonObject> {
  const rows = await env.DB.prepare("SELECT * FROM replica_scores WHERE game=? AND scope=? ORDER BY score DESC,created_at ASC LIMIT ?").bind(game, scope, limit).all<ScoreRow>();
  const count = await env.DB.prepare("SELECT COUNT(*) AS count FROM replica_scores WHERE game=? AND scope=?").bind(game, scope).first<{ count: number }>();
  const entry = (row: ScoreRow, i?: number) => ({ entry: row.id, name: row.name || `Player ${row.session_id.slice(0, 4)}`, score: row.score, me: row.session_id === identity.id, ...(i == null ? {} : { rank: i + 1 }) });
  const mine = await env.DB.prepare("SELECT * FROM replica_scores WHERE game=? AND scope=? AND session_id=?").bind(game, scope, identity.id).first<ScoreRow>();
  return { game, scope, order: "desc", unit: game === "cal" ? "note" : "points", players: count?.count || 0, entries: rows.results.map((row, i) => entry(row, i)), me: mine ? entry(mine) : null };
}
async function postScore(env: ReplicaEnvironment, identity: ReplicaIdentity, game: string, input: JsonObject): Promise<JsonObject> {
  let scope = scopeValue(input.scope);
  if (!Number.isSafeInteger(input.score) || input.score < 0) fail("bad_request", "Choose a valid score.");
  let name = identity.name || defaultName(identity);
  if (game === "cal") {
    const match = /^(?:rec:([a-z0-9]{10})|k:([a-z0-9]{10})-(2|3|gold|s\d{1,2}))$/.exec(scope);
    if (!match) fail("bad_request", "Choose a calendar score board.");
    const id = input.score.toString(36).padStart(10, "0");
    const note = await getRecord(env, match[3] === "gold" ? "gold" : match[3]?.startsWith("s") ? "song" : "door", id);
    if (note.owner_id !== identity.id) fail("forbidden", "You can only share your own note.", 403);
    const data = object(JSON.parse(note.data_json));
    if (data.to !== (match[1] || match[2])) fail("bad_request", "That note belongs to a different calendar.");
    await getRecord(env, "cal", data.to);
    if (note.game === "door") {
      await normalizeLegacyNoteSlots(env, data.to, identity.id);
      const canonical = await env.DB.prepare("SELECT note_slot FROM replica_records WHERE id=?").bind(note.id).first<{ note_slot: number }>();
      if (canonical?.note_slot != null) scope = canonical.note_slot === 0 ? `rec:${data.to}` : `k:${data.to}-${canonical.note_slot + 1}`;
    }
    name = data.anon ? "Anonymous" : text(data.from, 40);
    const old = await env.DB.prepare("SELECT score FROM replica_scores WHERE game=? AND scope=? AND session_id=?").bind(game, scope, identity.id).first<{ score: number }>();
    if (old && old.score !== input.score) fail("slots_full", "You have already filled this slot.", 409);
  }
  const now = Date.now();
  await env.DB.prepare("INSERT INTO replica_scores(id,game,scope,session_id,name,score,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(game,scope,session_id) DO UPDATE SET score=MAX(replica_scores.score,excluded.score),name=excluded.name,updated_at=excluded.updated_at").bind(randomToken(12), game, scope, identity.id, name, input.score, now, now).run();
  return { ok: true, game, scope, score: input.score };
}
async function tally(env: ReplicaEnvironment, identity: ReplicaIdentity, game: string, scope: string, field: string): Promise<JsonObject> {
  const rows = await env.DB.prepare("SELECT field,choice,COUNT(*) AS count FROM replica_tallies WHERE game=? AND scope=? GROUP BY field,choice").bind(game, scope).all<{ field: string; choice: string; count: number }>();
  const myRows = await env.DB.prepare("SELECT field,choice FROM replica_tallies WHERE game=? AND scope=? AND session_id=?").bind(game, scope, identity.id).all<{ field: string; choice: string }>();
  const fields: JsonObject = {};
  for (const row of rows.results) {
    fields[row.field] ||= { counts: {}, total: 0, mine: null };
    fields[row.field].counts[row.choice] = row.count;
    fields[row.field].total += row.count;
  }
  for (const row of myRows.results) { fields[row.field] ||= { counts: {}, total: 0, mine: null }; fields[row.field].mine = row.choice; }
  return field ? { game, scope, field, counted: true, ...(fields[field] || { counts: {}, total: 0, mine: null }) } : { game, scope, fields };
}

export async function handleReplicaApi(request: Request, env: ReplicaEnvironment): Promise<Response | null> {
  const url = new URL(request.url);
  if (!url.pathname.startsWith("/_p/") || url.pathname === "/_p/sdk.js") return null;
  if (!env.DB) return Response.json({ error: "database_unavailable", message: "The calendar database is not connected." }, { status: 503 });
  // Keep state-changing cross-origin requests out while permitting anonymous sharing.
  const origin = request.headers.get("origin");
  if (request.method !== "GET" && origin && origin !== url.origin) return Response.json({ error: "forbidden", message: "Please open this calendar on its own website." }, { status: 403 });
  const identity = await getReplicaSession(request, env);
  try {
    if (!["GET", "POST"].includes(request.method)) fail("method_not_allowed", "Use GET or POST.", 405);
    const input = request.method === "POST" ? await body(request) : {};
    const parts = url.pathname.split("/").filter(Boolean).slice(1);
    if (parts[0] === "me") {
      if (request.method === "POST") {
        const name = text(input.name, 40);
        await env.DB.prepare("UPDATE replica_sessions SET name=?,updated_at=? WHERE id=?").bind(name, Date.now(), identity.id).run();
        identity.name = name;
      }
      return replicaJson({ name: identity.name, default_name: defaultName(identity), member: false }, identity);
    }
    const [game, operation, ...rest] = parts;
    if (!GAME.test(game || "")) fail("bad_request", "Choose a valid game.");
    let result: unknown;
    if (operation === "rec") result = await recordRoute(request, env, identity, game, rest, input, url);
    else if (operation === "save") {
      if (request.method === "POST") {
        const serialized = JSON.stringify(input.value ?? null);
        if (serialized.length > 16_000) fail("too_large", "This saved game is too large.", 413);
        await env.DB.prepare("INSERT INTO replica_saves(game,session_id,value,updated_at) VALUES(?,?,?,?) ON CONFLICT(game,session_id) DO UPDATE SET value=excluded.value,updated_at=excluded.updated_at").bind(game, identity.id, serialized, Date.now()).run();
        result = { ok: true, value: input.value ?? null };
      } else {
        const row = await env.DB.prepare("SELECT value FROM replica_saves WHERE game=? AND session_id=?").bind(game, identity.id).first<{ value: string }>();
        result = { value: row ? JSON.parse(row.value) : null };
      }
    } else if (operation === "board" || operation === "boards") {
      if (request.method !== "GET") fail("method_not_allowed", "Use GET for a score board.", 405);
      const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit")) || 100));
      result = operation === "board" ? await scoreBoard(env, identity, game, scopeValue(url.searchParams.get("scope")), limit) : { boards: await Promise.all((url.searchParams.get("scopes") || "all").split(",").slice(0, 12).map((scope) => scoreBoard(env, identity, game, scopeValue(scope), limit))) };
    } else if (operation === "score") {
      if (request.method !== "POST") fail("method_not_allowed", "Use POST to save a score.", 405);
      result = await postScore(env, identity, game, input);
    } else if (operation === "unscore") {
      if (request.method !== "POST") fail("method_not_allowed", "Use POST to remove a score.", 405);
      if (game === "cal") {
        const entry = await env.DB.prepare("SELECT score FROM replica_scores WHERE game='cal' AND scope=? AND session_id=?").bind(scopeValue(input.scope), identity.id).first<{ score: number }>();
        if (entry) {
          const linked = await env.DB.prepare("SELECT 1 AS yes FROM replica_records WHERE id=? AND game IN('door','gold') AND deleted_at IS NULL").bind(entry.score.toString(36).padStart(10, "0")).first();
          if (linked) fail("entitlement_required", "Delete your note using its note controls instead of removing its calendar link.", 409);
        }
      }
      await env.DB.prepare("DELETE FROM replica_scores WHERE game=? AND scope=? AND session_id=?").bind(game, scopeValue(input.scope), identity.id).run();
      result = { ok: true };
    } else if (operation === "tally") {
      const scope = scopeValue(request.method === "POST" ? input.scope : url.searchParams.get("scope"));
      const field = request.method === "POST" ? text(input.field, 100) : "";
      if (request.method === "POST") {
        if (!field) fail("bad_request", "Choose a tally field.");
        if (input.choice == null) await env.DB.prepare("DELETE FROM replica_tallies WHERE game=? AND scope=? AND field=? AND session_id=?").bind(game, scope, field, identity.id).run();
        else await env.DB.prepare("INSERT INTO replica_tallies(game,scope,field,session_id,choice,updated_at) VALUES(?,?,?,?,?,?) ON CONFLICT(game,scope,field,session_id) DO UPDATE SET choice=excluded.choice,updated_at=excluded.updated_at").bind(game, scope, field, identity.id, text(String(input.choice), 100), Date.now()).run();
      }
      result = await tally(env, identity, game, scope, field);
    } else if (operation === "run") {
      if (request.method !== "POST") fail("method_not_allowed", "Use POST to start a game.", 405);
      result = { run: randomToken(16), seed: crypto.getRandomValues(new Uint32Array(1))[0], created_at: Date.now() };
    } else if (operation === "claim") result = { claimed: false, available: false, keep: false };
    else fail("not_found", "This endpoint could not be found.", 404);
    return replicaJson(result, identity);
  } catch (error) {
    if (error instanceof ApiError || error instanceof WaffoStorageError) return replicaJson({ error: error.code, message: error.message }, identity, error.status);
    const paymentError = storageError(error);
    if (paymentError) return replicaJson({ error: paymentError.code, message: paymentError.message }, identity, paymentError.status);
    console.error("replica-api request failed", error instanceof Error ? error.message : "unknown error");
    return replicaJson({ error: "busy", message: "We could not save that just now. Please try again." }, identity, 503);
  }
}
