import test from "node:test";
import assert from "node:assert/strict";
import worker from "../src/index.js";

// Runs one email through the Worker with Claude and Telegram mocked.
async function run(html, { claude, telegram } = {}) {
  const seen = { forwards: 0, telegram: [], logs: [] };
  const realFetch = globalThis.fetch;
  const realError = console.error;
  console.error = (...args) => seen.logs.push(args.join(" "));
  globalThis.fetch = async (url, init) => {
    if (url.includes("api.telegram.org")) {
      seen.telegram.push(JSON.parse(init.body));
      seen.telegramSignal = init.signal;
      return telegram?.() ?? new Response("{}");
    }
    seen.prompt = JSON.parse(init.body).messages[0].content;
    return Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: claude }] });
  };
  try {
    const raw = `From: a@shop.com\r\nTo: x@d.com\r\nSubject: Hi\r\nContent-Type: text/html; charset=utf-8\r\n\r\n${html}`;
    const env = {
      FORWARD_TO: "inbox", ANTHROPIC_BASE_URL: "https://api.anthropic.com", TG_TOKEN: "t", TG_CHAT_ID: "1",
      PUBLIC_URL: "https://w", MAIL: { get: async () => null, put: async () => {} },
    };
    const message = {
      from: "a@shop.com", to: "x@d.com", headers: new Headers({ from: "a@shop.com" }), rawSize: raw.length, raw: new Response(raw).body,
      forward: async () => { seen.forwards++; },
    };
    await worker.email(message, env);
  } finally {
    globalThis.fetch = realFetch;
    console.error = realError;
  }
  return seen;
}

const answer = (fields) => JSON.stringify({ category: "forward", code: "", link_id: 0, service: "Shop", urgent: false, summary: "s", ...fields });

for (const [name, html] of [
  ["unclosed <a", "<a ".repeat(650_000)],
  ["unclosed <style>", "<style>".repeat(280_000)],
  ["bare <", "<".repeat(1_950_000)],
]) {
  test(`malformed HTML stays fast: ${name}`, async () => {
    const start = performance.now();
    const seen = await run(html, { claude: answer() });
    assert.equal(seen.forwards, 1);
    assert.ok(performance.now() - start < 500);
  });
}

test("hidden blocks are dropped and links are numbered in order", async () => {
  const seen = await run(
    `<HEAD><title>no</title></HEAD><style>a>b{}</style><a data-href="https://bad.com" href='https://a.com/1'>One</a><script>no()</script><a href="https://b.com/2">Two</a>`,
    { claude: answer() }
  );
  assert.ok(seen.prompt.endsWith("[link 1] One [link 2] Two"), seen.prompt);
});

test("a code made only of separators is not relayed", async () => {
  const seen = await run("<p>Hello</p>", { claude: answer({ category: "code", code: " - " }) });
  assert.equal(seen.telegram.length, 0);
  assert.equal(seen.forwards, 1);
});

test("invalid JSON from Claude forwards without logging the output", async () => {
  const seen = await run("<p>Hello</p>", { claude: "123456 is your code" });
  assert.equal(seen.forwards, 1);
  assert.doesNotMatch(seen.logs.join(), /123456/);
});

test("a Telegram error forwards without logging the link", async () => {
  const seen = await run(`<a href="https://a.com/login?token=SECRET">Go</a>`, {
    claude: answer({ category: "code", link_id: 1 }),
    telegram: () => new Response(`{"description":"button URL 'https://a.com/login?token=SECRET' is invalid"}`, { status: 400 }),
  });
  assert.equal(seen.forwards, 1);
  assert.match(seen.logs.join(), /Telegram sendMessage 400/);
  assert.doesNotMatch(seen.logs.join(), /SECRET/);
  assert.ok(seen.telegramSignal, "Telegram requests need a timeout");
});

const HTML = `<p>Code 123456</p><a href="https://a.com/verify">Verify</a>`;
for (const [name, fields, text] of [
  ["code", { category: "code", code: "123456" }, "🔑 <b>Your verification code for Shop:</b> <code>123456</code>\nfrom: a@shop.com\nto: x@d.com\n\ns"],
  ["link", { category: "code", link_id: 1 }, "🔗 <b>Your verification link for Shop</b>\nfrom: a@shop.com\nto: x@d.com\n\nLink: a.com\ns"],
  ["digest", { category: "digest" }, "📬 <b>Hi</b>\nfrom: a@shop.com\nto: x@d.com\n\ns"],
  ["inbox", { category: "forward" }, "📥 <b>Hi</b>\nfrom: a@shop.com\nto: x@d.com\n\ns"],
  ["unknown service, nothing to add", { category: "code", code: "123456", service: "", summary: "" }, "🔑 <b>Your verification code:</b> <code>123456</code>\nfrom: a@shop.com\nto: x@d.com"],
]) {
  test(`notification format and buttons: ${name}`, async () => {
    const [message] = (await run(HTML, { claude: answer(fields) })).telegram;
    assert.equal(message.text, text);
    const buttons = message.reply_markup.inline_keyboard.flat();
    assert.ok(buttons.some((b) => b.web_app?.url.startsWith("https://w/view?id=")), "view button");
    assert.equal(buttons.some((b) => b.callback_data?.startsWith("fwd:")), fields.category !== "forward", "forward button");
  });
}

for (const [name, fields, silent] of [
  ["inbox, action needed", { category: "forward", urgent: true }, false],
  ["inbox, record", { category: "forward", urgent: false }, true],
  ["code", { category: "code", code: "123456" }, false],
  ["digest", { category: "digest" }, true],
]) {
  test(`sound: ${name}`, async () => {
    const seen = await run(HTML, { claude: answer(fields) });
    assert.equal(seen.telegram[0].disable_notification, silent);
    assert.equal(seen.forwards, fields.category === "forward" ? 1 : 0);
  });
}

test("a failed notification does not forward the email twice", async () => {
  const seen = await run(HTML, {
    claude: answer({ category: "forward", urgent: true }),
    telegram: () => new Response("{}", { status: 500 }),
  });
  assert.equal(seen.forwards, 1);
  assert.match(seen.logs.join(), /forwarded, but not announced/);
});

test("a large newsletter is triaged, not just forwarded", async () => {
  const seen = await run(`<p>Sale</p>${"<td style='color:red'>x</td>".repeat(25_000)}`, { claude: answer({ category: "digest" }) });
  assert.equal(seen.forwards, 0);
  assert.equal(seen.telegram.length, 1);
});
