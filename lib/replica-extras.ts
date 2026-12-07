import {
  getReplicaSession,
  replicaJson,
  writeReplicaKV,
} from "./replica-api";
import catalog from "./replica-products.json";
import { readSnowflakes } from "./waffo-storage";
import { waffoConfiguration, type WaffoBindings } from "./waffo-payments";

type ReplicaEnvironment = { DB: D1Database } & WaffoBindings;
type Session = Awaited<ReturnType<typeof getReplicaSession>>;
type CommentRecord = {
  id: string;
  path: string;
  author: string;
  name: string;
  text: string;
  at: number;
  parent: string | null;
  root: string | null;
  reply_to?: string;
};
type TicketRecord = {
  id: string;
  author: string;
  subject: string;
  path: string;
  name: string;
  email: string;
  at: number;
  status: "open";
};
type TicketMessage = {
  from: "me";
  at: number;
  text: string;
};

const paymentsUnavailable =
  "Payments are not configured for this private replica. No payment was taken.";
const aiUnavailable =
  "AI song generation is not configured for this private replica. No credits were charged.";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function failure(code: string, message: string, status = 400): Response {
  return json({ error: code, message }, status);
}

function text(value: unknown, maximum = 4000): string {
  return String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, maximum);
}

function id(): string {
  return (
    Date.now().toString(36) +
    Array.from(crypto.getRandomValues(new Uint8Array(6)), (n) =>
      n.toString(16).padStart(2, "0"),
    ).join("")
  );
}

function normalizedPath(value: unknown): string {
  const raw = text(value, 500);
  if (!raw.startsWith("/") || raw.startsWith("//")) return "/";
  return (raw.split(/[?#]/)[0].replace(/\/+$/, "") || "/").slice(0, 300);
}

async function digest(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(value),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
  if (Number(request.headers.get("content-length") || 0) > 20_000) {
    throw new Error("body_too_large");
  }
  const source = await request.text();
  if (source.length > 20_000) throw new Error("body_too_large");
  const value = JSON.parse(source || "{}");
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("bad_request");
  }
  return value;
}

async function values<T>(
  env: ReplicaEnvironment,
  prefix: string,
  maximum = 500,
): Promise<T[]> {
  // ASCII key ranges avoid D1's restricted LIKE/GLOB pattern complexity and
  // keep session-token underscores literal without a wildcard expression.
  const result = await env.DB.prepare(
    "SELECT value FROM replica_kv WHERE key >= ? AND key < ? ORDER BY key DESC LIMIT ?",
  )
    .bind(prefix, prefix + "\uffff", maximum)
    .all<{ value: string }>();
  return result.results.flatMap((row) => {
    try {
      return [JSON.parse(row.value) as T];
    } catch {
      return [];
    }
  });
}

async function commentsFor(
  env: ReplicaEnvironment,
  path: string,
): Promise<CommentRecord[]> {
  return values<CommentRecord>(env, "comment:" + (await digest(path)) + ":");
}

function publicComment(comment: CommentRecord) {
  return {
    id: comment.id,
    name: comment.name,
    text: comment.text,
    at: comment.at,
    owner: false,
    ...(comment.reply_to ? { reply_to: comment.reply_to } : {}),
  };
}

async function commentList(env: ReplicaEnvironment, path: string) {
  const comments = await commentsFor(env, path);
  const roots = comments.filter((comment) => !comment.root);
  const list = roots.map((root) => ({
    ...publicComment(root),
    replies: comments
      .filter((comment) => comment.root === root.id)
      .sort((a, b) => a.at - b.at)
      .map(publicComment),
  }));
  const likePrefix = "like:" + (await digest(path)) + ":";
  const row = await env.DB.prepare(
    "SELECT COUNT(*) AS total FROM replica_kv WHERE key >= ? AND key < ? AND value = '1'",
  )
    .bind(likePrefix, likePrefix + "\uffff")
    .first<{ total: number }>();
  return { likes: row?.total || 0, comments: comments.length, list, mode: "open" };
}

async function commentRoutes(
  request: Request,
  env: ReplicaEnvironment,
  url: URL,
): Promise<Response> {
  if (request.method === "GET" && url.pathname === "/_e") {
    return json(await commentList(env, normalizedPath(url.searchParams.get("p"))));
  }
  if (request.method !== "POST") {
    return failure("method_not_allowed", "Use the page's comment controls.", 405);
  }
  const body = await readBody(request);
  const identity = await getReplicaSession(request, env);
  const path = normalizedPath(body.p);
  const pathKey = await digest(path);
  if (url.pathname === "/_e/like") {
    await writeReplicaKV(
      env,
      "like:" + pathKey + ":" + identity.id,
      body.on ? 1 : 0,
    );
    const state = await commentList(env, path);
    return replicaJson({ ok: true, likes: state.likes }, identity);
  }
  if (url.pathname !== "/_e/comment") {
    return failure("not_found", "This comment endpoint was not found.", 404);
  }
  if (body.website) return replicaJson({ error: "spam" }, identity, 400);
  const message = text(body.text, 4001);
  if (!message) return replicaJson({ error: "empty" }, identity, 400);
  if (message.length > 2000) {
    return replicaJson({ error: "too_long" }, identity, 400);
  }
  if (/https?:\/\/|www\./i.test(message)) {
    return replicaJson({ error: "link" }, identity, 400);
  }
  const comments = await commentsFor(env, path);
  const ownRecent = comments.filter(
    (item) => item.author === identity.id && item.at > Date.now() - 60_000,
  );
  if (ownRecent.some((item) => item.text === message)) {
    return replicaJson({ error: "duplicate" }, identity, 409);
  }
  if (ownRecent.length >= 6) {
    return replicaJson({ error: "rate" }, identity, 429);
  }
  const parent = body.parent
    ? comments.find((comment) => comment.id === text(body.parent, 100))
    : undefined;
  if (body.parent && !parent) {
    return replicaJson({ error: "parent_gone" }, identity, 404);
  }
  const rootId = parent ? parent.root || parent.id : null;
  if (rootId && comments.filter((item) => item.root === rootId).length >= 100) {
    return replicaJson({ error: "thread_full" }, identity, 409);
  }
  const comment: CommentRecord = {
    id: id(),
    path,
    author: identity.id,
    name: text(body.name, 30) || identity.name || "A friend",
    text: message,
    at: Date.now(),
    parent: parent?.id || null,
    root: rootId,
    ...(parent ? { reply_to: parent.name } : {}),
  };
  await writeReplicaKV(env, "comment:" + pathKey + ":" + comment.id, comment);
  return replicaJson(
    { ok: true, status: "live", comment: { ...publicComment(comment), replies: [] } },
    identity,
  );
}

async function ticketList(env: ReplicaEnvironment, identity: Session) {
  const tickets = await values<TicketRecord>(
    env,
    "ticket:" + identity.id + ":",
    50,
  );
  return {
    tickets: await Promise.all(
      tickets.map(async (ticket) => ({
        id: ticket.id,
        subject: ticket.subject,
        status: ticket.status,
        unread: false,
        at: ticket.at,
        messages: (
          await values<TicketMessage>(env, "ticket-message:" + ticket.id + ":", 100)
        ).sort((a, b) => a.at - b.at),
      })),
    ),
    unread: 0,
  };
}

async function ticketRoutes(
  request: Request,
  env: ReplicaEnvironment,
): Promise<Response> {
  const identity = await getReplicaSession(request, env);
  if (request.method === "GET") {
    return replicaJson(await ticketList(env, identity), identity);
  }
  if (request.method !== "POST") {
    return failure("method_not_allowed", "Use the site's message form.", 405);
  }
  const body = await readBody(request);
  if (body.website) return replicaJson({ error: "spam" }, identity, 400);
  const message = text(body.text, 4001);
  if (message.length < 2) return replicaJson({ error: "empty" }, identity, 400);
  if (message.length > 4000) return replicaJson({ error: "too_long" }, identity, 400);
  const email = text(body.email, 200);
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return replicaJson({ error: "bad_email" }, identity, 400);
  }
  const existing = await values<TicketRecord>(env, "ticket:" + identity.id + ":", 50);
  const thread = text(body.thread, 100);
  let ticket = thread ? existing.find((item) => item.id === thread) : undefined;
  if (thread && !ticket) {
    return replicaJson({ error: "not_found" }, identity, 404);
  }
  if (!ticket && existing.filter((item) => item.at > Date.now() - 86_400_000).length >= 10) {
    return replicaJson({ error: "rate" }, identity, 429);
  }
  if (!ticket) {
    ticket = {
      id: id(),
      author: identity.id,
      subject: text(body.subject, 100) || message.slice(0, 70),
      path: normalizedPath(body.p),
      name: text(body.name, 40) || identity.name,
      email,
      at: Date.now(),
      status: "open",
    };
    await writeReplicaKV(env, "ticket:" + identity.id + ":" + ticket.id, ticket);
  }
  const messageRecord: TicketMessage = { from: "me", at: Date.now(), text: message };
  await writeReplicaKV(
    env,
    "ticket-message:" + ticket.id + ":" + id(),
    messageRecord,
  );
  return replicaJson(
    {
      ok: true,
      ticket: { id: ticket.id, subject: ticket.subject, status: ticket.status },
      message: "Saved to this site's private inbox. No email has been sent.",
    },
    identity,
  );
}

function informationPage(title: string, message: string, next = "/"): Response {
  const safe = next.startsWith("/") && !next.startsWith("//") ? next : "/";
  const escape = (value: string) =>
    value.replace(/[&<>"']/g, (char) => ({
      "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[char]!);
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)} · Advent With Friends</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#152249;color:#2d2535;font:17px/1.6 system-ui}main{max-width:480px;margin:24px;padding:36px;border-radius:20px;background:#fffaf0;box-shadow:0 14px 40px #0003}h1{font-family:Georgia,serif;font-size:30px;line-height:1.2}a{display:inline-block;margin-top:16px;padding:10px 22px;color:#fff;background:#d93256;border-radius:12px;text-decoration:none;font-weight:700}</style></head><body><main><h1>${escape(title)}</h1><p>${escape(message)}</p><a href="${escape(safe)}">Back to my calendar</a></main></body></html>`,
    { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } },
  );
}

/** Independent services used by the mirrored UI; never forwards to the source site. */
export async function handleReplicaExtras(
  request: Request,
  env: ReplicaEnvironment,
): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const selected =
    /^\/_e(?:\/|$)/.test(path) ||
    path === "/_t" ||
    /^\/_p\/song(?:\/|$)/.test(path) ||
    /^\/(?:_auth|_pay|_ai|_n|_x)(?:\/|$)/.test(path);
  if (!selected) return null;
  const origin = request.headers.get("origin");
  if (!/^(?:GET|HEAD)$/.test(request.method) && origin && origin !== url.origin) {
    return failure("forbidden_origin", "This action must be made from this site.", 403);
  }
  try {
    if (/^\/_p\/song(?:\/|$)/.test(path)) {
      return failure("song_gifts_unavailable", "Song gifts are no longer available on this site.", 410);
    }
    if (path === "/_e" || path.startsWith("/_e/")) {
      return await commentRoutes(request, env, url);
    }
    if (path === "/_t") return await ticketRoutes(request, env);
    if (path === "/_auth/me") {
      const payment = waffoConfiguration(url, env);
      const identity = payment ? await getReplicaSession(request, env) : null;
      const snowflakes = identity ? await readSnowflakes(env, identity) : { total: 0, free: 0, paid: 0 };
      const data = {
        logged_in: false,
        login_url: "/_auth/google/start?next=" + encodeURIComponent(url.searchParams.get("next") || "/"),
        paused: { ai: false, pay: false },
        checkin_on: false,
        credits: snowflakes.paid,
        credits_detail: { gift: 0, paid: snowflakes.paid, sub: 0 },
        ...(identity && { snowflakes }),
        features: [],
        plan: null,
        level: 0,
      };
      return identity ? replicaJson(data, identity) : json(data);
    }
    if (path === "/_auth/logout") return json({ ok: true });
    if (path === "/_auth/credits") {
      if (!waffoConfiguration(url, env)) return json({ history: [], credits: 0 });
      const identity = await getReplicaSession(request, env);
      const snowflakes = await readSnowflakes(env, identity);
      return replicaJson({ history: [], credits: snowflakes.paid, snowflakes }, identity);
    }
    if (path === "/_auth/credits/unlocked") return json({ unlocked: {} });
    if (path === "/_auth/credits/spend") {
      return failure("not_enough_credits", "There are no purchased credits on this site. No credits were charged.", 409);
    }
    if (path === "/_auth/orders") return json({ orders: [] });
    if (path === "/_auth/google/start") {
      return informationPage(
        "Your calendar works without an account",
        "Creating, filling and sharing calendars is available without signing in. Google sign-in has not been connected to this private replica.",
        url.searchParams.get("next") || "/",
      );
    }
    if (path === "/_auth/checkin") {
      return failure("checkin_not_configured", "Account check-in has not been configured on this site.", 503);
    }
    if (path === "/_auth/guest/restore") {
      return failure("email_not_configured", "Email restoration is not configured on this site. Use your saved owner link or password instead.", 503);
    }
    if (path === "/_pay/products") {
      return json({ ...catalog, configured: false });
    }
    if (path.startsWith("/_pay/")) {
      if (request.method === "GET" && /\/(?:return|cancel)$/.test(path)) {
        return informationPage("Payments unavailable", paymentsUnavailable);
      }
      return failure("payments_not_configured", paymentsUnavailable, 503);
    }
    if (path === "/_ai/variants") return json({ variants: [] });
    if (path === "/_ai/jobs") return json({ jobs: [] });
    if (path.startsWith("/_ai/")) {
      return failure("ai_not_configured", aiUnavailable, 503);
    }
    if (path === "/_n/push/state" || path === "/_n/push/off") {
      return json({ ok: true, topics: [] });
    }
    if (path.startsWith("/_n/")) {
      return failure("not_ready", "Push and email notifications are not configured for this site. Calendar-app reminders remain available.", 503);
    }
    if (path.startsWith("/_x/")) return json({ ok: true });
    return failure("not_found", "This service endpoint was not found.", 404);
  } catch (error) {
    if (error instanceof SyntaxError || (error instanceof Error && error.message === "bad_request")) {
      return failure("bad_request", "The request could not be read.");
    }
    if (error instanceof Error && error.message === "body_too_large") {
      return failure("too_long", "The submitted content is too long.", 413);
    }
    console.error("Replica extras service failed:", error);
    return failure("busy", "This site could not save the request right now. Please try again.", 503);
  }
}
