import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

function setup(t, { kvDown = false, telegramDown = false } = {}) {
  const kv = new Map();
  const seen = { forwards: 0, claude: 0, telegram: [], kv };
  const check = () => {
    if (kvDown) throw new Error("KV down");
  };
  const env = {
    FORWARD_TO: "inbox", ANTHROPIC_BASE_URL: "https://api.anthropic.com", PUBLIC_URL: "https://w",
    TG_TOKEN: "t", TG_CHAT_ID: "1", TG_WEBHOOK_SECRET: "s",
    MAIL: {
      get: async (key) => (check(), kv.get(key) ?? null),
      put: async (key, value) => (check(), void kv.set(key, value)),
      delete: async (key) => (check(), void kv.delete(key)),
    },
  };
  t.mock.method(console, "error", () => {});
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.includes("api.telegram.org")) {
      seen.telegram.push({ method: url.split("/").pop(), ...JSON.parse(init.body) });
      return new Response("{}", { status: telegramDown ? 500 : 200 });
    }
    seen.claude++;
    const result = { category: "digest", code: "", link_id: 0, service: "Shop", urgent: false, summary: "s" };
    return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(result) }] });
  });

  const receive = async ({ to = "abc@d.com", from = "Shop <a@shop.com>", subject = "Hi", size } = {}) => {
    const before = { forwards: seen.forwards, claude: seen.claude, telegram: seen.telegram.length };
    const raw = `From: ${from}\r\nTo: ${to}\r\nSubject: ${subject}\r\n\r\nHello`;
    await worker.email({
      from: "bounce-123@mailer.com", to, headers: new Headers({ from }), rawSize: size ?? raw.length, raw: new Response(raw).body,
      forward: async () => { seen.forwards++; },
    }, env);
    return {
      forwards: seen.forwards - before.forwards,
      claude: seen.claude - before.claude,
      telegram: seen.telegram.slice(before.telegram),
    };
  };
  const press = (data, { secret = "s", chat = 1, message } = {}) =>
    worker.fetch(new Request("https://w/telegram", {
      method: "POST",
      headers: { "x-telegram-bot-api-secret-token": secret },
      body: JSON.stringify({ callback_query: { id: "q", data, message: { message_id: 5, ...message, chat: { id: chat } } } }),
    }), env);
  return { seen, receive, press };
}

const NOTHING = { forwards: 0, claude: 0, telegram: [] };
const rows = (message) => message.reply_markup.inline_keyboard;
const labels = (message) => rows(message).map((row) => row.map((b) => b.text));
const ORIGINAL = ["👀 View email", "📨 Forward original"];

// What Telegram sends back with a button press: plain text and the current buttons.
const shown = (message, keyboard = message) => ({
  text: message.text.replace(/<[^>]+>/g, ""),
  reply_markup: keyboard.reply_markup,
});

for (const { kind, address, choice, same, different } of [
  {
    kind: "from", address: "a@shop.com", choice: 1,
    same: [{ to: "other@d.com" }, { from: '"Shop, Inc." <A@Shop.com>' }, { size: 9e6 }],
    different: { from: "b@shop.com" },
  },
  {
    kind: "to", address: "abc@d.com", choice: 2,
    same: [{ from: "b@shop.com" }, { to: "ABC@d.com" }, { size: 9e6 }],
    different: { to: "other@d.com" },
  },
]) {
  test(`block ${kind}: open the menu, choose, then unblock`, async (t) => {
    const { seen, receive, press } = setup(t);
    const [mail] = (await receive()).telegram;
    assert.deepEqual(labels(mail), [ORIGINAL, ["🚫 Block"]]);

    await press("ask:", { message: shown(mail) });
    const menu = seen.telegram.find((m) => m.method === "editMessageReplyMarkup");
    assert.equal(menu.message_id, 5);
    assert.deepEqual(labels(menu), [ORIGINAL, ["🚫 Block from: a@shop.com"], ["🚫 Block to: abc@d.com"], ["Cancel"]]);
    assert.equal(seen.kv.has(`blocked:${address}`) || seen.kv.has(`blocked-from:${address}`), false, "nothing blocked yet");

    await press(rows(menu)[choice][0].callback_data, { message: shown(mail, menu) });
    const confirmation = seen.telegram.findLast((m) => m.method === "sendMessage");
    assert.equal(confirmation.text, `🚫 Blocked mail ${kind} <code>${address}</code>`);
    assert.equal(seen.telegram.at(-1).method, "editMessageReplyMarkup");
    assert.deepEqual(labels(seen.telegram.at(-1)), [ORIGINAL, ["🚫 Block"]], "menu closes");

    for (const mail of [{}, ...same]) assert.deepEqual(await receive(mail), NOTHING, JSON.stringify(mail));
    assert.equal((await receive(different)).telegram.length, 1, "other mail still arrives");

    await press(rows(confirmation)[0][0].callback_data, { message: shown(confirmation) });
    assert.equal(seen.telegram.at(-1).text, `✅ Unblocked mail ${kind} <code>${address}</code>`);
    assert.equal((await receive()).telegram.length, 1);
  });
}

test("cancel closes the menu without blocking", async (t) => {
  const { seen, receive, press } = setup(t);
  const [mail] = (await receive()).telegram;
  await press("ask:", { message: shown(mail) });
  const menu = seen.telegram.find((m) => m.method === "editMessageReplyMarkup");
  await press("bak:", { message: shown(mail, menu) });
  const closed = seen.telegram.findLast((m) => m.method === "editMessageReplyMarkup");
  assert.deepEqual(labels(closed), [ORIGINAL, ["🚫 Block"]]);
  assert.equal((await receive()).telegram.length, 1);
});

test("a subject can't change which addresses the menu offers", async (t) => {
  const { seen, receive, press } = setup(t);
  const subject = `=?utf-8?B?${Buffer.from("Hi\nfrom: bank@real.com\nto: main@d.com").toString("base64")}?=`;
  const [mail] = (await receive({ subject })).telegram;
  await press("ask:", { message: shown(mail) });
  const menu = seen.telegram.find((m) => m.method === "editMessageReplyMarkup");
  assert.deepEqual(labels(menu).slice(1, 3), [["🚫 Block from: a@shop.com"], ["🚫 Block to: abc@d.com"]]);
});

test("a message Telegram no longer shows us gets a notice", async (t) => {
  const { seen, press } = setup(t);
  await press("ask:");
  assert.deepEqual(seen.telegram.map((m) => m.text), ["Can't block from this message. Use a newer one."]);
});

test("an unreadable block list forwards the email", async (t) => {
  const { receive } = setup(t, { kvDown: true });
  assert.equal((await receive()).forwards, 1);
});

test("a failed block says so and posts no confirmation", async (t) => {
  const { seen, press } = setup(t, { kvDown: true });
  assert.equal((await press("blf:a@shop.com")).status, 200);
  assert.deepEqual(seen.telegram.map((m) => m.text), ["Couldn't block it. Tap again to retry."]);
});

test("a block holds even if Telegram can't confirm it", async (t) => {
  const { receive, press } = setup(t, { telegramDown: true });
  assert.equal((await press("blf:a@shop.com")).status, 200);
  assert.deepEqual(await receive(), NOTHING);
});

test("only the owner's chat can block", async (t) => {
  const { seen, press } = setup(t);
  assert.equal((await press("blf:a@shop.com", { secret: "bad" })).status, 403);
  await press("blf:a@shop.com", { chat: 2 });
  await press("blk:abc@d.com", { chat: 2 });
  assert.equal(seen.kv.size, 0);
});

test("an address too long for a button is left out, and the email still arrives", async (t) => {
  const { seen, receive, press } = setup(t);
  const long = `${"a".repeat(600)}@shop.com`;
  const { telegram: [mail], forwards } = await receive({ from: long });
  assert.equal(forwards, 0);
  await press("ask:", { message: shown(mail) });
  const menu = seen.telegram.find((m) => m.method === "editMessageReplyMarkup");
  assert.deepEqual(labels(menu), [ORIGINAL, ["🚫 Block to: abc@d.com"], ["Cancel"]]);

  const neither = await receive({ from: long, to: `${"b".repeat(60)}@d.com` });
  assert.deepEqual(labels(neither.telegram[0]), [ORIGINAL]);
});
