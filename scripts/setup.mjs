// Collects the secrets, uploads them to the Worker, and connects the Telegram webhook.
// Secrets are never printed, written to disk, or passed as command-line arguments.
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";

const config = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8");
const WEBHOOK_URL = `${config.match(/"PUBLIC_URL":\s*"([^"]+)"/)[1]}/telegram`;
const rl = createInterface({
  input: process.stdin,
  output: process.stdout,
  terminal: false, // otherwise readline echoes input itself and ignores stty
});
const echo = (on) => process.stdin.isTTY && spawnSync("stty", [on ? "echo" : "-echo"], { stdio: "inherit" });

async function askSecret(label) {
  echo(false);
  try {
    return (await rl.question(`${label}: `)).trim();
  } finally {
    echo(true);
    console.log();
  }
}

async function telegram(token, method, body = {}) {
  let data;
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    data = await res.json();
  } catch {
    throw new Error("Couldn't reach Telegram. Check your connection and try again."); // the original error may include the token
  }
  if (!data.ok) throw new Error(`Telegram ${method} failed: ${data.description}`);
  return data.result;
}

async function findChat(token, bot) {
  for (;;) {
    const updates = await telegram(token, "getUpdates", { allowed_updates: ["message"] }); // Telegram remembers the webhook's filter otherwise
    const chat = updates.map((u) => u.message?.chat).findLast((c) => c?.type === "private");
    if (chat) {
      const name = [chat.first_name, chat.username && `@${chat.username}`].filter(Boolean).join(" ");
      if (/^y/i.test(await rl.question(`Send notifications to ${name}? (y/n) `))) return chat.id;
      throw new Error("Cancelled. Run setup again to finish connecting.");
    }
    await rl.question(`Send @${bot} a message in Telegram, then press Enter `);
  }
}

try {
  const token = await askSecret("Telegram bot token");
  const bot = (await telegram(token, "getMe")).username;
  const { url } = await telegram(token, "getWebhookInfo");
  if (url && url !== WEBHOOK_URL) {
    const answer = await rl.question(`@${bot} is connected to ${new URL(url).hostname}. Switch it to Todoku? (y/n) `);
    if (!/^y/i.test(answer)) throw new Error("Cancelled. Nothing was changed.");
  }
  if (url) await telegram(token, "deleteWebhook"); // getUpdates is blocked while a webhook is set
  const chatId = await findChat(token, bot);
  const apiKey = await askSecret("Anthropic API key");
  if (!apiKey) throw new Error("The API key is empty.");

  const webhookSecret = randomBytes(32).toString("hex");
  const upload = spawnSync("npx", ["wrangler", "secret", "bulk"], {
    input: JSON.stringify({
      ANTHROPIC_API_KEY: apiKey,
      TG_TOKEN: token,
      TG_CHAT_ID: String(chatId),
      TG_WEBHOOK_SECRET: webhookSecret,
    }),
    stdio: ["pipe", "inherit", "inherit"],
  });
  if (upload.status !== 0) throw new Error("Couldn't upload the secrets. See the wrangler error above.");

  await telegram(token, "setWebhook", {
    url: WEBHOOK_URL,
    secret_token: webhookSecret,
    allowed_updates: ["callback_query"],
  });
  await telegram(token, "sendMessage", { chat_id: chatId, text: "Todoku is connected ✅" });
  console.log("Setup complete ✅");
} catch (err) {
  console.error(`✘ ${err.message}`);
  process.exitCode = 1;
} finally {
  rl.close();
}
