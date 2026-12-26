import PostalMime from "postal-mime";

const MAX_AGE = 60 * 60; // seconds a Telegram sign-in stays valid

// The page itself holds no email. It sends Telegram's signed identity back, and only then gets the content.
export function viewerPage() {
  const nonce = crypto.randomUUID();
  return new Response(PAGE.replaceAll("NONCE", nonce), {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "referrer-policy": "no-referrer",
      "x-content-type-options": "nosniff",
      "x-robots-tag": "noindex",
      "content-security-policy": [
        "default-src 'none'",
        `script-src 'nonce-${nonce}'`,
        "style-src 'unsafe-inline'",
        "img-src data: https: http:",
        "connect-src 'self'",
        "base-uri 'none'",
        "form-action 'none'",
        "frame-ancestors https://web.telegram.org",
      ].join("; "),
    },
  });
}

export async function viewerContent(request, env) {
  const { id, initData } = await request.json().catch(() => ({}));
  if (!(await isOwner(initData, env))) return reply({ error: "No access. Reopen it from Telegram." }, 403);

  const raw = typeof id === "string" && id ? await env.MAIL.get(id, "arrayBuffer") : null;
  if (!raw) return reply({ error: "This email has expired" }, 404);

  const mail = await PostalMime.parse(raw);
  return reply({
    subject: mail.subject || "(no subject)",
    from: [mail.from?.name, mail.from?.address && `<${mail.from.address}>`].filter(Boolean).join(" "),
    html: mail.html ? embedImages(mail.html, mail.attachments) : "",
    text: mail.text ?? "",
    attachments: mail.attachments.filter((a) => !a.contentId).map((a) => a.filename || "Unnamed attachment"),
  });
}

// https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app
async function isOwner(initData, env) {
  if (typeof initData !== "string" || !env.TG_TOKEN || !env.TG_CHAT_ID) return false;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash") ?? "";
  if (!/^[\da-f]{64}$/i.test(hash)) return false;
  params.delete("hash");

  const signed = [...params].map(([key, value]) => `${key}=${value}`).sort().join("\n");
  const secret = await crypto.subtle.sign("HMAC", await hmacKey(encode("WebAppData")), encode(env.TG_TOKEN));
  const signature = Uint8Array.from(hash.match(/../g), (byte) => parseInt(byte, 16));
  if (!(await crypto.subtle.verify("HMAC", await hmacKey(secret), signature, encode(signed)))) return false;

  if (!(Date.now() / 1000 - Number(params.get("auth_date")) < MAX_AGE)) return false;
  try {
    // In a private chat, the chat ID is the user's own ID.
    return String(JSON.parse(params.get("user")).id) === String(env.TG_CHAT_ID);
  } catch {
    return false;
  }
}

// Images attached to the email are referenced as cid:..., which a browser can't load.
function embedImages(html, attachments) {
  const images = new Map(
    attachments
      .filter((a) => a.contentId && /^image\/[\w.+-]+$/.test(a.mimeType))
      .map((a) => [a.contentId.replace(/^<|>$/g, ""), a])
  );
  return html.replace(/\bcid:([^"'\s)>]+)/gi, (match, id) => {
    const image = images.get(id);
    return image ? `data:${image.mimeType};base64,${toBase64(image.content)}` : match;
  });
}

function toBase64(content) {
  const bytes = new Uint8Array(content);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const encode = (s) => new TextEncoder().encode(s);
const hmacKey = (key) => crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
const reply = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

// The email sits in a sandboxed frame without allow-scripts, so nothing in it can run.
// allow-same-origin only lets this page handle link taps and fit wide emails to the screen.
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Email</title>
<script nonce="NONCE" src="https://telegram.org/js/telegram-web-app.js"></script>
<style>
  * { box-sizing: border-box; }
  body { margin: 0; height: 100vh; height: 100dvh; display: flex; flex-direction: column; font: 15px/1.45 system-ui, sans-serif;
    background: var(--tg-theme-bg-color, #fff); color: var(--tg-theme-text-color, #111); }
  header { padding: 12px 16px; border-bottom: 1px solid rgba(128, 128, 128, .25); }
  h1 { margin: 0; font-size: 17px; overflow-wrap: anywhere; }
  p { margin: 4px 0 0; font-size: 13px; color: var(--tg-theme-hint-color, #777); overflow-wrap: anywhere; }
  button { margin-top: 10px; padding: 7px 14px; border: 0; border-radius: 8px; font: inherit; font-size: 14px; cursor: pointer;
    background: var(--tg-theme-button-color, #2481cc); color: var(--tg-theme-button-text-color, #fff); }
  iframe { flex: 1; min-height: 0; width: 100%; border: 0; background: #fff; }
  [hidden] { display: none; }
</style>
</head>
<body>
<header>
  <h1 id="subject">Loading…</h1>
  <p id="from"></p>
  <p id="files" hidden></p>
  <button id="images" hidden>Show images</button>
</header>
<iframe id="mail" title="Email body" sandbox="allow-same-origin" hidden></iframe>
<script nonce="NONCE">
  const app = window.Telegram?.WebApp;
  const $ = (id) => document.getElementById(id);
  const escapeHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

  function show(mail, withImages) {
    const images = withImages ? "data: https: http:" : "data:";
    const body = mail.html || '<pre style="white-space:pre-wrap;font:inherit;overflow-wrap:anywhere">' + escapeHtml(mail.text) + "</pre>";
    $("mail").srcdoc =
      '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \\'none\\'; style-src \\'unsafe-inline\\'; img-src ' + images + '">' +
      "<style>body{margin:12px;font-family:system-ui,sans-serif}</style>" + body;
    $("mail").hidden = false;
  }

  $("mail").addEventListener("load", () => {
    const doc = $("mail").contentDocument;
    if (!doc?.body) return;
    const root = doc.documentElement;
    if (root.scrollWidth > root.clientWidth) root.style.zoom = root.clientWidth / root.scrollWidth;
    doc.addEventListener("click", (event) => {
      const link = event.target.closest?.("a[href], area[href]");
      if (!link) return;
      event.preventDefault();
      if (/^https?:/i.test(link.href)) app.openLink(link.href);
    });
  });

  async function load() {
    app?.ready();
    app?.expand();
    const id = new URLSearchParams(location.search).get("id");
    const res = await fetch("/view", { method: "POST", body: JSON.stringify({ id, initData: app?.initData ?? "" }) });
    const mail = await res.json();
    if (mail.error) {
      $("subject").textContent = mail.error;
      return;
    }
    $("subject").textContent = mail.subject;
    $("from").textContent = mail.from;
    if (mail.attachments.length) {
      $("files").textContent = "📎 " + mail.attachments.join(", ");
      $("files").hidden = false;
    }
    if (mail.html) {
      $("images").hidden = false;
      $("images").addEventListener("click", () => {
        $("images").hidden = true;
        show(mail, true);
      });
    }
    show(mail, false);
  }

  load().catch(() => {
    $("subject").textContent = "Couldn't load. Close this and try again.";
  });
</script>
</body>
</html>`;
