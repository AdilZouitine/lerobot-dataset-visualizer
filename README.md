# LeRobot Dataset Visualizer

An interactive web application for exploring and visualizing robotics datasets in the [LeRobot](https://github.com/huggingface/lerobot) format. Browse episodes, watch synchronized video, and inspect time-series sensor data — all in the browser.

## Features

- **Dataset & episode navigation** — sidebar and keyboard shortcuts (`↑`/`↓`) to jump between episodes; `←`/`→` to step frame-by-frame
- **Synchronized video & data** — video playback locked to interactive charts; scrub or click the chart to seek
- **Private dataset support** — set `HF_TOKEN` to access gated HuggingFace datasets
- **Efficient data loading** — Parquet + JSON with pagination and chunking via [hyparquet](https://github.com/hyparam/hyparquet)
- **Responsive UI** — Next.js App Router, React, Recharts, Tailwind CSS

## Keyboard shortcuts

| Key | Action |
|-----|--------|
| `Space` | Play / pause |
| `←` / `→` | Step 1 frame (paused) or 10 frames (playing) |
| `↑` / `↓` | Previous / next episode |

---

## Development

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

### Environment variables

| Variable | Required | Description |
|----------|----------|-------------|
| `HF_TOKEN` | For private datasets | HuggingFace API token with read access |

Create a `.env.local` file in the project root:

```bash
HF_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx
```

---

## Self-hosting (Docker)

The recommended way to run the visualizer on an internal machine is with Docker. The multi-stage build produces a minimal image (~150 MB) running as a non-root user with a read-only filesystem and all Linux capabilities dropped.

### Prerequisites

- [Docker](https://docs.docker.com/get-docker/) ≥ 20
- [Docker Compose](https://docs.docker.com/compose/install/) v2 (included with Docker Desktop)

### Quick start

**1. Create a `.env` file with your HuggingFace token** (only needed for private datasets):

```bash
echo "HF_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx" > .env
```

> `.env` is git-ignored and never baked into the image — the token is injected at runtime only.

**2. Build and start:**

```bash
docker compose up -d --build
```

The app is now available at `http://localhost:3000` (or `http://<machine-ip>:3000` from any machine on the same network).

**3. Check logs / status:**

```bash
docker compose logs -f
docker compose ps
```

### Updating

```bash
git pull
docker compose up -d --build
```

Docker Compose replaces the running container automatically.

### Stopping

```bash
docker compose down
```

---

### Security properties

The container is hardened beyond Docker's defaults:

| Setting | Effect |
|---------|--------|
| Non-root user (`app`) | Process cannot write outside `/app` or install software |
| `read_only: true` | Container filesystem is immutable at runtime |
| Named volume `nextjs-cache` → `/app/.next/cache` | Only location Next.js is allowed to write to at runtime; persists across restarts |
| `tmpfs: /tmp` | `/tmp` is writable in memory only (required by Next.js) |
| `cap_drop: ALL` | All Linux capabilities removed (no `chown`, `bind` to low ports, etc.) |
| `no-new-privileges` | Process cannot escalate via setuid binaries |
| `mem_limit: 512m` | Caps memory to prevent resource exhaustion |
| `HF_TOKEN` via env | Token never written to the image layer or filesystem |

> **Note on dataset caching:** the app streams parquet files and video directly from HuggingFace on every request — there is no local dataset cache today. The `nextjs-cache` volume only persists Next.js's internal route-compilation and fetch-cache metadata, which speeds up cold starts after a container restart.

### Potential future evolution: server-side dataset cache

All HuggingFace content is fetched live on every request. For self-hosted deployments on a local network, adding a server-side disk cache would meaningfully reduce latency and HuggingFace bandwidth:

**Parquet / metadata files** (lower effort, ~a few hours)

The app funnels all parquet fetches through a single utility function (`src/utils/parquetUtils.ts`), so caching can be added in one place. The approach:
- On first fetch, download the file and write it to a cache volume alongside its `ETag`
- On subsequent fetches, send a conditional `GET` with `If-None-Match: <etag>` — HuggingFace returns `304 Not Modified` (no body, cheap) if nothing changed, or a fresh `200` if it has
- Serve from disk on `304`, overwrite cache on `200`

**Video files** (higher effort, ~a day or two)

Videos are already proxied through `/api/video-proxy`. The proxy can be extended to cache files to disk and serve byte-range requests (`Range:` headers) locally, which would make scrubbing much faster. The main complexities are:
- **Write-through streaming**: the first request should be proxied from HuggingFace and written to disk simultaneously, so the user doesn't wait for a full download before playback starts
- **Stampede protection**: a per-URL in-flight dedup map to avoid multiple parallel downloads of the same file
- **LRU eviction**: video files can be hundreds of MB each; a configurable `VIDEO_CACHE_MAX_GB` cap with eviction of least-recently-used files is needed to prevent filling the disk

In Docker, both caches would be mounted as additional named volumes so they survive container restarts.

### Running without Compose (plain Docker)

```bash
docker build -t lerobot-viewer .

docker volume create lerobot-nextjs-cache

docker run -d \
  --name lerobot-viewer \
  --restart unless-stopped \
  -p 3000:3000 \
  -e HF_TOKEN=hf_xxxxxxxxxxxxxxxxxxxx \
  --read-only \
  --mount type=volume,src=lerobot-nextjs-cache,dst=/app/.next/cache \
  --tmpfs /tmp \
  --cap-drop ALL \
  --security-opt no-new-privileges \
  --memory 512m \
  lerobot-viewer
```

---

## Technologies

- [Next.js](https://nextjs.org/) (App Router)
- [React](https://react.dev/)
- [Recharts](https://recharts.org/)
- [hyparquet](https://github.com/hyparam/hyparquet)
- [Tailwind CSS](https://tailwindcss.com/)

## Contributing

Contributions, bug reports, and feature requests are welcome — please open an issue or pull request.

### Acknowledgement
Originally created by [@Mishig25](https://github.com/mishig25), taken from [huggingface/lerobot#1055](https://github.com/huggingface/lerobot/pull/1055).
