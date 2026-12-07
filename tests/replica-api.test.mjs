import test from "node:test";
import assert from "node:assert/strict";
import { getReplicaSession, handleReplicaApi } from "../lib/replica-api.ts";
import { fulfillWaffoOrder, prepareWaffoOrder } from "../lib/waffo-storage.ts";
import { createTestClient, createTestEnvironment } from "./d1-fixture.mjs";

test("independent calendars, anonymous friends, boards and owner recovery", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env);
    const friend = createTestClient(handleReplicaApi, fixture.env);
    const stranger = createTestClient(handleReplicaApi, fixture.env);
    const recovery = createTestClient(handleReplicaApi, fixture.env);
    const first = await owner.request("/_p/me");
    assert.equal(first.status, 200);
    assert.match(first.response.headers.get("set-cookie"), /HttpOnly; SameSite=Lax; Secure/);
    const created = await owner.request("/_p/cal/rec", { data: { name: "Snow Friends", th: "aurora" }, secret: { pw: "test-private-42" }, k: "idempotent-calendar" });
    assert.equal(created.status, 200);
    const id = created.data.id;
    assert.match(id, /^[a-z0-9]{10}$/);
    assert(Number.isSafeInteger(parseInt(id, 36)));
    const duplicate = await owner.request("/_p/cal/rec", { data: { name: "Snow Friends", th: "aurora" }, k: "idempotent-calendar" });
    assert.equal(duplicate.data.id, id);
    assert.equal((await owner.request(`/_p/cal/rec/${id}`)).data.mine, true);
    assert.equal((await friend.request(`/_p/cal/rec/${id}`)).data.mine, false);
    assert.equal((await friend.request(`/_p/cal/rec/${id}/delete`, {})).status, 403);

    const note = await friend.request("/_p/door/rec", { data: { to: id, d: 1, from: "Robin", text: "A private Christmas memory", k: "heart" }, k: "idempotent-note" });
    assert.equal(note.status, 200);
    const score = parseInt(note.data.id, 36);
    assert.equal((await friend.request("/_p/cal/score", { scope: `rec:${id}`, score })).status, 200);
    const board = await owner.request(`/_p/cal/board?scope=rec:${id}`);
    assert.equal(board.data.entries.length, 1);
    assert.equal(board.data.entries[0].name, "Robin");
    assert.equal(board.data.entries[0].score, score);
    assert.equal((await friend.request(`/_p/cal/board?scope=rec:${id}`)).data.me.score, score);
    assert.equal((await friend.request(`/_p/door/rec/${note.data.id}`)).data.data.text, "A private Christmas memory");
    assert.equal((await stranger.request(`/_p/door/rec/${note.data.id}`)).data.data.text, undefined);

    fixture.sqlite.prepare("UPDATE replica_records SET created_at=? WHERE id=?").run(new Date("2099-01-01").getTime(), id);
    const future = await owner.request(`/_p/door/rec/${note.data.id}`);
    assert.equal(future.data.data.locked, true);
    assert.equal(future.data.data.text, undefined);
    fixture.sqlite.prepare("UPDATE replica_records SET created_at=? WHERE id=?").run(new Date("2020-01-01").getTime(), id);
    assert.equal((await owner.request(`/_p/door/rec/${note.data.id}`)).data.data.text, "A private Christmas memory");

    assert.equal((await recovery.request(`/_p/cal/rec/${id}/check`, { field: "pw", value: "wrong" })).data.ok, false);
    assert.equal((await recovery.request(`/_p/cal/rec/${id}/check`, { field: "pw", value: "test-private-42" })).data.ok, true);
    assert.equal((await recovery.request(`/_p/cal/rec/${id}`)).data.mine, true);
    assert.equal((await recovery.request(`/_p/cal/rec/${id}/update`, { data: { th: "plum" } })).data.data.th, "plum");
    const key = (await recovery.request(`/_p/cal/rec/${id}/owner_key`, {})).data.owner_key;
    assert(key.length >= 32);
    assert.equal((await stranger.request(`/_p/cal/rec/${id}/claim`, { key })).data.mine, true);
    const secret = fixture.sqlite.prepare("SELECT secret_json FROM replica_records WHERE id=?").get(id).secret_json;
    assert(!secret.includes("test-private-42"));
    assert.equal((await stranger.request(`/_p/cal/rec/${id}/remove`, { entry: board.data.entries[0].entry })).status, 200);
    assert.equal((await friend.request(`/_p/door/rec/${note.data.id}`)).status, 404);
    assert.equal((await owner.request(`/_p/cal/board?scope=rec:${id}`)).data.entries.length, 0);
  } finally { fixture.close(); }
});

test("enforces door occupancy, 200 characters, three-note quota and author-only scores", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env);
    const friend = createTestClient(handleReplicaApi, fixture.env);
    const stranger = createTestClient(handleReplicaApi, fixture.env);
    const id = (await owner.request("/_p/cal/rec", { data: { name: "Limits", th: "ginger" } })).data.id;
    const make = (day, content = "A little wish") => ({ data: { to: id, d: day, from: "Finch", text: content, k: "star" } });
    assert.equal((await friend.request("/_p/door/rec", make(1, "x".repeat(201)))).status, 400);
    const first = await friend.request("/_p/door/rec", make(1));
    assert.equal(first.status, 200);
    assert.equal((await stranger.request("/_p/door/rec", make(1))).data.error, "door_taken");
    assert.equal((await stranger.request("/_p/cal/score", { scope: `rec:${id}`, score: parseInt(first.data.id, 36) })).status, 403);
    assert.equal((await friend.request("/_p/door/rec", make(2))).status, 200);
    assert.equal((await friend.request("/_p/door/rec", make(3))).status, 200);
    assert.equal((await friend.request("/_p/door/rec", make(4))).data.error, "slots_full");
    assert.equal((await friend.request(`/_p/door/rec/${first.data.id}/delete`, {})).status, 200);
    assert.equal((await friend.request("/_p/door/rec", make(4))).status, 200);
    assert.equal((await stranger.request("/_p/cal/rec", { data: { name: "CSRF", th: "ginger" } }, { headers: { origin: "https://another-site.test" } })).status, 403);
    assert.equal((await owner.request(`/_p/cal/rec/${id}/delete`, {})).status, 200);
    assert.equal((await friend.request(`/_p/cal/rec/${id}`)).status, 404);
  } finally { fixture.close(); }
});

test("game persistence, ranking and per-session tallies survive independent requests", async () => {
  const fixture = createTestEnvironment();
  try {
    const alice = createTestClient(handleReplicaApi, fixture.env);
    const bob = createTestClient(handleReplicaApi, fixture.env);
    await alice.request("/_p/me", { name: "Alice" });
    await bob.request("/_p/me", { name: "Bob" });
    await alice.request("/_p/catch/score", { scope: "all", score: 9 });
    await alice.request("/_p/catch/score", { scope: "all", score: 3 });
    await bob.request("/_p/catch/score", { scope: "all", score: 12 });
    const board = await alice.request("/_p/catch/board");
    assert.deepEqual(board.data.entries.map((entry) => [entry.name, entry.score]), [["Bob", 12], ["Alice", 9]]);
    await alice.request("/_p/catch/save", { value: { level: 3, streak: 4 } });
    assert.deepEqual((await alice.request("/_p/catch/save")).data.value, { level: 3, streak: 4 });
    assert.equal((await bob.request("/_p/catch/save")).data.value, null);
    await alice.request("/_p/fun/tally", { scope: "all", field: "theme", choice: "aurora" });
    await bob.request("/_p/fun/tally", { scope: "all", field: "theme", choice: "snow" });
    assert.equal((await alice.request("/_p/fun/tally")).data.fields.theme.total, 2);
    const boards = await alice.request("/_p/catch/boards?scopes=all,weekly");
    assert.equal(boards.data.boards.length, 2);
    assert.equal(boards.data.boards[1].players, 0);
  } finally { fixture.close(); }
});

test("preserves every published sticker and gift wrapping choice", async () => {
  const fixture = createTestEnvironment();
  try {
    const owner = createTestClient(handleReplicaApi, fixture.env);
    const id = (await owner.request("/_p/cal/rec", { data: { name: "Styles", th: "royal" } })).data.id;
    const icons = ["star", "gift", "bell", "tree", "heart", "snow", "cocoa", "candy"];
    const wraps = ["classic", "gold", "frost", "aurora", "cocoa", "wreath", "globe", "ginger", "crown", "deer"];
    for (const [index, wrap] of wraps.entries()) {
      const friend = createTestClient(handleReplicaApi, fixture.env);
      await friend.request("/_p/me");
      const identity = await getReplicaSession(new Request("https://replica.example.test", { headers: { cookie: friend.cookie } }), fixture.env);
      const orderId = `style-funding-${index}`;
      await prepareWaffoOrder(fixture.env, identity, { id: orderId, requestKey: orderId, sku: "sf20", providerProductId: "test-product", amount: 499, currency: "USD", mode: "test", expiresAt: Date.now() + 60_000, kind: "snowflakes", units: 20, returnPath: "/", bindingKey: "style-fixture-binding-0000" });
      await fulfillWaffoOrder(fixture.env, orderId, `style-provider-${index}`, `style-event-${index}`);
      const icon = icons[index % icons.length];
      const created = await friend.request("/_p/door/rec", { data: { to: id, d: index + 1, from: "Robin", text: `A ${wrap} gift`, k: icon, w: wrap } });
      assert.equal(created.status, 200);
      const note = (await friend.request(`/_p/door/rec/${created.data.id}`)).data.data;
      assert.equal(note.k, icon);
      assert.equal(note.w, wrap);
    }
  } finally { fixture.close(); }
});
