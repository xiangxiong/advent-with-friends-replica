import { env } from "cloudflare:workers";
import pages from "@/lib/site-pages.json";
import { getReplicaSession, handleReplicaApi, replicaJson } from "@/lib/replica-api";
import { handleReplicaExtras } from "@/lib/replica-extras";
import { handleWaffoPayments } from "@/lib/waffo-payments";

export const dynamic = "force-dynamic";

const GOOGLE_TAG_MANAGER = `<script async src="https://www.googletagmanager.com/gtm.js?id=GTM-N84PKB9M"></script>
<script>
  window.dataLayer = window.dataLayer || [];
  function gtag(){dataLayer.push(arguments);}
  gtag('js', new Date());
</script>`;
const PVUV_ANALYTICS_SCRIPT = '<script defer src="https://www.pvuv.ai/f.js" data-site="CVDf9ETc" data-api="https://in.pvuv.ai"></script>';

async function handle(request: Request): Promise<Response> {
  const url = new URL(request.url);
  if (env.DB) {
    const bindings = {
      DB: env.DB,
      WAFFO_ENVIRONMENT: env.WAFFO_ENVIRONMENT,
      WAFFO_MERCHANT_ID: env.WAFFO_MERCHANT_ID,
      WAFFO_PRIVATE_KEY: env.WAFFO_PRIVATE_KEY,
    };
    const payment = await handleWaffoPayments(request, bindings);
    if (payment) return payment;
    const extra = await handleReplicaExtras(request, bindings);
    if (extra) return extra;
    const response = await handleReplicaApi(request, bindings);
    if (response) return response;
  } else if (/^\/_(?:p|auth|pay|ai|e|t)(?:\/|$)/.test(url.pathname)) {
    return Response.json({ error: "database_unavailable", message: "The calendar service is temporarily unavailable. Please try again shortly." }, { status: 503 });
  }
  if (request.method !== "GET" && request.method !== "HEAD") {
    return Response.json({ error: "not_found" }, { status: 404 });
  }
  const pathname = url.pathname.replace(/\/$/, "") || "/";
  const source = (pages as Record<string, string>)[pathname];
  if (source) {
    const html = source
      .replaceAll("https://adventwithfriends.team", url.origin)
      .replace("<head>", `<head>\n${GOOGLE_TAG_MANAGER}`)
      .replace("</head>", `${PVUV_ANALYTICS_SCRIPT}\n</head>`);
    const headers = new Headers({
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    });
    // Establish one identity before parallel SDK, comments and game requests.
    // Otherwise their first responses can each create a different session and
    // overwrite the calendar owner's cookie or SDK token as they arrive.
    if (env.DB && request.method === "GET") {
      const identity = await getReplicaSession(request, { DB: env.DB });
      const cookie = replicaJson(null, identity).headers.get("Set-Cookie");
      if (cookie) headers.set("Set-Cookie", cookie);
    }
    return new Response(request.method === "HEAD" ? null : html, {
      headers,
    });
  }
  return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Calendar not found</title><body style="font:18px system-ui;background:#17254e;color:white;text-align:center;padding:15vh 24px"><h1>A little Christmas detour</h1><p>We couldn't find that page.</p><a href="/" style="color:#ffda75">Make an advent calendar</a></body></html>`, {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

export { handle as GET, handle as HEAD, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
