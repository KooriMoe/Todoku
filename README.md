# Todoku

*届く: to arrive, to be delivered.*

A Cloudflare Email Worker for the catch-all domain you use to sign up for things. Claude sorts each incoming email, so codes reach you quickly and newsletters stay out of your inbox.

| Email | Where it goes |
|---|---|
| Verification codes and sign-in links | Telegram |
| Newsletters, promotions, product, shipping and progress updates | Telegram, silently, with a short summary |
| Bills, orders, security alerts, real people | Your inbox, untouched, plus a Telegram notification. It makes a sound only if you need to act. |

```
🔑 Your verification code for GitHub: 482913
from: noreply@github.com
to: github@example.com

Expires in 10 minutes. Ignore this if it wasn't you.

[ 👀 View email ] [ 📨 Forward original ]
[ 🚫 Block ]
```

## Design

- **When in doubt, forward.** If Claude, Telegram, storage or parsing fails, the email goes to your inbox as usual. So do emails over 2 MB.
- **Claude can't make up a code or a link.** A code is only sent if it appears in the email, and Claude picks links by number instead of writing them.
- **Only you can view an email.** The viewer is a Telegram Mini App that checks Telegram's signature and your user ID. Scripts in emails never run, and remote images stay blocked until you ask for them.
- **Block a sender, or retire one of your addresses.** Blocked mail is dropped without a bounce, so senders don't write the address off and it works again once unblocked.
- **Originals expire.** Emails sent to Telegram are kept in Workers KV for 30 days.

Email text is sent to the Claude API for sorting, and summaries pass through Telegram.

## Deploy

You need a domain with [Cloudflare Email Routing](https://developers.cloudflare.com/email-routing/), a Workers Paid plan, a [Claude API key](https://platform.claude.com/settings/keys), and a Telegram bot from [@BotFather](https://t.me/BotFather).

1. Install, and create your config:

   ```bash
   npm install
   cp wrangler.example.jsonc wrangler.jsonc
   ```

2. Fill in `FORWARD_TO`, `RESEND_FROM` and `PUBLIC_URL` in `wrangler.jsonc`.
3. Deploy, then connect Claude and Telegram:

   ```bash
   npx wrangler login
   npx wrangler deploy
   npm run setup
   ```

4. In the Cloudflare dashboard, point an Email Routing address at the `todoku` Worker. Switch the catch-all once a few test emails arrive.

## Test

```bash
npm test
```
