#!/bin/sh
set -e
# pnp_map only unpacks missing directories, so drop the web files to get the new version.
rm -rf static/page static/js static/select_map static/manage
mkdir -p static/images/token/uploads
cp /app/Rocket.toml Rocket.toml
exec pnp_map
