import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import worker from "../src/index.js";

const RAW = [
  "From: Shop <a@shop.com>", "To: x@d.com", "Subject: Hi", "MIME-Version: 1.0",
  "Content-Type: multipart/related; boundary=q", "",
  "--q", "Content-Type: text/html; charset=utf-8", "", '<img src="cid:logo"><b>Hello</b>',
  "--q", "Content-Type: image/png", "Content-ID: <logo>", "Content-Transfer-Encoding: base64", "", "iVBORw0KGgo=",
  "--q--", "",
].join("\r\n");

const env = {
  TG_TOKEN: "123:abc",
  TG_CHAT_ID: "42",
  MAIL: { get: async (id) => (id === "mail-1" ? new TextEncoder().encode(RAW).buffer : null) },
};
const now = () => Math.floor(Date.now() / 1000);

function sign({ user = 42, date = now(), token = env.TG_TOKEN } = {}) {
  const params = new URLSearchParams({ user: JSON.stringify({ id: user }), auth_date: String(date), query_id: "q" });
  const data = [...params].map(([k, v]) => `${k}=${v}`).sort().join("\n");
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  params.set("hash", createHmac("sha256", secret).update(data).digest("hex"));
  return params.toString();
}

const view = (body) =>
  worker.fetch(new Request("https://w/view", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }), env);

test("the owner can read the email, with attached images embedded", async () => {
  const res = await view({ id: "mail-1", initData: sign() });
  assert.equal(res.status, 200);
  const mail = await res.json();
  assert.equal(mail.subject, "Hi");
  assert.equal(mail.from, "Shop <a@shop.com>");
  assert.match(mail.html, /src="data:image\/png;base64,iVBORw0KGgo="/);
});

for (const [name, initData] of [
  ["missing sign-in", undefined],
  ["another Telegram user", sign({ user: 7 })],
  ["wrong bot token", sign({ token: "999:zzz" })],
  ["expired sign-in", sign({ date: now() - 7200 })],
  ["tampered user", sign({ user: 7 }).replace("%3A7", "%3A42")],
]) {
  test(`rejected: ${name}`, async () => {
    const res = await view({ id: "mail-1", initData });
    assert.equal(res.status, 403);
    assert.doesNotMatch(await res.text(), /Hello/);
  });
}

test("malformed requests and unknown emails are handled", async () => {
  assert.equal((await view("not json")).status, 403);
  assert.equal((await view({ id: "nope", initData: sign() })).status, 404);
});

test("the page itself contains no email and locks down scripts", async () => {
  const res = await worker.fetch(new Request("https://w/view?id=mail-1"), env);
  assert.match(res.headers.get("content-security-policy"), /script-src 'nonce-/);
  assert.doesNotMatch(await res.text(), /Hello/);
});
