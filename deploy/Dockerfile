FROM docker.io/library/rust:1-bookworm AS build
RUN apt-get update && apt-get install -y --no-install-recommends nodejs npm
WORKDIR /app
COPY . .
RUN npm ci && cargo build --release

FROM docker.io/library/debian:bookworm-slim
COPY --from=build /app/target/release/pnp_map /usr/local/bin/pnp_map
COPY --from=build /app/Rocket.toml /app/Rocket.toml
COPY --from=build /app/deploy/start.sh /usr/local/bin/start.sh
# The binary expects its build-time static directory to exist. Real data is in /data.
RUN mkdir -p /app/static /data && chown 10001:10001 /data
WORKDIR /data
# pnp_map shuts down cleanly on SIGINT.
STOPSIGNAL SIGINT
CMD ["/bin/sh", "/usr/local/bin/start.sh"]
