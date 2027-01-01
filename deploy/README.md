# pnp_map behind a login, published with Tailscale Funnel

- `app`: pnp_map on an internal container network, without access to the internet or LAN.
- `login`: Caddy with password login and GM/player roles, on `127.0.0.1:8006`.

The application code is unchanged.

## Start

```sh
cd ~/projects/pnp_map/deploy
./setup.sh anna ben          # once; creates "gm" plus the named players, prints passwords
podman-compose up -d --build
```

The GM logs in as `gm` and opens `/gm`. Players open `/`.
Both are relative to the public link, which has a random path. The admin's
tunnel page shows it. Tailscale strips that path before Caddy sees a request.
Stop with `podman-compose down`. Do not add `-v`, that deletes the game data.

To take over an existing game, download a backup on the manage page of the old
instance and restore it on the manage page of this one.

Publishing needs the admin: see `project_management/ADMIN_PROXY.md`, section "pnp_map public".

## Limits

- Players can move tokens, clear fog and toggle the grid, as the player view offers.
  They cannot upload, draw, manage, select maps or fetch the original map images.
- Players still receive hidden tokens and the unfogged map in the browser; the page only
  hides them. Developer tools show them.
- No lockout after wrong passwords; the long generated passwords make guessing hopeless,
  so do not replace them with short ones. `podman-compose logs login` shows who tried.
- The browser has no logout; use a private window on shared devices.
