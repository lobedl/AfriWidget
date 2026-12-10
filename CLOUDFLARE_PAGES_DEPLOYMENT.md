# Cloudflare Deployment Guide for AfriWidget

This document details the full Cloudflare setup for hosting **AfriWidget** on **Cloudflare Pages** together with its **Cloudflare Workers + Durable Objects** live discussion signaling backend.

---

## 🏗️ Architecture Overview

AfriWidget runs 100% on Cloudflare with zero external Node.js servers:

1. **Cloudflare Pages (`wrangler.toml`)**:
   - Serves the static site and Pages Functions (`/api/*`, `/ws/*`, `/.netlify/functions/*`).
   - Routes `/ws/discussion` through `functions/ws/discussion.js` to the discussion Worker via the **`DISCUSSION_WORKER` Service Binding**.
2. **Cloudflare Worker + Durable Object (`wrangler.discussion.toml` & `workers/discussion-worker.js`)**:
   - Worker name: `afriwidget-discussion-ws`
   - Durable Object class: `DiscussionHub` (binding name: `DISCUSSION_HUB`)
   - Uses **SQLite-backed Durable Objects** (`new_sqlite_classes = ["DiscussionHub"]`) and the **WebSocket Hibernation API** (`ctx.acceptWebSocket` + `setWebSocketAutoResponse` for `{ "type": "ping" }` / `{ "type": "pong" }`), which works on Cloudflare's **Free plan** and minimizes request/duration usage.
   - Handles only room management, random matching, user presence, and WebRTC signaling (`rtc:offer`, `rtc:answer`, `rtc:ice-candidate`).
3. **STUN-only WebRTC Media & Live Chat**:
   - Voice calls (`RTCPeerConnection` audio) and live text messages (`RTCDataChannel` id `0`) travel strictly peer-to-peer between browsers using STUN-only ICE configuration (`/api/discussion/ice-config`). No TURN servers or backend message relaying are used.

---

## 🚀 Step-by-Step Cloudflare Dashboard Setup (No Terminal Required)

> **Why Git Import in the Dashboard is used for the Worker:** Cloudflare's browser-only Quick Edit button cannot initialize a brand-new SQLite Durable Object migration (`new_sqlite_classes = ["DiscussionHub"]`). Importing your GitHub repository directly inside the Cloudflare Dashboard lets Cloudflare's own cloud builder read `wrangler.discussion.toml` and create the `DISCUSSION_HUB` Durable Object binding and SQLite migration automatically—with zero terminal commands or local installs.

### Part 1: Deploy `afriwidget-discussion-ws` in the Cloudflare Dashboard
1. Make sure all latest project files (`workers/discussion-worker.js`, `wrangler.discussion.toml`, `wrangler.toml`, `_routes.json`, `functions/ws/discussion.js`, `functions/api/discussion/ice-config.js`, `discussion/discussion.js`) are in your GitHub repository.
2. Log in to the [Cloudflare Dashboard](https://dash.cloudflare.com/).
3. In the left sidebar, go to **Compute (Workers & Pages)** → click **Create**.
4. Choose **Workers** → **Import a repository** (connect GitHub if not already connected) and select your AfriWidget repository.
5. Enter these exact settings in the **Configure your project** / **Build settings** screen:
   - **Project name**: `afriwidget-discussion-ws` *(must match `name = "afriwidget-discussion-ws"` in `wrangler.discussion.toml`)*
   - **Production branch**: `main` *(or your default branch)*
   - **Build command**: *(leave blank)*
   - **Deploy command**: `npx wrangler deploy -c wrangler.discussion.toml`
   - **Root directory**: `/` *(leave default)*
6. Click **Save and Deploy**.
   - Cloudflare will automatically read `wrangler.discussion.toml`, upload `workers/discussion-worker.js`, register the **Durable Objects binding** (`DISCUSSION_HUB` → `DiscussionHub`), and apply the **SQLite migration** (`tag = "v1"`, `new_sqlite_classes = ["DiscussionHub"]`).
7. *(Optional, recommended)* After creation, open **`afriwidget-discussion-ws` → Settings → Builds & Deployments** and set **Build watch paths** to `workers/**, wrangler.discussion.toml` so normal HTML page edits don't trigger unnecessary Worker rebuilds.
8. Verify in **`afriwidget-discussion-ws` → Settings → Bindings** that you see:
   - **Durable Object**: `DISCUSSION_HUB` → `DiscussionHub`

---

### Part 2: Connect & Deploy Your Existing Cloudflare Pages Website (`afriwidget`)
Because `wrangler.toml` exists in your repository root, Cloudflare Pages reads your Service Binding directly from `wrangler.toml` automatically (`DISCUSSION_WORKER` → `afriwidget-discussion-ws`):

#### If your Cloudflare Pages site uses GitHub integration:
1. Go to **Compute (Workers & Pages)** → open your existing **Pages project** (`afriwidget`).
2. Confirm in **Settings → Build & deployments** (only needed if setting up fresh):
   - **Framework preset**: `None`
   - **Build command**: `npm run build`
   - **Build output directory**: `.`
   - **Root directory**: `/`
3. Go to **Deployments** and trigger a deployment (or push to your main branch).
   - *Note:* If a Pages deployment ran automatically **before** you finished Part 1, it will show an error that `afriwidget-discussion-ws` was not found yet. Once Part 1 succeeds, click **⋯ → Retry deployment** on that Pages deployment and it will succeed.
4. Check **Settings → Bindings** on your Pages project: you will see `DISCUSSION_WORKER` bound to `afriwidget-discussion-ws` (managed by `wrangler.toml`).
   - *(Only if your Pages project was created without `wrangler.toml` enabled, click **Settings → Bindings → Add → Service binding**, set **Variable name** = `DISCUSSION_WORKER` and **Service** = `afriwidget-discussion-ws`, then retry the latest deployment.)*

#### If your Cloudflare Pages site uses Direct Upload (no GitHub on Pages):
1. Upload the project folder containing `wrangler.toml`, `_routes.json`, `functions/ws/discussion.js`, `functions/api/discussion/ice-config.js`, and `discussion/discussion.js` in your Pages project's **Create deployment** dialog (or if `wrangler.toml` is not present, add **Service binding** `DISCUSSION_WORKER` → `afriwidget-discussion-ws` under **Settings → Bindings** for Production and Preview).

---

### Alternative: CLI Deployment Commands (Optional)
If you ever prefer deploying via Wrangler CLI locally instead of the Dashboard:
```bash
npx wrangler login
npx wrangler deploy -c wrangler.discussion.toml
npx wrangler pages deploy . --project-name=afriwidget
```

---

## 🔗 Required Bindings & Configuration Files

### 1. Discussion Worker (`wrangler.discussion.toml`)
```toml
name = "afriwidget-discussion-ws"
main = "workers/discussion-worker.js"
compatibility_date = "2024-09-01"
compatibility_flags = ["nodejs_compat"]

[durable_objects]
bindings = [
  { name = "DISCUSSION_HUB", class_name = "DiscussionHub" }
]

[[migrations]]
tag = "v1"
new_sqlite_classes = ["DiscussionHub"]
```

### 2. Cloudflare Pages (`wrangler.toml`)
```toml
name = "afriwidget"
pages_build_output_dir = "."
compatibility_date = "2024-09-01"
compatibility_flags = ["nodejs_compat"]

[[services]]
binding = "DISCUSSION_WORKER"
service = "afriwidget-discussion-ws"
```
If configuring bindings manually in the Cloudflare Pages Dashboard (**Settings** → **Functions** / **Bindings**), add a **Service binding** for Production & Preview:
- **Variable name**: `DISCUSSION_WORKER`
- **Service**: `afriwidget-discussion-ws`

### 3. Pages Routing (`_routes.json`)
`_routes.json` includes `/api/*`, `/ws/*`, and `/.netlify/functions/*` so WebSocket upgrades on `/ws/discussion` invoke `functions/ws/discussion.js`, while static HTML/CSS/JS requests remain cached static assets without consuming Worker invocations.

### 4. Environment Variables & Secrets
In **Cloudflare Pages** → **Settings** → **Environment Variables**:

#### AI Insight
- `GROQ_API_KEY`: Groq API key for realtime AI responses.

#### Contact Form
- `RESEND_API_KEY`: Resend API key for contact form submission.

#### Live Discussion & Random Connect
- `DISCUSSION_ADMIN_PASSWORD`: Password for `/discussion/admin/` (optional if you configure it via first-run setup in `/discussion/admin/`).
- `WORKER_1_URL`: URL of the first Discussion Worker, which acts as the cluster coordinator.

#### Additional Optional Workers
- `WORKER_2_URL`, `WORKER_3_URL`, `WORKER_4_URL`, ...: Optional URLs for additional Workers in **Cloudflare Pages** → **Settings** → **Environment Variables** (or register them dynamically inside `/discussion/admin/`). No manual shared cluster secrets are required on each Worker.

#### IndexNow Automatic Search Engine Notification
- `INDEXNOW_KEY`: Your IndexNow key (matching the root verification file `/{INDEXNOW_KEY}.txt`). Keep this configured in **Cloudflare Pages** → **Settings** → **Environment Variables** and/or **GitHub Repository Secrets** (`INDEXNOW_KEY`), never in public client JavaScript.
- `INDEXNOW_ADMIN_SECRET`: Bearer token for protected server-side `POST /api/indexnow` and `GET /api/indexnow` triggers.
- CLI deploys (`npm run deploy`) and GitHub post-deploy workflows (`.github/workflows/indexnow.yml`) automatically detect newly published, meaningfully updated, and deleted HTML pages via `.indexnow-state.json` and submit bulk updates to `https://api.indexnow.org/IndexNow`.

### 5. Scaling Across Multiple Cloudflare Accounts
1. Deploy the exact same Worker code (`wrangler.discussion.toml` + `workers/discussion-worker.js`) onto any new Cloudflare account. (No manual secrets or environment variables need to be entered on the external Worker.)
2. Open `https://<your-site>/discussion/admin/`, sign in with `DISCUSSION_ADMIN_PASSWORD`, and enter the new Worker URL (`https://<worker>.<subdomain>.workers.dev`) — or add `WORKER_2_URL`, `WORKER_3_URL`, ... in Cloudflare Pages environment settings.
3. Worker 1 automatically establishes an asymmetric (ECDSA P-256) and per-cluster authenticated pairing with the new Worker, adds it to the central registry, and balances incoming Random Connect, Public Lounge, and custom room users across all online Workers without touching frontend code or redeploying Pages.

---

## 🛠️ Troubleshooting

### 1. Service binding error on Pages deploy
- **Symptom**: `Service "afriwidget-discussion-ws" not found`.
- **Fix**: Run `npx wrangler deploy -c wrangler.discussion.toml` first, then run `npx wrangler pages deploy . --project-name=afriwidget`.

### 2. Free-tier Durable Objects quota or capacity errors (`HTTP 429` / `QUOTA_EXCEEDED`)
- `DiscussionHub` uses the **WebSocket Hibernation API** and `setWebSocketAutoResponse` so idle sockets and 20s `ping`/`pong` heartbeats do not wake the Durable Object or incur active duration charges.
- If Cloudflare daily free-tier limits (`100,000` requests/day or `13,000 GB-s/day` DO duration) are exceeded, the Worker returns HTTP `429` (`Retry-After: 60`) or `{ "type": "error", "code": "QUOTA_EXCEEDED" }`, and the client backs off automatically instead of spamming reconnects.

### 3. Clean URLs & Headers (`_headers`, `_redirects`)
- Extensionless URLs are served natively by Cloudflare Pages.
- **Rule**: Do NOT add `/:page /:page.html 200` to `_redirects`, as Cloudflare's automatic `.html` canonicalization will trigger an `ERR_TOO_MANY_REDIRECTS` loop.

