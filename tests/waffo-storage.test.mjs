import assert from "node:assert/strict";
import test from "node:test";
import { getReplicaSession, handleReplicaApi } from "../lib/replica-api.ts";
import { earnDoorSnowflake, fulfillWaffoOrder, getWaffoOrder, prepareWaffoOrder, readSnowflakes } from "../lib/waffo-storage.ts";
import { createTestClient, createTestEnvironment } from "./d1-fixture.mjs";

const origin = "https://replica.example.test";
const request = (cookie) => new Request(origin, { headers: cookie ? { cookie } : {} });
async function identity(client, env) {
  await client.request("/_p/me");
  return getReplicaSession(request(client.cookie), env);
}
async function calendar(owner) { return (await owner.request("/_p/cal/rec", { data: { name: "Payment fixtures", th: "ginger" } })).data.id; }
function spec(kind, extra = {}) {
  const id = "aw_" + crypto.randomUUID();
  return { id, requestKey: id, sku: kind === "snowflakes" ? "sf20" : kind === "gold" ? "g799" : "wp1a", providerProductId: "test-product", amount: 499, currency: "USD", mode: "test", expiresAt: Date.now() + 60_000, kind, units: kind === "snowflakes" ? 20 : 0, returnPath: "/calendar", bindingKey: crypto.randomUUID(), ...extra };
}
const note = (calendarId, d, w = "classic") => ({ to: calendarId, d, from: "Robin", text: "A real advent note", k: "heart", w });

test("cookie credential is independent of the public SDK id and legacy migration is one-time", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env);
    const who = await identity(owner, fixture.env);
    assert.notEqual(owner.cookie, "aw_session=" + who.id);
    const stolenHeader = await getReplicaSession(new Request(origin, { headers: { "x-gf-v": who.id } }), fixture.env);
    assert.notEqual(stolenHeader.id, who.id);
    const stolenIdCookie = await getReplicaSession(request("aw_session=" + who.id), fixture.env);
    assert.notEqual(stolenIdCookie.id, who.id);
    const legacy = "legacy-cookie-" + "a".repeat(32);
    fixture.sqlite.prepare("INSERT INTO replica_sessions(id,name,created_at,updated_at) VALUES(?,?,?,?)").run(legacy, "Legacy owner", Date.now(), Date.now());
    const [first, second] = await Promise.all([getReplicaSession(request("aw_session=" + legacy), fixture.env), getReplicaSession(request("aw_session=" + legacy), fixture.env)]);
    assert.equal([first, second].filter((value) => value.id === legacy).length, 1);
    const migrated = first.id === legacy ? first : second;
    assert.notEqual(migrated.cookieKey, legacy);
    assert.notEqual((await getReplicaSession(request("aw_session=" + legacy), fixture.env)).id, legacy);
    assert.equal((await getReplicaSession(request("aw_session=" + migrated.cookieKey), fixture.env)).id, legacy);
  } finally { fixture.close(); }
});

test("verified snowflake fulfillment is atomic across duplicate events and public gold bypass is rejected", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env);
    const who = await identity(owner, fixture.env);
    const cal = await calendar(owner);
    const order = await prepareWaffoOrder(fixture.env, who, spec("snowflakes"));
    await Promise.all(Array.from({ length: 8 }, (_, i) => fulfillWaffoOrder(fixture.env, order.id, "provider-snowflake-once", "event-" + i)));
    assert.deepEqual(await readSnowflakes(fixture.env, who), { total: 25, free: 5, paid: 20 });
    assert.equal(fixture.sqlite.prepare("SELECT COUNT(*) AS n FROM waffo_credit_ledger WHERE order_id=?").get(order.id).n, 1);
    const spoof = await owner.request("/_p/gold/rec", { data: { to: cal, from: "Spoof" } });
    assert.equal(spoof.status, 409);
    assert.equal(spoof.data.error, "entitlement_required");
    const gold = await prepareWaffoOrder(fixture.env, who, spec("gold", { calendarId: cal, note: { from: "Robin" } }));
    assert.equal((await owner.request(`/_p/cal/rec/${cal}/delete`, {})).data.error, "calendar_checkout_pending");
    await fulfillWaffoOrder(fixture.env, gold.id, "provider-gold-once", "event-gold");
    await fulfillWaffoOrder(fixture.env, gold.id, "provider-gold-once", "event-gold-again");
    assert.equal((await owner.request(`/_p/cal/board?scope=k:${cal}-gold`)).data.entries.length, 1);
    assert.equal((await owner.request("/_p/cal/unscore", { scope: `k:${cal}-gold` })).status, 409);
    assert.equal((await owner.request(`/_p/cal/board?scope=k:${cal}-gold`)).data.entries.length, 1);
    assert.equal((await getWaffoOrder(fixture.env, gold.id)).fulfillment.record_id, gold.fulfillment_id);
    assert.equal((await readSnowflakes(fixture.env, who)).paid, 20);
  } finally { fixture.close(); }
});

test("cash note reserves its door and author slot, while ordinary notes use a different canonical slot", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env), buyer = createTestClient(handleReplicaApi, fixture.env), friend = createTestClient(handleReplicaApi, fixture.env);
    const cal = await calendar(owner), who = await identity(buyer, fixture.env);
    const order = await prepareWaffoOrder(fixture.env, who, spec("door", { calendarId: cal, note: note(cal, 1, "aurora"), noteSlot: 0 }));
    assert.equal((await friend.request("/_p/door/rec", { data: note(cal, 1) })).data.error, "door_reserved");
    const ordinary = await buyer.request("/_p/door/rec", { data: note(cal, 2), k: "ordinary-retry-key" });
    assert.equal(ordinary.status, 200);
    assert.equal(ordinary.data.note_slot, 1);
    const oldClientScore = await buyer.request("/_p/cal/score", { scope: `rec:${cal}`, score: parseInt(ordinary.data.id, 36) });
    assert.equal(oldClientScore.data.scope, `k:${cal}-2`);
    assert.equal((await buyer.request("/_p/door/rec", { data: note(cal, 2), k: "ordinary-retry-key" })).data.id, ordinary.data.id);
    assert.equal((await readSnowflakes(fixture.env, who)).free, 8);
    await fulfillWaffoOrder(fixture.env, order.id, "provider-paid-door", "event-paid-door");
    await fulfillWaffoOrder(fixture.env, order.id, "provider-paid-door", "event-paid-door-again");
    const paid = (await buyer.request(`/_p/door/rec/${order.fulfillment_id}`)).data;
    assert.equal(paid.data.w, "aurora");
    assert.equal((await buyer.request(`/_p/cal/board?scope=rec:${cal}`)).data.me.score, parseInt(order.fulfillment_id, 36));
    assert.deepEqual(await readSnowflakes(fixture.env, who), { total: 11, free: 11, paid: 0 });
    assert.equal(fixture.sqlite.prepare("SELECT state FROM waffo_reservations WHERE order_id=?").get(order.id).state, "fulfilled");
  } finally { fixture.close(); }
});

test("late valid payments deliver only when the expired reservation is still available", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env), buyer = createTestClient(handleReplicaApi, fixture.env), stranger = createTestClient(handleReplicaApi, fixture.env);
    const cal = await calendar(owner), who = await identity(buyer, fixture.env);
    for (const [day, conflicting] of [[1, false], [2, true]]) {
      const order = await prepareWaffoOrder(fixture.env, who, spec("door", { calendarId: cal, note: note(cal, day, "gold"), noteSlot: day - 1 }));
      fixture.sqlite.prepare("UPDATE waffo_orders SET expires_at=? WHERE id=?").run(Date.now() - 10_000, order.id);
      fixture.sqlite.prepare("UPDATE waffo_reservations SET expires_at=? WHERE order_id=?").run(Date.now() - 10_000, order.id);
      assert.equal((await getWaffoOrder(fixture.env, order.id)).status, "expired");
      if (conflicting) assert.equal((await stranger.request("/_p/door/rec", { data: note(cal, day) })).status, 200);
      const result = await fulfillWaffoOrder(fixture.env, order.id, "provider-late-" + day, "event-late-" + day);
      assert.equal(result.status, conflicting ? "review" : "paid");
      const stored = fixture.sqlite.prepare("SELECT id FROM replica_records WHERE id=?").get(order.fulfillment_id);
      assert.equal(Boolean(stored), !conflicting);
    }
    assert.equal((await readSnowflakes(fixture.env, who)).free, 8);
  } finally { fixture.close(); }
});

test("server balance cannot overspend under concurrent wrapping, and opening earns exactly once", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env), buyer = createTestClient(handleReplicaApi, fixture.env);
    const cal = await calendar(owner), who = await identity(buyer, fixture.env), ownerIdentity = await identity(owner, fixture.env);
    const pack = await prepareWaffoOrder(fixture.env, who, spec("snowflakes"));
    await fulfillWaffoOrder(fixture.env, pack.id, "provider-wrap-pack", "event-wrap-pack");
    const results = await Promise.all([1, 2, 3].map((day) => buyer.request("/_p/door/rec", { data: note(cal, day, "aurora") })));
    assert.equal(results.filter((result) => result.status === 200).length, 2);
    assert.equal(results.filter((result) => result.data.error === "not_enough_credits").length, 1);
    assert.deepEqual(await readSnowflakes(fixture.env, who), { total: 7, free: 3, paid: 4 });
    const accepted = results.find((result) => result.status === 200).data.id;
    const payload = (await buyer.request(`/_p/door/rec/${accepted}`)).data.data;
    assert.equal((await buyer.request(`/_p/door/rec/${accepted}/update`, { data: { w: "crown" } })).data.error, "entitlement_required");
    fixture.sqlite.prepare("UPDATE replica_records SET created_at=? WHERE id=?").run(new Date("2020-01-01").getTime(), cal);
    await earnDoorSnowflake(request(owner.cookie), fixture.env, ownerIdentity, cal, payload.d);
    await earnDoorSnowflake(request(owner.cookie), fixture.env, ownerIdentity, cal, payload.d);
    assert.deepEqual(await readSnowflakes(fixture.env, ownerIdentity), { total: 6, free: 6, paid: 0 });
    await assert.rejects(() => earnDoorSnowflake(request(buyer.cookie), fixture.env, who, cal, payload.d), (failure) => failure.code === "forbidden");
  } finally { fixture.close(); }
});

test("the additive migration preserves legacy styled notes, gold boards and author slots", async () => {
  const fixture = createTestEnvironment({ maxMigration: 0 });
  try {
    const token = "legacy-owner-" + "z".repeat(32), cal = "legacycal1", gift = "legacygold", door = "legacynote";
    const now = new Date("2020-01-01").getTime();
    fixture.sqlite.prepare("INSERT INTO replica_sessions(id,name,created_at,updated_at) VALUES(?,?,?,?)").run(token, "Legacy", now, now);
    const insert = fixture.sqlite.prepare("INSERT INTO replica_records(id,game,owner_id,data_json,secret_json,calendar_id,door,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)");
    insert.run(cal, "cal", token, JSON.stringify({ name: "Legacy", th: "royal" }), "{}", null, null, now, now);
    insert.run(door, "door", token, JSON.stringify(note(cal, 1, "aurora")), "{}", cal, 1, now, now);
    insert.run(gift, "gold", token, JSON.stringify({ to: cal, from: "A friend" }), "{}", null, null, now, now);
    const score = fixture.sqlite.prepare("INSERT INTO replica_scores(id,game,scope,session_id,name,score,created_at,updated_at) VALUES(?,'cal',?,?,?,?,?,?)");
    score.run("legacy-note-score", `k:${cal}-2`, token, "Robin", parseInt(door, 36), now, now);
    score.run("legacy-gold-score", `k:${cal}-gold`, token, "A friend", parseInt(gift, 36), now, now);
    fixture.migrate();
    const who = await getReplicaSession(request("aw_session=" + token), fixture.env);
    const call = (path) => handleReplicaApi(new Request(origin + path, { headers: { cookie: "aw_session=" + who.cookieKey } }), fixture.env).then((response) => response.json());
    assert.equal((await call(`/_p/door/rec/${door}`)).data.w, "aurora");
    assert.equal((await call(`/_p/cal/board?scope=k:${cal}-gold`)).entries.length, 1);
    const created = await handleReplicaApi(new Request(origin + "/_p/door/rec", { method: "POST", headers: { cookie: "aw_session=" + who.cookieKey, "content-type": "application/json" }, body: JSON.stringify({ data: note(cal, 2) }) }), fixture.env);
    assert.equal(created.status, 200);
    assert.equal((await created.json()).note_slot, 0);
    assert.equal(fixture.sqlite.prepare("SELECT note_slot FROM replica_records WHERE id=?").get(door).note_slot, 1);
    assert.deepEqual(await readSnowflakes(fixture.env, who), { total: 8, free: 8, paid: 0 });
  } finally { fixture.close(); }
});
