# Pixora

Pixora is an original, responsive social networking application. This first beta includes real account registration/login, MongoDB-backed profiles and posts, image uploads, a personalized following feed, discovery, likes, comments, and follow requests for private accounts.

## Requirements

- Node.js 20+
- npm 10+
- A MongoDB Atlas cluster and database user, or Docker for local MongoDB development

## Set up MongoDB Atlas

1. Create a MongoDB Atlas cluster and a database user with access to the Pixora database.
2. In Atlas Network Access, allow the IP address of the machine running the API.
3. Copy `.env.example` to `server/.env`, replace the `MONGODB_URI` placeholders with the Atlas connection string, and set `MONGODB_DB_NAME` to the database name Pixora should use. If you leave `MONGODB_DB_NAME` unset, the database path in `MONGODB_URI` is used. URL-encode special characters in the database username or password.
4. Set unique, private `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` values. Set `OPENAI_API_KEY` only if you want to enable text moderation.
5. Install dependencies with `npm install`, start both apps with `npm run dev`, and open `http://localhost:5173`.

Never commit `.env` or share your Atlas database credentials. `.env` is ignored by git.
Keep `LOCAL_DATABASE_FALLBACK=false` when using Atlas. The server will fail to start if Atlas is unavailable instead of silently sending writes to a different database.

For local development instead of Atlas, set `MONGODB_URI=mongodb://127.0.0.1:27017/`, set `MONGODB_DB_NAME=pixora`, and start the included MongoDB service with `docker compose up -d mongo`. The root `.env.example` file contains placeholders only.

To create local-only demo accounts, point `MONGODB_URI` at your local MongoDB before running `npm run demo-account -w server`. The script refuses production and non-local MongoDB hosts. These are explicitly labeled test accounts and all use the dummy password `PixoraDemo123!`; the moderator account is `moderator@pixora.local`. Do not use these credentials outside local development.

To provision one account directly, run `npm run add-user -w server -- <username> <email> <password> "<name>"`. It uses the MongoDB URI and DNS settings from the server configuration; use the same database as the running API.

## Community safety

When `OPENAI_API_KEY` is configured, Pixora sends user-written post, comment, story, reel, and direct-message text to OpenAI's Moderation API. Text categorized as harassment or hate is held from other users until an administrator approves or rejects it. No accounts are automatically banned. Because direct-message text is included, configure this only after informing users about the external processing. If the API key is missing or moderation is unavailable, non-empty text is not submitted.

The API is available at `http://localhost:4000/api`. Vite proxies `/api` and `/uploads` during development. Local uploads are stored under `server/uploads/`; production uploads go directly from the browser to Vercel Blob and are validated by the API before being saved.

## Deploy the full stack to Vercel

The root `vercel.json` builds the React/Vite client and routes `/api/*` to a Vercel Function that runs the Express API. MongoDB Atlas stores application data, Vercel Blob stores production media, and the UI polls the API for message and notification updates. Local development continues to run the Express server and Vite proxy.

1. In Vercel Project Settings → Build and Development Settings, set **Root Directory** to the repository root (not `client/`).
2. Create and connect a **public Vercel Blob** store to the project. Select **Add a read-write token env var to this connection** so Vercel sets `BLOB_READ_WRITE_TOKEN`.
3. Add these environment variables to the Vercel project for Production and Preview:
   - `MONGODB_URI` and `MONGODB_DB_NAME` for MongoDB Atlas.
   - `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET`, each a unique, private random value of at least 24 characters.
   - `BLOB_READ_WRITE_TOKEN` from the connected Blob store.
   - `CLIENT_ORIGIN` set to the deployed site origin, for example `https://pixora.example.com` (no trailing slash). If unset on Preview, Pixora uses Vercel's `VERCEL_URL`.
   - `OPENAI_API_KEY` if text moderation and publishing captions/messages are required.
4. Ensure Atlas Network Access permits connections from the deployed Vercel Functions, then redeploy.

The root build command is `npm run build`; the static output is `client/dist`. No separate API host or socket URL is needed. Never commit database credentials, JWT secrets, or Blob tokens. No demo accounts or seed data are created by deployment.

The implemented route contract is documented in [`docs/openapi.yaml`](./docs/openapi.yaml).

## Available workflows

- Register, sign in with an email address or username, refresh a session, and log out. Refresh credentials are stored in an HTTP-only cookie and sessions are persisted as hashed tokens.
- Successful password sign-ins are recorded in the MongoDB `loginhistories` collection as a `userId` reference and timestamp. The authenticated `/api/auth/login-history` endpoint returns the latest 50 entries for the current user only.
- Edit profile details and public/private account visibility.
- Publish image posts with captions and hashtags, browse feed/discovery, like and comment.
- Follow public profiles or request access to private profiles. Owners can approve or decline requests.
- Share 24-hour stories, reels, and direct messages; administrators can review reported content and held moderation items.

## Build and checks

```sh
npm run typecheck
npm run build
```

This is a beta foundation; automated moderation is a screening signal and administrator decisions remain necessary.
