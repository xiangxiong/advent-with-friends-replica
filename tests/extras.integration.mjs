import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";

const base = process.env.REPLICA_BASE_URL || "http://127.0.0.1:5178";
if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(base).hostname)) {
  throw new Error("This integration check only writes to a loopback preview.");
}
const checks = [];
const page = "/_qa/extras-" + Date.now().toString(36);

function client() {
  let cookie = "";
  return async function request(path, data, options = {}) {
    const response = await fetch(new URL(path, base), {
      method: options.method || (data === undefined ? "GET" : "POST"),
      headers: {
        ...(cookie ? { Cookie: cookie } : {}),
        ...(data === undefined ? {} : { "Content-Type": "application/json", Origin: new URL(base).origin }),
        ...options.headers,
      },
      ...(data === undefined ? {} : { body: JSON.stringify(data) }),
      redirect: "manual",
    });
    const setCookie = response.headers.get("set-cookie");
    if (setCookie) cookie = setCookie.split(";")[0];
    const source = await response.text();
    let result;
    try { result = JSON.parse(source); } catch { result = { message: source }; }
    return { status: response.status, data: result };
  };
}

async function check(name, run) {
  await run();
  checks.push({ name, passed: true });
}

const owner = client();
const stranger = client();
let commentId;
let ticketId;

try {
  await check("New replica comment threads start empty", async () => {
    const r = await owner("/_e?p=" + encodeURIComponent(page));
    assert.equal(r.status, 200);
    assert.equal(r.data.comments, 0);
    assert.equal(r.data.likes, 0);
    assert.deepEqual(r.data.list, []);
  });
  await check("Comments persist independently of the source site", async () => {
    const r = await owner("/_e/comment", { p: page, name: "REA QA Alex", text: "A local-only integration note." });
    assert.equal(r.status, 200);
    assert.equal(r.data.status, "live");
    commentId = r.data.comment.id;
    const read = await stranger("/_e?p=" + encodeURIComponent(page));
    assert.equal(read.data.comments, 1);
    assert.equal(read.data.list[0].text, "A local-only integration note.");
    assert.equal("author" in read.data.list[0], false);
  });
  await check("Replies retain their parent and render in the thread", async () => {
    const r = await stranger("/_e/comment", { p: page, name: "REA QA Blair", text: "A local-only reply.", parent: commentId });
    assert.equal(r.status, 200);
    assert.equal(r.data.comment.reply_to, "REA QA Alex");
    const read = await owner("/_e?p=" + encodeURIComponent(page));
    assert.equal(read.data.comments, 2);
    assert.equal(read.data.list.length, 1);
    assert.equal(read.data.list[0].replies[0].text, "A local-only reply.");
  });
  await check("Repeated likes are idempotent and can be removed", async () => {
    await owner("/_e/like", { p: page, on: true });
    const again = await owner("/_e/like", { p: page, on: true });
    assert.equal(again.data.likes, 1);
    const other = await stranger("/_e/like", { p: page, on: true });
    assert.equal(other.data.likes, 2);
    const undo = await owner("/_e/like", { p: page, on: false });
    assert.equal(undo.data.likes, 1);
  });
  await check("Duplicate comments are rejected", async () => {
    const r = await owner("/_e/comment", { p: page, name: "REA QA Alex", text: "A local-only integration note." });
    assert.equal(r.status, 409);
    assert.equal(r.data.error, "duplicate");
  });
  await check("Oversized and cross-origin comments are rejected", async () => {
    const large = await owner("/_e/comment", { p: page, text: "x".repeat(2001) });
    assert.equal(large.status, 400);
    assert.equal(large.data.error, "too_long");
    const cross = await owner("/_e/comment", { p: page, text: "This must not be stored." }, { headers: { Origin: "http://other.test" } });
    assert.equal(cross.status, 403);
    assert(cross.data.error === "forbidden_origin" || /forbidden/i.test(cross.data.message));
  });
  await check("Support requests persist only in their own session", async () => {
    const r = await owner("/_t", { p: page, subject: "Local QA question", text: "A local-only support question.", email: "qa@example.test" });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    ticketId = r.data.ticket.id;
    const inbox = await owner("/_t");
    const ticket = inbox.data.tickets.find((t) => t.id === ticketId);
    assert.equal(ticket.messages[0].text, "A local-only support question.");
    const privateInbox = await stranger("/_t");
    assert.equal(privateInbox.data.tickets.some((t) => t.id === ticketId), false);
  });
  await check("Support replies append without creating a new ticket", async () => {
    const r = await owner("/_t", { thread: ticketId, text: "A local-only follow-up." });
    assert.equal(r.status, 200);
    assert.equal(r.data.ticket.id, ticketId);
    const inbox = await owner("/_t");
    assert.equal(inbox.data.tickets.find((t) => t.id === ticketId).messages.length, 2);
    const foreign = await stranger("/_t", { thread: ticketId, text: "This must be forbidden." });
    assert.equal(foreign.status, 404);
  });
  await check("Product catalog retains Snowflakes and excludes retired song gifts", async () => {
    const r = await owner("/_pay/products");
    assert.equal(r.status, 200);
    assert.equal(r.data.configured, false);
    assert(r.data.products.some((p) => p.key === "sf20" && p.price === 499));
    assert(!r.data.products.some((p) => ["sm699", "sm999"].includes(p.key)));
  });
  await check("Checkout is explicit and creates neither order nor redirect", async () => {
    const r = await owner("/_pay/checkout", { product: "sf20", provider: "paypal" });
    assert.equal(r.status, 503);
    assert.equal(r.data.error, "payments_not_configured");
    assert.match(r.data.message, /No payment was taken/);
    assert.equal(r.data.order, undefined);
    assert.equal(r.data.url, undefined);
    const orders = await owner("/_auth/orders");
    assert.deepEqual(orders.data.orders, []);
  });
  await check("Retired songs cannot be created or generated", async () => {
    const record = await owner("/_p/song/rec", { data: { name: "QA" } });
    assert.equal(record.status, 410);
    assert.equal(record.data.error, "song_gifts_unavailable");
    const r = await owner("/_ai/run", { tool: "song", input: { name: "QA", msg: "A local test." } });
    assert.equal(r.status, 503);
    assert.equal(r.data.error, "ai_not_configured");
    assert.match(r.data.message, /No credits were charged/);
    const jobs = await owner("/_ai/jobs");
    assert.deepEqual(jobs.data.jobs, []);
  });
  await check("Anonymous state and email boundary are honest", async () => {
    const state = await owner("/_auth/me");
    assert.equal(state.data.logged_in, false);
    assert.equal(state.data.credits, 0);
    const restore = await owner("/_auth/guest/restore", { email: "qa@example.test" });
    assert.equal(restore.status, 503);
    assert.equal(restore.data.error, "email_not_configured");
  });
  await mkdir("analysis", { recursive: true });
  const result = { base, tested_at: new Date().toISOString(), passed: true, count: checks.length, scope: "Local replica only; independent anonymous test sessions; no source-site writes, external messages, payment, or AI calls.", checks };
  await writeFile("analysis/extras-validation.json", JSON.stringify(result, null, 2) + "\n");
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  await mkdir("analysis", { recursive: true });
  await writeFile("analysis/extras-validation.json", JSON.stringify({ base, tested_at: new Date().toISOString(), passed: false, checks, error: String(error) }, null, 2) + "\n");
  throw error;
}
