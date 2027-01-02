#!/bin/sh
# Writes the Claude plugin (plugin/) to a new folder, with the address of this Gym Bro in it. That
# folder can be saved to a Claude account. The repo is public, so the address never goes in here.
#
#   AI_PUBLIC_URL=https://ai.example.com tools/claude-plugin/pack.sh <new dir>
set -eu

url=${AI_PUBLIC_URL:?the address AIs reach Gym Bro at, as in the deployment\'s .env}
out=${1:?usage: pack.sh <new dir>}
repo=$(cd "$(dirname "$0")/../.." && pwd -P)

url=${url%/}
case $url in
  *[!A-Za-z0-9.:/-]*) echo "AI_PUBLIC_URL isn't a plain address: $url" >&2; exit 1 ;;
  https://* | http://127.0.0.1:*) ;;
  *) echo "AI_PUBLIC_URL has to start with https://" >&2; exit 1 ;;
esac
case $(cd "$(dirname "$out")" && pwd -P)/ in
  "$repo"/*) echo "Pick a folder outside the repo: this one gets the address" >&2; exit 1 ;;
esac

mkdir "$out"
cp -R "$repo/plugin/." "$out"
printf '{\n  "mcpServers": {\n    "gym-bro": {\n      "type": "http",\n      "url": "%s/mcp"\n    }\n  }\n}\n' "$url" > "$out/.mcp.json"
echo "$out"
