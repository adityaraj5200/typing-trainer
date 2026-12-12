# Keyline

A browser-based typing trainer with adaptive drills and invite-link races. The static site lives in `docs/`. The race service is a Cloudflare Worker with one SQLite-backed Durable Object per room.

## Run locally

Requires Node.js 22 or newer and Python 3 for the example static server.

1. Run `npm ci`, then `npm run dev`. Wrangler listens on port 8787.
2. In another terminal, run `python3 -m http.server 8000 --directory docs`.
3. Open `http://localhost:8000`. For a live test, create a room, then open its invite in another browser tab and join with a different name.

## Deploy

1. In the project directory, run `npm ci`, `npx wrangler login`, and `npm run deploy` using your Cloudflare account.
2. In `docs/config.js`, set the empty production URL to the HTTPS Worker URL printed by Wrangler. Keep the localhost branch for development.
3. Push the project to your GitHub repository. In **Settings → Pages**, select **Deploy from a branch**, then select **main** and **/docs**. The project uses relative asset URLs, so it works under the repository path.
4. Open your Pages URL. Create a room, copy its invite, and open it in a second browser. Start the race after the second player joins.

You can optionally set `SITE_ORIGIN` in the Worker's variables to your Pages origin, for example `https://yourname.github.io`. Use the origin alone, without the repository path.

## How it works

- Solo exercises show speed, completion, and first-attempt character accuracy. Backspace lets you correct a typo while keeping its first attempt in the score.
- Completed solo exercises, drills and races update local counts for individual characters and adjacent sequences. Each miss is attributed to the sequences ending at the mistyped character. The report ranks repeat misses using the miss count relative to the number of attempts, with a small-sample penalty.
- Race rooms use randomly generated invite links, support up to eight players and expire after 30 minutes without a new round. Each race has a three-minute window. The host starts and restarts races, and hosting passes to a connected player if the host leaves.
- The room sends a shared prompt and server start time. Clients report completion progress and the server records finish times. Results are intended for casual races with friends and trust client progress. Typing mistakes stay in the browser.
