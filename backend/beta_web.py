"""Browser surface and reset mail for the account service."""
import json
import mimetypes
import os
import re
import secrets
import smtplib
import ssl
from email.message import EmailMessage
from http.cookies import SimpleCookie, CookieError
from pathlib import Path
from urllib.parse import parse_qs, urlsplit
from xml.sax.saxutils import escape

ACCOUNT_PAGES = ("/my-account", "/en/my-account")
SUPPORT_PAGES = ("/support", "/en/support")
PROTECTED_PAGES = ACCOUNT_PAGES + SUPPORT_PAGES + ("/admin",)
HELP_CHAPTERS = ("install", "interview", "written", "shortcuts", "window-controls", "troubleshooting", "account-support")
HELP_PAGES = {
    base + ("" if chapter == "install" else "/" + chapter): (base, chapter)
    for base in ("/manual", "/en/manual") for chapter in HELP_CHAPTERS
}
ACCOUNT_MENU_ROUTES = (
    "/", "/overview", "/zh", "/en",
    "/interview", "/written", "/privacy", "/compare", "/pricing", "/affiliate", "/en/affiliate",
    "/en/interview", "/en/written", "/en/privacy", "/en/pricing",
) + PROTECTED_PAGES + tuple(HELP_PAGES)
LOGIN_RETURN_ALIASES = {"/": "/overview", "/compare": "/privacy"}
COMPANY_GUIDE_REDIRECTS = {
    "/en/questions/backend-developer": "/en/questions/bytedance-design",
    "/en/questions/system-design": "/en/questions/google-graphs-trees",
    "/en/questions/api-design": "/en/questions/microsoft-services",
    "/en/questions/distributed-systems": "/en/questions/uber-services",
    "/en/questions/redis": "/en/questions/bytedance-redis",
    "/en/questions/sql": "/en/questions/bytedance-mysql",
    "/en/questions/mysql": "/en/questions/bytedance-mysql",
    "/en/questions/microservices": "/en/questions/uber-services",
    "/en/questions/linux": "/en/questions/nvidia-memory",
    "/en/questions/networking": "/en/questions/bytedance-web",
    "/en/questions/coding-interview-preparation": "/en/questions/amazon-coding",
    "/en/questions/data-structures": "/en/questions/openai-storage",
    "/en/questions/binary-search": "/en/questions/meta-intervals",
    "/en/questions/dynamic-programming": "/en/questions/amazon-coding",
    "/en/questions/graph-algorithms": "/en/questions/uber-graphs",
    "/en/questions/cpp-concurrency": "/en/questions/nvidia-cpp",
    "/en/questions/java-concurrency": "/en/questions/microsoft-services",
    "/en/questions/python-asyncio": "/en/questions/openai-concurrency",
    "/en/questions/golang": "/en/questions/openai-concurrency",
    "/en/questions/javascript": "/en/questions/netflix-frontend",
    "/en/questions/ai-engineer": "/en/questions/openai-design",
    "/en/questions/rag": "/en/questions/openai-design",
    "/en/questions/llm-evaluation": "/en/questions/openai-judgment",
    "/en/questions/ai-agent": "/en/questions/bytedance-design",
    "/en/questions/vector-search": "/en/questions/openai-design",
    "/en/questions/machine-learning": "/en/questions/netflix-statistics",
    "/en/questions/data-engineer": "/en/questions/amazon-collections",
    "/en/questions/data-analyst": "/en/questions/netflix-statistics",
    "/en/questions/data-scientist": "/en/questions/netflix-statistics",
    "/en/questions/mlops": "/en/questions/openai-design",
    "/en/questions/game-developer": "/en/questions/microsoft-services",
    "/en/questions/game-server": "/en/questions/microsoft-services",
    "/en/questions/frontend-developer": "/en/questions/netflix-frontend",
    "/en/questions/full-stack-developer": "/en/questions/apple-apps",
    "/en/questions/mobile-developer": "/en/questions/apple-apps",
    "/en/questions/qa-engineer": "/en/questions/openai-concurrency",
    "/en/questions/site-reliability-engineer": "/en/questions/netflix-production",
    "/en/questions/devops-engineer": "/en/questions/openai-design",
    "/en/questions/product-manager": "/en/questions/uber-marketplace",
    "/en/questions/engineering-manager": "/en/questions/microsoft-leadership",
    "/en/questions/tell-me-about-yourself": "/en/questions/google-career",
    "/en/questions/star-method": "/en/questions/amazon-ownership",
    "/en/questions/behavioral": "/en/questions/microsoft-growth",
    "/en/questions/project-deep-dive": "/en/questions/google-career",
    "/en/questions/leadership": "/en/questions/google-leadership",
    "/en/questions/conflict-resolution": "/en/questions/microsoft-growth",
    "/en/questions/failure": "/en/questions/google-career",
    "/en/questions/why-this-company": "/en/questions/google-career",
    "/en/questions/resume-gap": "/en/questions/microsoft-growth",
    "/en/questions/questions-to-ask": "/en/questions/google-career",
}
RETIRED_GUIDES = {"/guide": "/manual", "/en/guide": "/en/manual"}


def origin(host):
    public = os.environ.get("ACCOUNT_PUBLIC_ORIGIN")
    if public:
        for candidate in [public, *os.getenv("ACCOUNT_PUBLIC_ALIASES", "").split(",")]:
            candidate = candidate.strip()
            url = urlsplit(candidate)
            if (url.scheme == "https" and url.hostname and url.username is None and url.password is None
                    and not url.path and not url.query and not url.fragment and url.netloc.lower() == host.lower()):
                return candidate
        return None
    if re.fullmatch(r"(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?", host, re.I):
        return "http://" + host
    return None


def cookie_name(public):
    return "__Host-interview_session" if public.startswith("https://") else "interview_session"


def cookie_token(headers, public):
    cookie = SimpleCookie()
    try:
        cookie.load(headers.get("Cookie", ""))
    except CookieError:
        return ""
    item = cookie.get(cookie_name(public))
    return item.value if item else ""


def session_cookie(public, token):
    secure = "; Secure" if public.startswith("https://") else ""
    return (f"{cookie_name(public)}={token}; Path=/; HttpOnly; SameSite=Lax"
            f"; Max-Age={2592000 if token else 0}{secure}")


def send_code(email, code, expires):
    host = os.environ.get("ACCOUNT_SMTP_HOST")
    if host:
        mode = os.getenv("ACCOUNT_SMTP_MODE", "starttls")
        sender = os.getenv("ACCOUNT_MAIL_FROM")
        if mode not in ("starttls", "tls") or not sender:
            raise OSError("Invalid mail configuration")
        port = int(os.getenv("ACCOUNT_SMTP_PORT", "465" if mode == "tls" else "587"))
        message = EmailMessage()
        message["From"], message["To"] = sender, email
        message["Subject"] = "Reset your OfferWinner password"
        message.set_content(f"Enter this code to reset your password within 15 minutes:\n\n{code}\n\n"
                            "If you did not request this, you can ignore this email.")
        context = ssl.create_default_context()
        connection = (smtplib.SMTP_SSL(host, port, timeout=10, context=context) if mode == "tls"
                      else smtplib.SMTP(host, port, timeout=10))
        with connection as client:
            if mode == "starttls":
                client.starttls(context=context)
            username = os.getenv("ACCOUNT_SMTP_USER")
            if username:
                client.login(username, os.environ.get("ACCOUNT_SMTP_PASSWORD", ""))
            client.send_message(message)
        return
    mailbox = os.environ.get("ACCOUNT_TEST_MAILBOX")
    if not mailbox or os.environ.get("ACCOUNT_PUBLIC_ORIGIN"):
        raise OSError("Missing mail delivery service")
    directory = Path(mailbox)
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    with (directory / (secrets.token_hex(16) + ".json")).open("x", encoding="utf8") as target:
        json.dump({"to": email, "code": code, "expires": expires}, target)


def pricing_checkout_links(body):
    def render(match):
        classes, plan, label = match.groups()
        value = os.getenv(f"ACCOUNT_CHECKOUT_{plan.decode().upper()}_PASS_URL", "")
        if not value or re.search(r"[\s\x00-\x1f\x7f\\]", value):
            return match[0]
        try:
            url = urlsplit(value)
            if url.scheme != "https" or not url.hostname or url.username is not None or url.password is not None:
                return match[0]
            url.port  # Reject malformed ports.
        except ValueError:
            return match[0]
        href = escape(value, {'"': '&quot;'}).encode("utf-8")
        return b'<a class="' + classes + b'" href="' + href + b'" rel="noreferrer">' + label + b'</a>'

    return re.sub(
        rb'<button class="(pricing-action pricing-(?:subscribe|buy))" type="button" disabled '
        rb'data-checkout="(pass2h|monthly|quarterly)" aria-describedby="pricing-availability">([^\r\n]+?)</button>',
        render, body,
    )


def account_menu(route, signed_in):
    english = route == "/en" or route.startswith("/en/")
    if not signed_in:
        label = "Sign in" if english else "登录"
        target = LOGIN_RETURN_ALIASES.get(route, route)
        return f'<a class="site-sign-in" href="/login?next={target}">{label}</a>'.encode()

    account = "/en/my-account" if english else "/my-account"
    label = "My account" if english else "我的账号"
    sign_out = "Sign out" if english else "退出登录"
    error = "Could not sign out. Try again." if english else "退出失败，请重试。"
    account_page = route in ACCOUNT_PAGES
    current = ' aria-current="page"' if account_page else ""
    home = "/en" if english else "/overview"
    logout_home = f' data-logout-home="{home}"' if route in PROTECTED_PAGES else ""
    return (
        f'<details class="site-account" data-site-account{logout_home}>'
        f'<summary{current}>{label} <span aria-hidden="true">⌄</span></summary>'
        '<div class="site-account-panel">'
        f'<a href="{account}">{label}</a><button type="button">{sign_out}</button>'
        f'<p role="status" data-error="{error}"></p></div></details>'
        '<script defer src="/site/account-menu.js"></script>'
    ).encode()


HELP_SECTION = re.compile(rb'<section class="manual-section" id="([a-z-]+)">[\s\S]*?</section>')


def render_workspace(body, site, route):
    # Share the localized product demo without copying markup into help and privacy.
    suffix = "-en" if route.startswith("/en/") else ""

    def insert(match):
        mode = match[1].decode()
        product = (site / f"{mode}{suffix}.html").read_bytes()
        demo = re.search(rb'<article class="demo-window"[^>]*>.*?</article>', product, re.S)
        return demo[0] if demo else b""

    return re.sub(rb'<!-- workspace:(interview|written) -->', insert, body)


def render_help(body, route, chapter):
    sections = {match[1].decode(): match[0] for match in HELP_SECTION.finditer(body)}
    for name, section in sections.items():
        anchor_ids = b" ".join(re.findall(rb'\bid="([a-z-]+)"', section))
        marker = f'<a data-help-chapter="{name}"'.encode()
        current = b' aria-current="page"' if name == chapter else b""
        body = body.replace(marker, marker + current + b' data-help-fragments="' + anchor_ids + b'"', 1)
    body = HELP_SECTION.sub(lambda match: match[0] if match[1].decode() == chapter else b"", body)
    if chapter == "install":
        return body

    suffix = f"/{chapter}".encode()
    heading = re.search(rb'<h2>([^<]+)</h2>', sections[chapter])[1]
    title = heading + b" \xc2\xb7 OfferWinner"
    body = re.sub(rb"<title>[^<]+</title>", lambda _: b"<title>" + title + b"</title>", body, count=1)
    body = re.sub(
        rb'(<link rel="(?:canonical|alternate)"[^>]*href=")(/(?:en/)?manual)(")',
        lambda match: match[1] + match[2] + suffix + match[3],
        body,
    )
    body = re.sub(
        rb'(<a class="nav-language"[^>]*href=")(/(?:en/)?manual)([^"]*")',
        lambda match: match[1] + match[2] + suffix + match[3],
        body,
    )

    def localize_schema(match):
        metadata = json.loads(match[2])
        page_data = metadata["@graph"][-1]
        page_data.update({"@id": route + "#page", "url": route, "name": title.decode()})
        payload = json.dumps(metadata, ensure_ascii=False).replace("<", "\\u003c").encode()
        return match[1] + payload + match[3]

    return re.sub(
        rb'(<script type="application/ld\+json">)([\s\S]*?)(</script>)',
        localize_schema,
        body,
        count=1,
    )


def page(handler, route, signed_in, public=None):
    redirect = {
        "/download": "/#download",
        "/coding-interview": "/written",
        "/financial-analyst-interview": "/interview",
        "/dashboard": "/my-account",
        **RETIRED_GUIDES,
        **COMPANY_GUIDE_REDIRECTS,
    }.get(route)
    if redirect:
        handler.send_response(301)
        handler.send_header("Location", redirect)
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return True
    root = Path(os.environ.get("ACCOUNT_WEB_ROOT", Path(__file__).resolve().parents[1]))
    renderer = root / "src/renderer"
    if route in PROTECTED_PAGES and not signed_in:
        handler.send_response(303)
        handler.send_header("Location", "/login?next=" + route)
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return True
    site = root / "website"
    files = {"/en/affiliate": site / "affiliate-en.html", "/affiliate": site / "affiliate.html", "/site/affiliate.js": site / "affiliate.js",
             "/": site / "index.html", "/overview": site / "index.html",
             "/questions": site / "questions.html", "/java-interview": site / "java-interview.html",
             "/cpp-interview": site / "cpp-interview.html",
             "/python-interview": site / "python-interview.html", "/ai-interview": site / "ai-interview.html",
             "/site/questions.css": site / "questions.css", "/site/questions.js": site / "questions.js",
             "/zh": site / "index.html", "/en": site / "en.html", "/site/chat.js": site / "chat.js",
             "/interview": site / "interview.html", "/written": site / "written.html",
             "/en/interview": site / "interview-en.html", "/en/written": site / "written-en.html",
             "/privacy": site / "privacy.html", "/compare": site / "privacy.html",
             "/en/privacy": site / "privacy-en.html",
             "/pricing": site / "pricing.html", "/en/pricing": site / "pricing-en.html",
             "/terms": site / "terms.html", "/en/terms": site / "terms-en.html",
             "/privacy-policy": site / "privacy-policy.html", "/en/privacy-policy": site / "privacy-policy-en.html",
             "/refund-policy": site / "refund-policy.html", "/en/refund-policy": site / "refund-policy-en.html",
             "/my-account": site / "my-account.html", "/en/my-account": site / "my-account.html",
             "/support": site / "support-tickets.html", "/en/support": site / "support-tickets.html",
             "/site/support-tickets.js": site / "support-tickets.js",
             "/site/my-account.js": site / "my-account.js",
             "/admin": site / "admin.html", "/site/admin.js": site / "admin.js",
             "/site/admin.css": site / "admin.css",
             "/site/access-time.js": root / "src/shared/access-time.js",
             "/site/account-menu.js": site / "account-menu.js",
             "/site/guide.css": site / "guide.css",
             "/site/home.css": site / "home.css", "/site/home.js": site / "home.js",
             "/site/product.css": site / "product.css", "/site/product.js": site / "product.js",
             "/site/download.js": site / "download.js",
             "/site/wechat.js": site / "wechat.js",
             "/site/wechat-contact.png": site / "wechat-contact.png",
             "/site/wechat-payment.png": site / "wechat-payment.png",
             "/site/support.css": site / "support.css",
             "/site/events.js": site / "events.js",
             "/sitemap.xml": site / "sitemap.xml", "/robots.txt": site / "robots.txt",
             "/site/practice-answer.png": site / "practice-answer.png",
             "/login": renderer / "web-login.html",
             "/web-schema.json": root / "src/shared/preferences.json"}
    files["/site/practice.css"] = site / "practice.css"
    for slug in ("ai-interview-assistant", "mock-interview", "interview-tools", "interview-transcription",
                 "resume-interview", "english-interview", "coding-assistant", "ai-interview-download"):
        files["/" + slug] = site / (slug + ".html")
    files["/site/guides.css"] = site / "guides.css"
    files["/site/guides.js"] = site / "guides.js"
    guide = re.fullmatch(r"/en/questions/([a-z0-9]+(?:-[a-z0-9]+)*)", route)
    if guide and len(guide[1]) <= 80:
        files[route] = site / "questions" / (guide[1] + "-en.html")
    for slug in ("questions", "java-interview", "python-interview", "ai-interview", "cpp-interview"):
        files["/en/" + slug] = site / (slug + "-en.html")
    if route in HELP_PAGES:
        base, chapter = HELP_PAGES[route]
        files[route] = site / ("manual-en.html" if base == "/en/manual" else "manual.html")
    for name in ("partners.css", "partners.js", "partner-qr.js", "dashboard.css", "notebook.css", "dashboard-web.js", "dashboard-pages.js", "dashboard-resources.js",
                 "practice-examples.js", "practice-journal.js", "answer-check.js", "answer-format.js", "dashboard.js", "audio-inputs.js", "help.js", "dashboard-audio.js", "ui-language.js",
                 "web-login.js", "web-login.css", "katex.min.js"):
        files["/" + name] = renderer / name
    for name in ("welcome", "welcome-zh", "journal", "toolbar", "worksheet", "validation", "voice", "review"):
        files[f"/site/guide/{name}.png"] = site / "guide-images" / (name + ".png")
    for name in ("assistant", "openai", "anthropic", "meta", "cursor", "bytedance",
                 "microsoft", "google", "apple", "conversation", "software", "data", "design"):
        files[f"/site/art/{name}.webp"] = site / "brand-art" / (name + ".webp")
    files["/site/demo/offerwinner-zh-v2.mp4"] = root / "assets/youtube/zh/OfferWinner-ZH.mp4"
    files["/site/demo/offerwinner-zh-v2.webp"] = site / "demo-media/offerwinner-zh-v2.webp"
    files["/site/demo/offerwinner-v2.mp4"] = root / "assets/youtube/v2/OfferWinner-EN.mp4"
    for name in ("voice.webp", "worksheet.webp", "validation.webp", "poster.webp", "offerwinner-v2.webp",
                 "interview-view.webp", "written-view.webp", "sample-check.mp4", "zh.vtt", "en.vtt"):
        files[f"/site/demo/{name}"] = site / "demo-media" / name
    meeting_icons = ("tencent-meeting", "zoom", "teams", "google-meet", "feishu", "dingtalk", "wecom", "webex")
    for name in meeting_icons:
        files[f"/site/platforms/{name}.webp"] = site / "platform-art" / (name + ".webp")
    for name in (*meeting_icons, "amazon-chime", "hackerrank", "coderpad", "codility"):
        files[f"/site/platforms/{name}.png"] = site / "platform-art" / (name + ".png")
    paddle = getattr(type(handler), "checkout", None)
    if paddle:
        files["/site/paddle-checkout.js"] = site / "paddle-checkout.js"
    file = files.get(route)
    if not file:
        return False
    if not file.is_file():
        handler.send_error(404)
        return True
    if route in ("/sitemap.xml", "/robots.txt"):
        base = origin(handler.headers.get("Host", ""))
        if not base:
            handler.send_error(400)
            return True
        content = file.read_text(encoding="utf-8").replace("{{SITE_ORIGIN}}", escape(base))
        if route == "/robots.txt" and not os.environ.get("ACCOUNT_PUBLIC_ORIGIN"):
            content = f"User-agent: *\nDisallow: /\n\nSitemap: {base}/sitemap.xml\n"
        body = content.encode("utf-8")
        handler.send_response(200)
        handler.send_header("Content-Type", ("application/xml" if route == "/sitemap.xml" else "text/plain") + "; charset=utf-8")
        handler.send_header("Content-Length", str(len(body)))
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        handler.wfile.write(body)
        return True
    with file.open("rb") as stream:
        size = os.fstat(stream.fileno()).st_size
        html_body = None
        if route in HELP_PAGES:
            html_body = render_help(stream.read(), route, chapter)
        if route in HELP_PAGES or route in ("/privacy", "/en/privacy", "/compare"):
            html_body = render_workspace(stream.read() if html_body is None else html_body, site, route)
            size = len(html_body)
        if public and file.suffix == ".html" and file.parent in (site, site / "questions"):
            prefix = escape(public, {'"': '&quot;'}).encode("utf-8")
            # Older published templates still reference /overview in navigation,
            # language alternates and JSON-LD. Resolve them before adding the origin.
            html_body = re.sub(rb'"/overview(?=["#?])', b'"/',
                               stream.read() if html_body is None else html_body)
            html_body = re.sub(rb'(<link rel="(?:canonical|alternate)"[^>]* href=")(/)',
                               lambda m: m[1] + prefix + m[2], html_body)
            size = len(html_body)
        if route in ACCOUNT_MENU_ROUTES:
            html_body = stream.read() if html_body is None else html_body
            menu = account_menu(route, signed_in)
            if route not in ("/affiliate", "/en/affiliate"):
                english = route == "/en" or route.startswith("/en/")
                invite = ('<a class="nav-invite" href="/en/affiliate">Invite &amp; earn</a>' if english else
                          '<a class="nav-invite" href="/affiliate">邀请赚钱</a>')
                menu = invite.encode() + menu
            html_body = html_body.replace(b"<!-- site-account -->", menu, 1)
            size = len(html_body)
        if route == "/login":
            requested = parse_qs(handler.path.partition("?")[2]).get("next", [""])[0]
            requested = RETIRED_GUIDES.get(requested, requested)
            target = requested if requested in ACCOUNT_MENU_ROUTES else "/my-account"
            html_body = stream.read().replace(b'data-return-path="/my-account"', f'data-return-path="{target}"'.encode(), 1)
            size = len(html_body)
        checkout = paddle and route == "/en/pricing" and (paddle.mode == "sandbox" or public == "https://offerwinner.com")
        if checkout:
            from paddle_checkout import pricing
            html_body = pricing(html_body, paddle.prices)
            notice = (b"Paddle sandbox &middot; Test cards only. No real charges or live access."
                      if paddle.mode == "sandbox" else b"")
            scripts = (b'<script defer src="https://cdn.paddle.com/paddle/v2/paddle.js"></script>'
                       b'<script defer src="/site/paddle-checkout.js" data-mode="' + paddle.mode.encode() +
                       b'" data-token="' + paddle.token.encode() + b'"></script>')
            html_body = html_body.replace(b"</head>", scripts + b"</head>").replace(
                b'<main>', b'<main><p class="wrap eyebrow" role="status" id="checkout-status">'
                + notice + b'</p>')
            size = len(html_body)
        elif route == "/en/pricing" and not paddle:
            html_body = pricing_checkout_links(stream.read() if html_body is None else html_body)
            size = len(html_body)
        start, stop = 0, size
        partial = False
        if file.suffix == ".mp4":
            requested = handler.headers.get("Range", "")
            match = re.fullmatch(r"bytes=([0-9]{0,20})-([0-9]{0,20})", requested)
            if match and any(match.groups()):
                first, last = match.groups()
                start = int(first) if first else max(0, size - int(last))
                stop = min(size, int(last) + 1) if first and last else size
                if start >= stop:
                    handler.send_response(416)
                    handler.send_header("Content-Range", f"bytes */{size}")
                    handler.end_headers()
                    return True
                partial = True
        handler.send_response(206 if partial else 200)
        if file.suffix == ".html" and isinstance(handler.path, str):
            if handler.command != "HEAD" and hasattr(type(handler), 'record_page'):
                handler.record_page(route)
            original, _, query_string = handler.path.partition("?")
            choice = parse_qs(query_string).get("lang", [""])[0]
            if original in ("/zh", "/en"):
                choice = original[1:]
            if choice in ("zh","en") and (original in ("/","/overview","/zh","/en") or original in ACCOUNT_MENU_ROUTES):
                secure = "; Secure" if public and public.startswith("https://") else ""
                handler.send_header("Set-Cookie", f"ow-language={choice}; Path=/; SameSite=Lax; Max-Age=31536000{secure}")
        if file.suffix == ".mp4":
            handler.send_header("Accept-Ranges", "bytes")
        if partial:
            handler.send_header("Content-Range", f"bytes {start}-{stop - 1}/{size}")
        mime = "text/vtt" if file.suffix == ".vtt" else mimetypes.guess_type(file.name)[0]
        handler.send_header("Content-Type", mime or "application/octet-stream")
        handler.send_header("Content-Length", str(stop - start))
        handler.send_header("X-Content-Type-Options", "nosniff")
        handler.send_header("Referrer-Policy", "no-referrer")
        handler.send_header("Cache-Control", "no-store")
        # The portal submits account forms with fetch. Block native form navigation
        # even when a user presses Enter before the deferred login script loads.
        policy = "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
        if checkout:
            policy += ("; script-src 'self' https://cdn.paddle.com; frame-src https://*.paddle.com"
                       "; connect-src 'self' https://*.paddle.com; style-src 'self' 'unsafe-inline'")
        handler.send_header("Content-Security-Policy", policy)
        handler.end_headers()
        if handler.command == "HEAD":
            return True
        import shutil
        if html_body is not None:
            handler.wfile.write(html_body)
        elif partial:
            stream.seek(start)
            remaining = stop - start
            while remaining:
                chunk = stream.read(min(remaining, 256 * 1024))
                if not chunk:
                    break
                handler.wfile.write(chunk)
                remaining -= len(chunk)
        else:
            shutil.copyfileobj(stream, handler.wfile)
    return True
