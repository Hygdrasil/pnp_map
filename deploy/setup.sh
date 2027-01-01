#!/bin/sh
# Create the accounts. "gm" is always created; name the player accounts as arguments.
#   ./setup.sh               -> gm, player
#   ./setup.sh anna ben      -> gm, anna, ben
set -eu
cd "$(dirname "$0")"
umask 077
[ "$#" -gt 0 ] || set -- player
: > users.caddy
for user in gm "$@"; do
    password=$(head -c 512 /dev/urandom | LC_ALL=C tr -dc 'A-Za-z0-9' | head -c 20)
    # Through stdin, so the password does not show up in the process list.
    hash=$(printf '%s\n' "$password" | docker run --rm -i docker.io/library/caddy:2 caddy hash-password)
    echo "$user $hash" >> users.caddy
    echo "$user: $password"
done
echo "WS_COOKIE=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > .env
echo "Passwords are shown only now. Write them down."
