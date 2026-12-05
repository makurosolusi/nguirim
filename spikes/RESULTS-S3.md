# S3 — binary sizes, cold start, `--asset` embed

Bun 1.4.2, host macOS arm64. Spike code: `spikes/binary/` (`src/cli.ts`, `src/server.ts`, `measure.sh`, `coldstart.sh`).
CLI = noble ristretto255 + WebCrypto AES-GCM/HKDF + fetch + WebSocket + node:net + util.parseArgs. Server = Elysia + embedded `static/`.
All builds: `bun build --compile --minify --target=bun-<t>`; server adds `--asset=static`. Sizes in MB (1e6 bytes); gz = `gzip -9`, xz = `xz -9`.

## Sizes per target (no bytecode)

All 8 targets built without error (Android targets included: `bun-linux-aarch64-android`, `bun-linux-x64-android`).

| target | CLI raw | CLI gz | CLI xz | server raw | server gz | server xz |
|---|---|---|---|---|---|---|
| darwin-x64 | 69.3 | 28.3 | 20.3 | 69.7 | 28.4 | 20.3 |
| darwin-arm64 | 62.2 | 25.7 | 16.5 | 62.6 | 25.8 | 16.6 |
| linux-x64 | 81.3 | 36.5 | 27.6 | 81.7 | 36.6 | 27.7 |
| linux-arm64 | 81.3 | 36.6 | 25.7 | 81.6 | 36.6 | 25.7 |
| linux-aarch64-android | 88.5 | 35.1 | 23.3 | 88.9 | 35.2 | 23.4 |
| linux-x64-android | 91.1 | 36.4 | 26.0 | 91.4 | 36.5 | 26.1 |
| windows-x64 | 86.1 | 39.7 | 29.9 | 86.5 | 39.8 | 30.0 |
| windows-arm64 | 77.6 | 36.3 | 25.7 | 78.0 | 36.4 | 25.8 |

The Bun runtime is ~99% of every binary; our code adds < 1 MB (CLI vs server differ by 0.35 MB, mostly Elysia).
Size is a runtime constant, so the "lightest" lever is compression of release archives, not code.

## `--bytecode` (darwin-arm64)

| | raw | gz | xz | cold `-v` median (n=40, two rounds) |
|---|---|---|---|---|
| CLI plain | 62.24 | 25.70 | 16.55 | 14.2 / 15.2 ms (min 13.4) |
| CLI `--bytecode` | 64.37 (+3.4%) | 26.83 | 17.39 | 10.8 / 10.4 ms (min 9.5) |
| server plain | 62.61 | 25.80 | 16.63 | not measured |
| server `--bytecode` | 65.51 | 27.24 | 17.68 | not measured |

Cold start budget (< 150 ms): met by a wide margin even without bytecode. `-v` loads all imports (noble, node:net) statically.
Method: no hyperfine; `coldstart.sh` = 3 warmups + 40 wall-clock `subprocess.run` samples. Cold start only measured on
darwin-arm64 (the other targets cannot execute on this Mac; the Android build was run in termux-docker, see S5).

`--bytecode` constraints found:
- Defaults to CJS output, so **top-level `await` fails to build** (`"await" can only be used inside an "async" function`). Wrap the entry in `async function main()`.
- **`import.meta.dir` is wrong in a bytecode build**: it is the build-time source directory (`.../src`), not `/$bunfs/root`. Without bytecode it is `/$bunfs/root`. `Bun.main` (`/$bunfs/root/<name>`) is correct in both, so locate embedded files via `dirname(Bun.main)`.

## Embed mechanism: `--asset=<dir>` works

Tested `--asset=static` (dir of 3 files incl. a subdir), run from an unrelated cwd (`/tmp`):
- `Bun.embeddedFiles` lists `static/app.css`, `static/index.html`, `static/sub/x.txt` (relative path preserved).
- `Bun.file(join(dirname(Bun.main), "static", rel))` reads them; `readdirSync` on the dir works too. Served via Elysia (`return Bun.file(...)`): `/` 200, `/app.css` 200, `/sub/x.txt` 200, missing 404.
- Verified for plain and `--bytecode` builds on darwin-arm64. Not verified: windows path form of `Bun.main`.

The alternative, `import a from "./x.css" with { type: "file" }`, also works but gives hashed names (`/$bunfs/root/app-5zbvvaxz.css`) and needs one import per file; worse for a dist directory.

```ts
import { dirname, join } from "node:path";
// build: bun build --compile --asset=web ...   (dir "web" next to cwd)
const WEB_DIR = join(dirname(Bun.main), "web");
const f = Bun.file(join(WEB_DIR, rel)); if (await f.exists()) return f;
```
Note: the embedded path is the `--asset` argument as written (relative path preserved), so pass `--asset=web` after copying/building the dist into a dir named `web`, or build with cwd = the parent of that dir. Directory traversal guard (`..`) is still the caller's job.

## Recommendations

1. **Use `--bytecode` for the CLI**: ~4 ms faster start (about 28%), +2 MB raw / +0.8 MB xz. Cost: entry must be non-TLA and must not use `import.meta.dir` for embedded paths. For the server startup is not latency-critical; use `--bytecode` only if the same build script flag is shared (it works with the `dirname(Bun.main)` rule).
2. **Release archives**: `xz` saves ~35% more than gzip (e.g. darwin-arm64 CLI 16.5 vs 25.7 MB). Ship `.tar.xz` for unix targets (stock Termux has `xz`, per S5; keep a `.tar.gz` fallback for minimal Linux images without it) and `.zip` for windows. Expect ~16–30 MB downloads per target.
3. **Embed**: `--asset=<dir>` + `dirname(Bun.main)`.
4. CI budget "CLI size per target" should record raw and xz; raw is ~62–91 MB depending on target.
