# Docker Setup

An alternative to the one-line VPS installer (`install.sh`) for anyone who prefers containers —
local use, a NAS, or a VPS that already runs Docker. The app itself is identical; only the
process management differs (Docker instead of PM2/Nginx).

## Prerequisites

- Docker with the Compose plugin ([get Docker](https://docs.docker.com/get-docker/))
- A Google OAuth client (same 5-minute setup as the main install — see the
  [README](../README.md#-installation), step 1)

> ⚠️ The domain requirement still applies for anything internet-facing: Google OAuth does not
> accept bare IPs. For local use, `http://localhost:3000` works fine as the OAuth origin.

## Quickstart — prebuilt image (recommended)

Every release is published as a multi-arch image (amd64 + arm64) at
`ghcr.io/fenjo26/opengsc`. Nothing is built on your machine, so a 1 GB VPS, a NAS or a
default Docker Desktop install is enough. Two files make the whole install:

```bash
mkdir opengsc && cd opengsc
curl -fsSLO https://raw.githubusercontent.com/fenjo26/OpenGSC/main/deploy/compose.yaml
curl -fsSL https://raw.githubusercontent.com/fenjo26/OpenGSC/main/.env.template -o .env
nano .env         # set NEXTAUTH_SECRET, NEXTAUTH_URL, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET

docker compose up -d
```

Open `http://localhost:3000` (or whatever `NEXTAUTH_URL` you configured) and sign in with Google.
Generate the secret with `openssl rand -base64 32`.

Updating:

```bash
docker compose pull
docker compose up -d
```

To stay on a specific release instead of `latest`, set `OPENGSC_VERSION=1.21.1` in `.env`.

### Windows and macOS

Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and run the same
commands in PowerShell or Terminal — `curl` ships with Windows 10 and later (in PowerShell type
`curl.exe`, since `curl` there is an alias for something else), or simply download the two files
in a browser and save the template as `.env`. Edit `.env` in any text editor. No Node, no
database server, no build tools on the host. For local use `http://localhost:3000` works as the
Google OAuth origin.

## Quickstart — build from source

For contributors, or when you want to run a commit that isn't released yet:

```bash
git clone https://github.com/fenjo26/opengsc.git
cd opengsc

cp .env.template .env
nano .env

docker compose up -d --build
```

> ⚠️ The **build** stage compiles the app with Turbopack, which peaks around 2.4 GB of memory —
> and a container cannot add swap to paper over a shortage, so the memory has to be real
> (Docker Desktop: check the VM's allocation). The running container is far lighter; a 1 GB
> limit works fine once the image is built. If that's a problem, use the prebuilt image above.

Updating a source build:

```bash
git pull
docker compose up -d --build
```

## How the container behaves

- `DATABASE_URL` in `.env` is ignored — inside the container the SQLite file always lives at
  `/data/prod.db` on the `opengsc-data` named volume, so it survives rebuilds and updates.
- The container runs `prisma db push` on every start, which applies schema changes
  automatically after updates.
- `PORT=8080` in `.env` (or `PORT=8080 docker compose up -d`) changes the host port.
- The in-app **Update** button is for the PM2 install; with Docker, update from the host as above.

## Cloudflare Tunnel (HTTPS without a reverse proxy)

Both compose files include an optional `cloudflared` service. It connects out to Cloudflare, so
the instance gets a public HTTPS hostname with Cloudflare's certificate and protection — no open
ports, no Nginx/Caddy, works behind home NAT. The Cloudflare side is free.

1. You need a domain on Cloudflare. In **Zero Trust → Networks → Tunnels** create a tunnel
   (type *Cloudflared*) and copy its token from the install command.
2. Add a **public hostname** to the tunnel, e.g. `gsc.example.com`, with service
   `HTTP` → `opengsc:3000`.
3. In `.env`:

   ```bash
   NEXTAUTH_URL="https://gsc.example.com"
   COMPOSE_PROFILES=tunnel
   CLOUDFLARE_TUNNEL_TOKEN="eyJh…"
   OPENGSC_CLIENT_IP_HEADER=cf-connecting-ip
   ```

   The last line makes login rate limits see the visitor's real address, which cloudflared
   passes in `CF-Connecting-IP`.

4. In Google Cloud Console add `https://gsc.example.com` as an origin and
   `https://gsc.example.com/api/auth/callback/google` as a redirect URI.
5. `docker compose up -d` — `docker compose logs cloudflared` should show
   "Registered tunnel connection".

With the tunnel in place, remove the `ports:` mapping from the compose file (or bind it to
`"127.0.0.1:3000:3000"`), so the app is reachable only through Cloudflare — otherwise anyone who
reaches port 3000 directly can forge `CF-Connecting-IP`. OpenGSC itself still runs on your machine or VPS:
Cloudflare Workers can't host it, because it is a long-running Node process with background
schedulers.

## Reverse proxy / SSL

For an internet-facing deployment put any reverse proxy in front (Caddy, Traefik, Nginx) and
point `NEXTAUTH_URL` at the public HTTPS URL. Minimal Caddy example:

```
your-domain.com {
    reverse_proxy localhost:3000
}
```

Remember: `NEXTAUTH_URL` must exactly match the Authorized redirect URI configured in Google
Cloud Console (`https://your-domain.com/api/auth/callback/google`), including the scheme.

## Other platforms (Railway, Fly.io, …)

Point the platform at the prebuilt image `ghcr.io/fenjo26/opengsc:latest` instead of building
the repository there — most PaaS build machines don't have the 2.4 GB the build needs.

The image keeps all state in `/data/prod.db` and deliberately declares no Docker `VOLUME` —
on PaaS platforms anonymous volumes are either unsupported or silently lose the database
between deploys (each deploy starts a fresh container). If you deploy the image outside
Compose, attach a volume to `/data` through the platform's own mechanism (on Railway:
service → Volumes → new volume, mount path `/data`). Without a mounted `/data` the database
lives in the container's writable layer and is wiped on every redeploy.

## Backups

Everything lives in one SQLite file on the volume:

```bash
docker compose cp opengsc:/data/prod.db ./backup-$(date +%F).db
```

## Troubleshooting

- **`redirect_uri_mismatch`** — `NEXTAUTH_URL` doesn't match the redirect URI in Google Console
  (see the main [README troubleshooting](../README.md#troubleshooting)).
- **Container restarts in a loop** — `docker compose logs opengsc`; the most common cause is a
  malformed `.env` (quotes/spaces around values are fine, missing `NEXTAUTH_SECRET` is not).
- **Where is my data?** — `docker volume inspect opengsc_opengsc-data` shows the host path.
