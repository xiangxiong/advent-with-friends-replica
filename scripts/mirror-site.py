#!/usr/bin/env python3
"""Prepare the observed public website assets for this independent deployment.

Inputs are read-only HTTP captures. No original service endpoint is contacted by
this script, and it never copies public visitor records into the replica.
"""
import argparse
import hashlib
import json
import pathlib
import re
import shutil
import subprocess


def function_end(text, opening):
    depth, quote, escaped, i = 1, None, False, opening + 1
    while i < len(text):
        char = text[i]
        if quote:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == quote:
                quote = None
        elif char in "\"'`":
            quote = char
        elif text.startswith("//", i):
            i = text.find("\n", i)
            if i < 0:
                raise ValueError("Unterminated line comment")
        elif text.startswith("/*", i):
            i = text.index("*/", i + 2) + 1
        elif char == "{":
            depth += 1
        elif char == "}":
            depth -= 1
            if depth == 0:
                return i + 1
        i += 1
    raise ValueError("Unterminated function")


def stub_function(text, name, body='return "";'):
    match = re.search(r"\bfunction " + re.escape(name) + r"\([^)]*\)\s*\{", text)
    if not match:
        raise ValueError("Missing observed function: " + name)
    opening = match.end() - 1
    end = function_end(text, opening)
    return text[:opening + 1] + body + text[end - 1:]


def no_turnstile(text):
    marker = "window.__gfHuman=window.__gfHuman||(function(){"
    start = text.find(marker)
    if start < 0:
        return text
    opening = start + len(marker) - 1
    end = function_end(text, opening)
    assert text[end:end + 5] == ")();\n" or text[end:end + 4] == ")();"
    return text[:start] + "window.__gfHuman=function(){return Promise.resolve('')};\n" + text[end + 4:]


def remove_song_offer(text):
    text = text.replace(
        "wrapped doors, golden calendars and song gifts;",
        "wrapped doors and golden calendars;",
    )
    text = text.replace(", Song gift $6.99.", ".")
    for pattern in [
        r'<li>[^<]*<strong>Song gift:</strong>[^<]*</li>\n?',
        r'<tr>\s*<td>Song gift[^<]*</td>(?:(?!</tr>).)*</tr>\n?',
        r'<h2>Song gift</h2>\s*<ul>.*?</ul>\n?',
        r'<li><strong>Song gift</strong>[^<]*</li>\n?',
    ]:
        text = re.sub(pattern, "", text, flags=re.S)
    return text


def disable_song_gifts(script):
    start = script.index("function songPlayers(")
    end = script.index("if(setTimeout(songResume,3300),", start)
    stubs = (
        'function songPlayers(x,mine){return "";}'
        'function songSamp(b){}'
        'function songCard(){return "";}'
        'function songRefresh(){var node=document.getElementById("songc");if(node)node.remove();}'
        'function songClick(b){}'
        'function songBuy(){}'
        'function songFinish(q,outs,t0){return Promise.resolve();}'
        'function songFail(q,e,where){}'
        'function songDo(){}'
        'function songRecover(q){}'
        'function songResume(){try{localStorage.removeItem("aw-songq");}catch(error){}}'
        'function songShow(d){}'
    )
    script = script[:start] + stubs + script[end:]
    for handler in [
        'else if(b.dataset.ssamp)songSamp(b);',
        'else if(b.dataset.song)songClick(b);',
        'else if(b.dataset.smood)S.songMood=b.dataset.smood,songRefresh();',
    ]:
        assert script.count(handler) == 1
        script = script.replace(handler, "")

    # Older browsers may have queued a request before the offer was retired.
    cleanup = r'''/* replica: song gifts are offline */
(function(){
  try{
    localStorage.removeItem("aw-songq");
    var last=localStorage.getItem("aw-lastbuy");
    if(last==='"song"'||last==='song')localStorage.removeItem("aw-lastbuy");
  }catch(error){}
  try{
    var queued=JSON.parse(localStorage.getItem("gfs_outbox")||"[]");
    if(Array.isArray(queued)){
      var kept=queued.filter(function(entry){
        var path=String(entry&&entry.p||"");
        var scope=String(entry&&entry.b&&entry.b.scope||"");
        return !(/^\/_p\/song(?:\/|$)/.test(path)||(path==="/_p/cal/score"&&/-s[0-9]+$/.test(scope)));
      });
      if(kept.length!==queued.length){
        if(kept.length)localStorage.setItem("gfs_outbox",JSON.stringify(kept));
        else localStorage.removeItem("gfs_outbox");
      }
    }
  }catch(error){}
})();
'''
    return cleanup + script


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default="/tmp/advent-public-research")
    parser.add_argument("--project", default=str(pathlib.Path(__file__).resolve().parents[1]))
    args = parser.parse_args()
    source, project = pathlib.Path(args.source), pathlib.Path(args.project)
    public, analysis = project / "public", project / "analysis"
    for directory in [public / "_s", public / "_p", public / "_a", public / "assets", project / "lib", analysis]:
        directory.mkdir(parents=True, exist_ok=True)

    mappings, assets = {}, []
    for name in ["asset-manifest.json", "font-manifest.json"]:
        for item in json.loads((source / name).read_text()):
            if not item.get("ok"):
                continue
            asset = pathlib.Path(item["path"])
            if asset.name.startswith("song-sample."):
                continue
            target = public / "assets" / asset.name
            shutil.copyfile(asset, target)
            local = "/assets/" + asset.name
            mappings[item["url"]] = local
            if item["url"].startswith("https://adventwithfriends.team/_a/"):
                path = item["url"].removeprefix("https://adventwithfriends.team")
                shutil.copyfile(asset, public / path.lstrip("/"))
            assets.append({"source": item["url"], "local": local, "bytes": asset.stat().st_size,
                           "sha256": hashlib.sha256(asset.read_bytes()).hexdigest()})

    def localize(text):
        for original, local in sorted(mappings.items(), key=lambda x: -len(x[0])):
            text = text.replace(original, local)
        text = text.replace("https://adventwithfriends.team", "")
        return text

    fonts = (source / "fonts-local.css").read_text()
    for url in re.findall(r"url\(([^)]+)\)", fonts):
        if not (public / url.lstrip("/")).is_file():
            raise ValueError("Font download is incomplete: " + url)
    (public / "assets/fonts.css").write_text(fonts)
    shutil.copyfile(source / "qrcode.min.js", public / "_s/qrcode.min.js")

    main_script = localize((source / "_s_94b2eaba1257.js").read_text())
    main_script = main_script.replace("https://cdnjs.cloudflare.com/ajax/libs/qrcode-generator/1.4.4/qrcode.min.js", "/_s/qrcode.min.js")
    main_script = main_script.replace("https://fonts.googleapis.com/css2?family=Caveat:wght@500&display=swap", "/assets/fonts.css")
    main_script = main_script.replace("var ADON=!0,", "var ADON=!1,")
    # Paint cached doors immediately, then revalidate on every calendar open.
    main_script = main_script.replace("bcFresh(id,si,45e3)", "bcFresh(id,si,0)")
    main_script = main_script.replace("Checkout could not open. Please try again.", "Payments are not configured for this private preview. No payment was taken.")
    main_script = disable_song_gifts(main_script)
    for name in ["cueCard", "ptCard", "f24Card", "m24Card0", "m24Card0x"]:
        main_script = stub_function(main_script, name)
    main_script = main_script.replace("<b>adventwithfriends.team</b>", "<b>'+esc(siteHost())+'</b>")
    cache_before = "c&&Date.now()-c[0]<216e5?"
    cache_after = "c&&c[1]&&!c[1].locked&&Date.now()-c[0]<216e5?"
    assert main_script.count(cache_before) == 1
    main_script = main_script.replace(cache_before, cache_after)
    name_match = '(function(){S.pwV="";pwForm(!0);var pm=$("pwm");pm&&(pm.textContent="That name matches. To protect private notes, enter the owner password saved when you created this calendar, or open your private owner link.");})()'
    assert main_script.count('pwWin(id,"name")') == 1
    main_script = main_script.replace('pwWin(id,"name")', name_match)
    (public / "_s/94b2eaba1257.js").write_text(main_script)
    mobile_table_fix = '\n/* Keep wide comparison tables inside the mobile reading column. */\n@media(max-width:600px){.prose table{display:block;max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}.prose :is(a,code){overflow-wrap:anywhere}}\n'
    (public / "_s/b95059fc8ed5.css").write_text(localize((source / "_s_b95059fc8ed5.css").read_text()) + mobile_table_fix)

    sdk = no_turnstile((source / "_p_sdk.js").read_text())
    request_start = "function req(m,p,b,again){var h=b?{'content-type':'application/json'}:{},t=vget();"
    timezone_header = "try{h['x-aw-timezone']=Intl.DateTimeFormat().resolvedOptions().timeZone}catch(x){}"
    assert sdk.count(request_start) == 1
    sdk = sdk.replace(request_start, request_start + timezone_header)
    (public / "_p/sdk.js").write_text(sdk)
    runtime = (source / "_s_rt.js").read_text()
    cut = runtime.index("window.__gfHuman=")
    runtime = no_turnstile(runtime[cut:])
    runtime = stub_function(runtime, "loadSdk", 'return Promise.reject(new Error("Payments are not configured for this private preview. No payment was taken."));')
    (public / "_s/rt.js").write_text(localize(runtime))

    def html_clean(text):
        text = re.sub(r'<script\b[^>]*\bsrc=["\']https?://[^"\']+["\'][^>]*>.*?</script>', "", text, flags=re.S | re.I)
        text = re.sub(r'<script\b[^>]*>[^<]*(?:adsbygoogle|pvuv)[^<]*</script>', "", text, flags=re.S | re.I)
        text = re.sub(r'<meta\b[^>]*name=["\']gf-turnstile["\'][^>]*>', "", text, flags=re.I)
        text = re.sub(r'<link\b[^>]*href=["\']https://fonts\.(?:googleapis|gstatic)\.com[^"\']*["\'][^>]*>', "", text, flags=re.I)
        text = re.sub(r'<ins\b[^>]*class=["\'][^"\']*adsbygoogle[^"\']*["\'][^>]*>.*?</ins>', "", text, flags=re.S | re.I)
        text = remove_song_offer(localize(text))
        text = text.replace(
            '<a href="https://noelstamp.com/" target="_blank" rel="noopener noreferrer" class="ext">Stamp Calendar',
            '<a href="https://newyear.games/?utm_source=adventwithfriends.team&amp;utm_medium=referral&amp;utm_campaign=nav&amp;ref=advent-nav" target="_blank" rel="noopener noreferrer" class="ext">NewYear.games',
        )
        text = re.sub(r'<a\b[^>]*href=["\']https://x\.com/gefei55/?["\'][^>]*>\s*Follow the maker on X\s*</a>', "", text, flags=re.I)
        text = text.replace('href="mailto:contact@adventwithfriends.team"', 'href="/help#ask"')
        text = text.replace("</head>", '<link rel="stylesheet" href="/assets/fonts.css">\n</head>')
        # Source HTML only contains the empty comments container. Runtime fetches
        # target this deployment's /_e endpoint; public comment API data is never imported.
        assert not re.search(r'<script[^>]*src=["\']https?://', text)
        return text

    sitemap = (source / "sitemap.xml").read_text()
    paths = re.findall(r"<loc>https://adventwithfriends.team([^<]*)</loc>", sitemap)
    paths += ["/calendar", "/code"]
    pages = {}
    for path in dict.fromkeys(paths):
        path = path or "/"
        cache_file = source / ("index.html" if path == "/" else path.strip("/").replace("/", "_"))
        pages[path] = html_clean(cache_file.read_text())
    (project / "lib/site-pages.json").write_text(json.dumps(pages, ensure_ascii=False, separators=(",", ":")))
    (analysis / "mirror-assets.json").write_text(json.dumps(assets, indent=2))
    shutil.copyfile(source / "findings.json", analysis / "public-feature-findings.json")
    shutil.copyfile(source / "source-manifest.json", analysis / "public-source-manifest.json")

    endpoints = sorted(set(re.findall(r'["\'`](/[^"\'`\s]{2,100})["\'`]', (source / "_s_rt.js").read_text())))
    contracts = {
        "observed_source": ["/_p/sdk.js", "/_s/rt.js", "/_s/94b2eaba1257.js"],
        "same_origin_only": True,
        "sdk": {
            "GET /_p/me": {"response": {"name": "", "default_name": "Player", "member": False}},
            "POST /_p/me": {"body": {"name": "string", "k": "idempotency key"}},
            "POST /_p/:group/rec": {"body": {"data": "record fields", "secret": "optional private fields", "owner_key": "optional true", "k": "idempotency key"}, "response": {"id": "10-character base36", "data": "fields", "mine": True, "created_at": "milliseconds", "owner_key": "if requested"}},
            "GET /_p/:group/rec/:id": {"response": {"id": "id", "data": "filtered fields", "mine": "boolean", "created_at": "milliseconds"}},
            "GET /_p/:group/rec?mine=1": {"response": {"items": "array of owned records"}},
            "POST /_p/:group/rec/:id/owner_key": {"body": {"reset": "optional true"}, "response": {"owner_key": "private owner token"}},
            "POST /_p/:group/rec/:id/claim": {"body": "{key} or {field,value}", "response": "owned record"},
            "POST /_p/:group/rec/:id/update": {"body": {"data": "partial fields", "secret": "optional private fields"}, "response": "record"},
            "POST /_p/:group/rec/:id/delete": {"body": {}},
            "POST /_p/:group/rec/:id/remove": {"body": {"entry": "scoreboard entry id"}},
            "POST /_p/:group/score": {"body": {"scope": "scope key", "score": "base36 record id parsed as number", "k": "idempotency key"}},
            "POST /_p/:group/unscore": {"body": {"scope": "scope key"}},
            "GET /_p/:group/board?scope=&limit=&me=": {"response": {"entries": "{score,name,me,entry}[]", "players": "count", "me": "current visitor entry or null"}},
            "GET /_p/:group/boards?scopes=&limit=&me=": {"response": {"boards": "ordered array of board responses"}},
            "POST /_p/:group/tally": {"body": {"scope": "scope", "field": "experiment/event", "choice": "value", "k": "idempotency key"}},
            "GET /_p/:group/tally?scope=": {"response": "tallies"},
            "GET/POST /_p/:group/save": {"body": {"value": "browser game state", "k": "idempotency key"}, "response": {"value": "saved state"}}
        },
        "runtime_endpoint_candidates": endpoints,
        "runtime": {
            "GET /_auth/me?next=": {"response": {"logged_in": False, "login_url": "/_auth/google/start?next=/", "paused": {"ai": False, "pay": False}, "checkin_on": False, "credits": "number or {gift,paid,sub,total}", "credits_detail": "optional per-wallet details"}},
            "POST /_auth/credits/spend": {"body": {"key": "idempotent purchase key", "amount": "number", "note": "optional description"}, "response": {"key": "key", "amount": "amount", "already": False, "at": "timestamp", "credits": "remaining total"}, "errors": ["not_enough_credits", "spend_pending"]},
            "GET /_auth/credits/unlocked?keys=": {"response": {"unlocked": "key-to-unlock map"}},
            "GET /_auth/credits": {"response": {"history": "wallet transactions array"}},
            "GET /_auth/orders": {"response": {"orders": []}},
            "POST /_auth/guest/restore": {"body": {"email": "email"}, "response": {"ok": True}, "requires": "independent email delivery"},
            "POST /_pay/checkout": {"body": {"product": "product key", "provider": "subotiz or paypal", "next": "same-site pathname and query", "embed": "optional boolean"}, "response": {"url": "checkout redirect", "order": "order id", "provider": "provider"}, "independent_preview": "Return an explicit not-configured error; no merchant redirect or charge"},
            "GET /_pay/order/:id": {"response": {"status": "pending/paid/canceled", "next": "same-site continuation"}},
            "POST /_ai/run": {"body": {"tool": "song", "input": {"name": "recipient, 20 chars", "msg": "note, 200 chars", "mood": "mood choice"}, "variant": "optional", "k": "idempotency key"}, "response": {"job": {"id": "job id"}, "credits": "wallet total"}, "independent_preview": "Return an explicit generation-not-configured error"},
            "GET /_ai/job/:id": {"response": {"job": {"id": "job id", "status": "queued/running/succeeded/failed/canceled", "outputs": [{"url": "independent audio URL", "type": "audio"}], "message": "optional failure reason", "error_code": "optional failure code"}}},
            "GET /_ai/jobs?tool=&limit=&before=": {"response": {"jobs": "array of jobs"}},
            "GET /_e?p=": {"response": {"likes": 0, "comments": 0, "mode": "open", "list": []}},
            "POST /_e/comment": {"body": {"p": "pathname", "name": "optional name", "text": "comment", "website": "honeypot", "t": "time on page", "parent": "optional comment id"}, "response": {"ok": True, "status": "live", "comment": {"id": "id", "name": "name", "text": "comment", "at": "milliseconds", "owner": False, "replies": []}}},
            "GET /_t": {"response": {"tickets": [{"id": "ticket id", "subject": "subject", "status": "open/answered/closed", "unread": False, "messages": [{"from": "me or site", "text": "body", "at": "milliseconds"}]}], "unread": 0}},
            "GET /_t?seen=1": {"effect": "mark only current browser's ticket replies seen", "response": "same as GET /_t"},
            "POST /_t": {"body": {"text": "2-4000 characters", "subject": "optional", "email": "optional", "name": "optional", "thread": "optional current browser's ticket id", "p": "pathname", "website": "honeypot", "t": "time on page"}, "response": {"ok": True, "ticket": "created or updated ticket"}}
        },
        "observed_read_only_responses": {},
        "independent_services_required": ["payment processor credentials and webhook handling", "AI song generation provider", "email delivery for restore links"],
        "privacy": "No public visitor comments, notes, calendars, or ticket data were imported. The independent backend must enforce owner/day visibility. Locked-note caches are refreshed instead of retained for six hours."
    }
    for filename, name in [("response-__auth_me.json", "auth_me"), ("response-__pay_products.json", "products"), ("response-__p_me.json", "player_me")]:
        if (source / filename).exists():
            value = json.loads((source / filename).read_text())
            if name == "player_me":
                value["default_name"] = "Player xxxx"
            contracts["observed_read_only_responses"][name] = value
    (analysis / "api-contracts.json").write_text(json.dumps(contracts, ensure_ascii=False, indent=2))
    for script in [public / "_p/sdk.js", public / "_s/rt.js", public / "_s/94b2eaba1257.js"]:
        subprocess.run(["node", "--check", str(script)], check=True)
    print(json.dumps({"pages": len(pages), "assets": len(assets), "routes": list(pages),
                      "public": str(public), "page_map": str(project / "lib/site-pages.json")}, indent=2))


if __name__ == "__main__":
    main()
