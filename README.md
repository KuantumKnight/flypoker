# Fly Poker

Watch six virtual fruit flies play no-limit Texas Hold’em in a 3D card room.
Each seat has a private view of the deal and a trained poker readout. PokerKit
handles legal moves, the board and payouts. All wagers use play chips.

![The six flies at the Fly Poker table](public/table.jpg)

## Watch a hand locally

Use Node.js 22.6 or later and a WebGL 2 browser. Four GPU-recorded hands work
without an API server, model download or environment variables.

```powershell
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The table loads while
[The Bow](character-study/README.md) plays. The seven-second intro starts
muted. Select **Skip intro** or press **Escape** to go straight to the table.
Reduced motion and direct replay links bypass the film.

Select **Play hand** to start the recording. Switch
between broadcast, overhead and macro views, drag to orbit or hide the hole
cards. Audio starts muted. Use the timeline or open **Hand history** to jump
to a decision. At showdown the table shows the gross award and the net change
at each seat. The replay picker also includes a three-way split.

![Macro view of Vesper with the dealer button, two hole cards and four chip denominations](docs/macro.jpg)

The archive contains independent deals. Each starts with six stacks of 2,000
and blinds of 10/20. A live tournament carries chips across hands, rotates
the button and handles eliminations. The live engine estimates each seat’s
expected pot share from 256 seeded samples of unknown cards using that seat’s
cards, the board and the number of opponents. This estimate assumes uniform
opposing hands. Replays retain their recorded estimates.

## Run the optional live API

```powershell
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r services/api/requirements.txt
pip install -r services/api/requirements-dev.txt  # optional test tooling
py -3.12 -m uvicorn flypoker.main:app --app-dir services/api --reload --port 8000
```

For the validated RTX 5070 host, install the CUDA overlay too:

```powershell
pip install -r services/api/requirements-gpu.txt
```

## Connect the web client to a running host

```powershell
$env:NEXT_PUBLIC_API_URL = "http://localhost:8000"
$env:NEXT_PUBLIC_LIVE_WS_URL = "ws://localhost:8000/v1/live/ws"
npm run dev
```

The WebGL scene ships real, license-tracked assets in `public/models/`: the
CC-BY Spy Fly body, the CC0 Poker Pack table/card/chip meshes, and a CC0
Kenney chair mesh from OpenGameArt. Run `node scripts/prepare-table-fly.mjs`
to rebuild the smaller articulated fly mesh from the original. The cloth,
compound eyes and wing membranes use custom shaders. Card faces, patterned
backs and chip denominations are drawn locally.

Set `NEXT_PUBLIC_FLY_GLTF_URL` only when
substituting another verified, license-compatible production GLB. WebGL is the
required presentation path; unsupported or unrecoverable contexts show an
explicit error state rather than an invented replacement scene. See
`public/models/CREDITS.md` and `ATTRIBUTIONS.md` before redistributing the
build.

The landing page opens the first bundled recording whenever the
live table is unavailable. Playback and its social preview are served from the
web deployment, independent of the GPU host and replay Blob. The production
adapter boundary is in `services/api/flypoker/brain_adapter.py`;
install `services/api/requirements-gpu.txt` and provide the checksum-verified
MaleCNS files plus a versioned readout manifest under `artifacts/` before
switching the runtime from `simulated` to `flybrain`.

## Checks

```powershell
npm run test:replay
npm run lint
npm run typecheck
npm run build
py -3.12 -m compileall -q services/api/flypoker
py -3.12 -m pytest -q services/api/tests
py -3.12 training/train_readouts.py --output artifacts/readout-fixture
.venv312\Scripts\python.exe scripts/export-protocol-schema.py
py -3.12 scripts/export-protocol-types.py
```

The real connectome integration intentionally fails closed when its model data
or artifacts are absent. This keeps the interface honest: the development
adapter is labeled simulated and never presents mock activity as biological
evidence.

Probe the optional runtime without starting the web service:

```powershell
.venv312\Scripts\python.exe scripts/probe-flybrain.py --device cuda --steps 50
```

The checked-in `artifacts/readout-fixture` is an offline-reservoir validation
fixture only. It proves the PCA/readout/manifest contract and is not a
MaleCNS-derived artifact; replace it with a real connectome trace and hash
before enabling `FLYPOKER_MODE=flybrain`.

Verify the Windows spawn worker and six-lane readout independently with:

```powershell
.venv312\Scripts\python.exe scripts/verify-brain-worker.py
.venv312\Scripts\python.exe scripts/verify-readout.py
.venv312\Scripts\python.exe scripts/launch-preflight.py
.venv312\Scripts\python.exe scripts/smoke-live-api.py
.venv312\Scripts\python.exe scripts/load-test.py --clients 200 --seconds 60
.venv312\Scripts\python.exe scripts/soak-test.py --hours 0.01 --hands 100
.venv312\Scripts\python.exe scripts/soak-test.py --gpu --hours 12 --hands 100000 --database data/soak-gpu-12h.db
.venv312\Scripts\python.exe scripts/soak-test.py --hours 0.001 --hands 2 --database data/replay-check.db
.venv312\Scripts\python.exe scripts/verify-replay.py --database data/replay-check.db
```

After installing the validated GPU stack (`flybrain==0.1.0` plus
`cupy-cuda13x`) and downloading the two checksum-verified files into
`fly-data/`, run the real host with:

```powershell
$env:FLYPOKER_MODE = "flybrain"
$env:FLY_DATA = "fly-data"
$env:FLYPOKER_READOUT_DIR = "artifacts/readout-male-cns-gpu"
$env:FLY_DEVICE = "cuda"
$env:FLY_BRAIN_SEED = "20260921"
.venv312\Scripts\python.exe -m uvicorn flypoker.main:app --app-dir services/api --port 8000
```

The browser and API fail closed when these variables or artifacts are absent.

For a read-only launch gate on the Windows host, run
`scripts/launch-preflight.py --production`. It checks the CUDA tools,
connectome/readout gates, production origins, tunnel configuration, and
replay Worker wiring without printing any secret values.

## Recording hands and evaluating the model

The archive order lives in `lib/recordings.ts`. The public journals are
`hand-142`, `hand-2718`, `hand-1729` and the original `featured`. With the
FlyBrain GPU stack and MaleCNS data installed, record an independent deal
into a new file and add its slug to the picker.

```powershell
.venv312\Scripts\python.exe scripts/record-featured-replay.py --deal-seed 82 --output public/replays/hand-82.json
```

The command writes the public files only if one real FlyBrain hand completes,
the connectome matches the trained manifest, telemetry is present, PokerKit
actions remain legal, and the runtime records no brain fallbacks. It does not
upload the recording. If the static hand is missing from a deployment, the UI
shows an explicit unavailable message and does not invent live cards.

The public [model card](app/research/page.tsx) is generated from the versioned readout
manifest. The released 2,400-sample manifest uses seeded synthetic states.
Its targets come from the project's engineered equity/pot-odds teacher. It reports
macro-F1 for action and sizing, raw legality, and legality after the runtime
guard. The guard enforces legality and its 100% rate is a safety check, not a
learned score.

To run the multi-seed, whole-hand holdout and controls on a GPU host:

```powershell
.venv312\Scripts\python.exe training/train_readouts.py --output artifacts/readout-male-cns-gpu --samples 2400 --reservoir flybrain --device cuda --seed 20260921
.venv312\Scripts\python.exe training/evaluate_readouts.py --hands 80 --seeds 20260921,20260922,20260923 --device cuda
```

The evaluator generates seeded legal PokerKit hands, keeps each full hand in
one split, and compares FlyBrain traces with engineered features, a random
reservoir, and a shuffled-label control. The experiment uses the same explicit
teacher heuristic; it does not measure human poker ability or fly cognition.

Replay pages include key-decision navigation, share links, and per-hand social
previews. Vercel deployments record aggregate page views with Analytics. Replay start,
completion, and share events are opt-in with
`NEXT_PUBLIC_ENABLE_REPLAY_EVENTS=1`; Vercel requires Pro or Enterprise for
custom events. The event properties contain only the replay slug, not an
account or player identifier.

## Portfolio deployment on Vercel

The public portfolio UI is a normal Next.js deployment on Vercel. It does not
need the RTX 5070 to stay on: when the laptop API is unavailable, the page
shows the asleep state and can read the latest recorded replay from
`NEXT_PUBLIC_REPLAY_API_URL`.

Replay storage uses a private Vercel Blob store named `fly-poker-replays`.
The Hobby plan is enough for compact replay journals. The Vercel API routes
`/api/replays/latest`, `/api/replays/{slug}`, and `/api/replays/ingest` handle
readback and authenticated uploads; Cloudflare R2 is optional and is not
required for this deployment.

The shared live table has **Start simulation** and **Stop simulation** controls
when the server control token is configured. Set a random 64-character
`FLYPOKER_CONTROL_TOKEN` as a
server-only secret on both the GPU API and the Next.js deployment; never expose
it through a `NEXT_PUBLIC_` variable. Set `FLYPOKER_CONTROL_API_URL` on Next.js
to the GPU API origin if it differs from `NEXT_PUBLIC_API_URL`. The browser
calls a same-origin Next.js proxy, which authenticates to the GPU host. Stopping
returns to the last completed hand and leaves the FlyBrain worker warm so the
next start is quick.

In the Vercel project, add the client-safe variables when the live host is
ready:

```text
NEXT_PUBLIC_API_URL=https://live.example.com
NEXT_PUBLIC_LIVE_WS_URL=wss://live.example.com/v1/live/ws
NEXT_PUBLIC_REPLAY_API_URL=https://flypoker.vercel.app/api
```

Also set `FLYPOKER_CONTROL_API_URL=https://live.example.com` and the same
server-only `FLYPOKER_CONTROL_TOKEN` on Vercel and the GPU API host. Generate a
token with `python -c "import secrets; print(secrets.token_hex(32))"` and store
it as a secret; do not add it to client-visible variables or commit it.

Deploy from the repository root with `vercel --prod`, or connect the GitHub
repository in the Vercel dashboard for automatic deployments. The short free
address is intended to be `flypoker.vercel.app` if that project name is
available.

## Optional Cloudflare laptop tunnel

Cloudflare Tunnel is only used to expose the occasional live FastAPI host. It
does not need R2 or a public port on the laptop:

```powershell
$env:NEXT_PUBLIC_API_URL = "https://live.example.com"
$env:NEXT_PUBLIC_LIVE_WS_URL = "wss://live.example.com/v1/live/ws"
$env:NEXT_PUBLIC_REPLAY_API_URL = "https://flypoker.vercel.app/api"
```

Copy `infra/cloudflared/config.example.yml` to `config.yml`, replace the live
hostname, then run `cloudflared tunnel run --config config.yml`. The Windows
installer also reads the linked Vercel Blob token from `.env.local` so replay
uploads do not require a second secret.

## Attribution and limits

The optional neural runtime is built around the open-source
[fly.ai / FlyBrain implementation](https://github.com/alextitonis/fly.ai) and
the public MaleCNS data, with their licenses and citations retained alongside
the downloaded artifacts. Poker rules are delegated to
[PokerKit](https://pokerkit.readthedocs.io/en/stable/reference.html). The
connectome is biological source material; the poker encoder, teacher policy,
PCA, and linear readouts are engineered software. This project does not claim
that biological flies understand poker.

See [ATTRIBUTIONS.md](ATTRIBUTIONS.md) for the external-work and data notes.
