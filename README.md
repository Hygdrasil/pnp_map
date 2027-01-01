# pnp_map

## Frontend development

The browser application is written in TypeScript under `frontend/src/`. The TypeScript compiler writes browser modules to `static/js/`, which Rocket embeds at compile time. The UI continues to use the existing HTML, CSS, Bootstrap, Konva canvas, and Rust API.

`script.ts` coordinates startup and WebSocket updates; `api.ts` validates JSON from HTTP and WebSocket responses; `images.ts` owns loaded token and map images; `canvas_helper.ts` renders the map and tokens; `mouse_handler.ts` handles movement, fog, drawing, and uploads; `initiative.ts` renders the initiative widget. Reusable coordinate and movement math lives in `geometry.ts`.

The backend keeps the existing `/api` endpoints. WebSocket updates use Serde's externally tagged enum format, and initiative order is a JSON array. Rust types marked with `ts-rs` generate the browser contracts for those payloads. Runtime validation still checks WebSocket JSON before the application uses it.

Install the frontend build tools once:

```sh
npm install
```

Generate shared contracts, check strict types, build the browser files, and run logic tests without a browser with:

```sh
npm run generate:types
npm run typecheck
npm run build:frontend
npm test
```

`generate:types` runs the Rust binding export tests. Rust structures marked with `ts-rs` write their bindings to `frontend/src/generated/`; those files are generated and must not be edited by hand. The generator records JavaScript import extensions so the compiled modules load directly in Firefox and other browsers without a bundler.

## Managing the state

The GM menu links to `manage/index.html`, which can

- create a zip backup of maps, fog, drawings, tokens and initiative, and restore it,
- add and remove PC tokens on all maps,
- clear the state of one map or of all maps,
- delete a map.

Backups record `STATE_VERSION` from `src/maps.rs`. Increase it when the stored map state changes incompatibly. A backup with another version, or with a state which cannot be loaded, can still be restored as images only: maps and tokens come back and every map starts cleared.

The page has no login of its own, like the rest of the GM view.

## Production build

Cargo compiles the TypeScript frontend through `build.rs` whenever frontend sources or build settings change. Install the Node.js dependencies first, then the usual Cargo command builds both the browser modules and the Rust application:

```sh
npm ci
cargo build --release
```

The compiled JavaScript is written to `static/js/` and ignored by Git. Node.js and the TypeScript tooling are build-time requirements; the deployed application serves the generated JavaScript and does not run TypeScript or Node.js.

`npm run build:frontend` remains available for compiling the frontend directly, and `npm run build` generates Rust bindings before running the production Cargo build. A normal `cargo build` or `cargo run` recompiles the frontend when its TypeScript inputs change.
