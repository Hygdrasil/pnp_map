# pnp_map

## Frontend development

The browser application is written in TypeScript under `frontend/src/`. The TypeScript compiler writes browser modules to `static/js/`, which Rocket embeds at compile time. The UI continues to use the existing HTML, CSS, Bootstrap, Konva canvas, and Rust API.

`script.ts` coordinates startup and WebSocket updates; `api.ts` validates JSON from HTTP and WebSocket responses; `images.ts` owns loaded token and map images; `canvas_helper.ts` renders the map and tokens; `mouse_handler.ts` handles movement, fog, drawing, and uploads; `initiative.ts` renders the initiative widget. Reusable coordinate and movement math lives in `geometry.ts`.

The backend keeps the existing `/api` endpoints. WebSocket updates use Serde's externally tagged enum format, and initiative order is a JSON array. Rust types marked with `ts-rs` generate the browser contracts for those payloads. Runtime validation still checks WebSocket JSON before the application uses it.

Install the frontend development tools once:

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

## Production build

Build the TypeScript frontend before compiling the Rocket binary, because `include_dir` embeds `static/js/` into the executable:

```sh
npm run build
```

This produces a release Rust binary containing the compiled frontend. Node.js and the TypeScript tooling are build-time requirements only; the deployed application serves the generated JavaScript and does not run TypeScript or Node.js.

For local Rust-only work, `cargo run` uses the last generated frontend in `static/js/`. After changing TypeScript source, run `npm run build:frontend` before restarting the Rust server.
