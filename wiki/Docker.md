# Docker

An alternative to the VPS installer, for local use, a NAS, or a server that already runs Docker. The app is identical; only process management differs (Docker instead of PM2 + Nginx).

## Prerequisites

- Docker with the Compose plugin. On Windows and macOS: [Docker Desktop](https://www.docker.com/products/docker-desktop/).
- A Google OAuth client: [Google Cloud Setup](Google-Cloud-Setup). For purely local use, `http://localhost:3000` is accepted as origin and `http://localhost:3000/api/auth/callback/google` as redirect URI.

## Quick start: prebuilt image (recommended)

Every release is published as a multi-arch image (amd64 + arm64) at `ghcr.io/fenjo26/opengsc`. Nothing is built on your machine, so a 1 GB VPS, a NAS or a default Docker Desktop install is enough.

```bash
mkdir opengsc && cd opengsc
curl -fsSLO https://raw.githubusercontent.com/fenjo26/OpenGSC/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/fenjo26/OpenGSC/main/.env.template -o .env
nano .env       # set NEXTAUTH_SECRET, NEXTAUTH_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET
docker compose up -d
```

Open `http://localhost:3000` (or your `NEXTAUTH_URL`) and sign in. See [First Login, Accounts and Team](First-Login-and-Team). Generate the secret with `openssl rand -base64 32`.

**Windows:** the same commands work in PowerShell (type `curl.exe`; plain `curl` is an alias there), or download the two files in a browser and save the template as `.env`. No Node, database server or build tools on the host.

To stay on one release instead of `latest`, set `OPENGSC_VERSION=1.20.0` in `.env`.

## Quick start: build from source

For contributors or unreleased commits:

```bash
git clone https://github.com/fenjo26/opengsc.git
cd opengsc
cp .env.template .env
nano .env
docker compose up -d --build
```

**Real memory for the build.** The image build compiles with Turbopack, which peaks around 2.4 GB, and a container can't add swap. On Docker Desktop, check the VM's memory allocation. The running container is much lighter; a 1 GB limit is fine once built. Short on memory? Use the prebuilt image.

## How the container behaves

- **`DATABASE_URL` in `.env` is ignored.** The SQLite file always lives at `/data/prod.db` on the `opengsc-data` named volume, so it survives rebuilds and updates.
- The container runs `prisma db push` on every start, so schema changes are applied automatically after an update.
- `PORT=8080` in `.env` changes the host port; inside the container the app always listens on 3000.
- Find the data on the host: `docker volume inspect opengsc_opengsc-data`.

## Updating

Prebuilt image:

```bash
docker compose pull
docker compose up -d
```

Source build:

```bash
git pull
docker compose up -d --build
```

The in-app **Update** button is designed for the PM2 install. With Docker, update from the host as above.

## Cloudflare Tunnel

Both compose files include an optional `cloudflared` service: a public HTTPS hostname with Cloudflare's certificate and protection, no open ports, no reverse proxy, works behind home NAT. The Cloudflare side is free.

1. With a domain on Cloudflare, create a tunnel in **Zero Trust → Networks → Tunnels** (type *Cloudflared*) and copy its token.
2. Add a public hostname, e.g. `gsc.example.com`, with service `HTTP` → `opengsc:3000`.
3. In `.env`:
   ```bash
   NEXTAUTH_URL="https://gsc.example.com"
   COMPOSE_PROFILES=tunnel
   CLOUDFLARE_TUNNEL_TOKEN="eyJh…"
   OPENGSC_CLIENT_IP_HEADER=cf-connecting-ip
   ```
4. In Google Cloud add `https://gsc.example.com` as origin and `https://gsc.example.com/api/auth/callback/google` as redirect URI.
5. `docker compose up -d`; `docker compose logs cloudflared` should show "Registered tunnel connection".

Then remove the `ports:` mapping (or bind it to `"127.0.0.1:3000:3000"`), so the app is reachable only through Cloudflare and nobody can forge `CF-Connecting-IP` on port 3000.

OpenGSC itself still runs on your machine or VPS. Cloudflare Workers can't host it: it is a long-running Node process with background schedulers.

## Reverse proxy and SSL

For anything internet-facing, put a reverse proxy in front and point `NEXTAUTH_URL` at the public HTTPS URL. Caddy example:

```
gsc.example.com {
    reverse_proxy localhost:3000
}
```

`NEXTAUTH_URL` must exactly match the redirect URI in Google Cloud (`https://gsc.example.com/api/auth/callback/google`), including the scheme.

## Railway, Fly.io and other platforms

Use the prebuilt image `ghcr.io/fenjo26/opengsc:latest` rather than building there; most PaaS build machines lack the 2.4 GB the build needs. The image keeps all state in `/data/prod.db` and **deliberately declares no Docker `VOLUME`**. Attach a persistent volume at `/data` through the platform (Railway: service → Volumes → mount path `/data`). Without it, the database lives in the container's writable layer and is **wiped on every redeploy**.

## Backups

Everything is one SQLite file:

```bash
docker compose cp opengsc:/data/prod.db ./backup-$(date +%F).db
```

Scheduled encrypted backups from **Settings → Backups** also work in Docker. See [Updating and Backups](Updating-and-Backups#scheduled-backups).

## Talking to services on the host

Inside the container, `127.0.0.1` is the container itself. To reach something on the host (an A-Parser instance, say), use the host's LAN IP or `host.docker.internal`.

## Troubleshooting

- **`redirect_uri_mismatch`**: `NEXTAUTH_URL` doesn't match the redirect URI in Google Cloud.
- **Restarts in a loop**: `docker compose logs opengsc`. The usual cause is a malformed `.env`; a missing `NEXTAUTH_SECRET` is fatal.
- **Build killed**: not enough memory for the build stage, see above, or switch to the prebuilt image.
