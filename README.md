# 📋☁️ Clipboard Cloud

Instant, cross-device clipboard sync. Pair two devices with a QR code or a
6-digit code and anything copied on one appears on the other in real time —
no login required, with an optional account for permanent saved snippets.

## Tech stack

| Layer     | Choice |
|-----------|--------|
| Frontend  | Next.js 14 (App Router), TypeScript, plain CSS |
| Backend   | NestJS 10, TypeScript |
| Real-time | Socket.IO, WebRTC for large files |
| Redis     | Sessions, items, codes. Everything has an end time |
| Disk      | Shared files (deleted after 24 hours) and saved copies |
| MongoDB   | Accounts, saved items, push keys |

## Features

**Sharing**
- Text, links, pictures and files, live on every paired device (QR code or 6-digit code)
- Files over 50 MB go straight from browser to browser over WebRTC
- One-time items: they open on one device, then are gone for everyone
- Edit, pin, note, search, clear; items sent offline go out on reconnect
- Compare two texts together across devices

**Sessions**
- End after 1 hour, 24 hours or 7 days, with a countdown; the host can change it
- Host tools: lock, new code, remove a device (which also changes the code)
- Optional end-to-end encryption
- Devices nearby (same public IP) can ask to connect without a code

**Accounts (optional)**
- *My devices*: a private clipboard on every device logged in, no code needed
- Saved items with folders, tags and search; files are copied so they stay
- Password reset by email

**Beyond the page**
- Installed on Android, the site is in the Share menu (`share_target` in `manifest.json`)
- Push notifications, which never include the content
- Browser extension in [`extension/`](extension)

## How access works

Creating or joining a session gives a device a random **token**. Every socket message, upload and download is checked
against it, and the server stores only its hash. Knowing a session's address is not enough. Removing a device deletes
its token and replaces the code.

The browser keeps its tokens (and keys of encrypted sessions) in `localStorage`, so a refresh or a visit the next day
goes straight back in.

## How end-to-end encryption works

1. The browser makes a random AES-256-GCM key. **It is never sent to the server.**
2. The QR code and link carry it after the `#`, which browsers never send. The page then removes it from the address bar.
3. When joining with only the 6-digit code, the person pastes the key, copied from another device.
4. Text, notes, file names, files, both sides of the diff checker and the WebRTC introductions are all encrypted in the
   browser. The server refuses unencrypted items in an encrypted session.

The server still sees who is connected, when things are sent, their size and kind. Encryption doesn't protect against
someone who has the key, or against a server that serves altered page code.

## Project layout

```
backend/src/
  pairing/     sessions, codes, tokens, SessionGuard
  clipboard/   items, the live gateway, nearby devices
  files/       uploads, downloads, saved copies, cleanup
  push/ mail/  notifications, password emails
  auth/ account/
frontend/src/
  app/         pages (share/ receives from the phone's Share menu)
  hooks/       useSession, useOpened (decryption), useTransfers (WebRTC)
  components/  Composer, Slip (one item), Rail (session side panel), ...
extension/     Chrome extension; zipped to frontend/public for download
```

After changing `extension/`, zip it again:
`cd extension && rm ../frontend/public/clipboard-cloud-extension.zip && zip -r ../frontend/public/clipboard-cloud-extension.zip .`

## Running it locally

### 1. Start infra

```bash
docker compose up -d redis mongo
```

(Redis is optional for a quick demo of the core sync flow — if it's
unreachable, the backend transparently falls back to an in-memory store.
**MongoDB is currently required for the backend to start at all** — NestJS
awaits the Mongo connection during bootstrap, since `AuthModule`/`AccountModule`
are wired into the root `AppModule`. If Mongo is unreachable, the backend
retries for ~15 seconds then exits with a clear connection error rather than
hanging forever. If you only want the core pairing/clipboard-sync flow and
don't care about accounts, the quickest fix is to comment out `AuthModule`,
`AccountModule`, and the `MongooseModule.forRoot(...)` line in
`backend/src/app.module.ts`.)

### 2. Backend

```bash
cd backend
cp .env.example .env   # set JWT_SECRET
npm install
npm run start:dev
```

Runs on `http://localhost:4000`, REST under `/api`, Socket.IO on the same port.

### 3. Frontend

```bash
cd frontend
cp .env.local.example .env.local
npm install
npm run dev
```

Runs on `http://localhost:3000`.

### 4. Try it

Open `http://localhost:3000` in two browsers, start a session in one and type its code in the other.

## Optional settings

All are listed in `backend/.env.example`. The app runs without these three:

- **Password reset** needs `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`. Until then "Forgot your
  password?" is hidden.
- **Direct transfers** between strict networks need a TURN server: `TURN_URLS` (e.g. `turn:turn.example.com:3478`) and
  `TURN_SECRET`, the `static-auth-secret` of coturn with `use-auth-secret`.
- **Push keys** are made on first start and kept in MongoDB, unless `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are set.

## Testing

```bash
cd backend && npm test               # no Redis or MongoDB needed
docker compose up -d redis mongo
cd backend && npm run test:e2e       # HTTP and sockets, end to end
cd frontend && npm test
```

## Known limits

- A web page can only read the clipboard while it is in front, so "Send whatever I copy" pauses in the background.
- Items in encrypted sessions can't be saved to an account, since the server never has the key.
- The extension blocklist is no malware scan. Files other than pictures, PDF, audio and video always download, so an
  uploaded page can't run on the server's address.
