#!/bin/sh
# Model-checks the offline log outbox (LogOutbox.tla) with TLC.
#
#   formal/log-outbox/check.sh                 every config: Baseline.cfg and findings/*.cfg
#   formal/log-outbox/check.sh Baseline.cfg    just the ones named
#
# Each config's first line says what it must do: "\* expect: holds", or "\* expect: <Invariant>"
# for a known finding that must still break that invariant. Exits 1 when any config does
# something else. TLC's full output for each config is in out/<name>.txt.
#
# Runs TLC in Docker (pinned image) when Docker is there, else with the java on PATH (11+).
set -eu
cd "$(dirname "$0")"

JAR=.tools/tla2tools-1.8.0.jar
JAR_URL=https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar
JAR_SHA256=b6cd3c359d6b9f5ee8af6699fb8e0e87606cbbff644954fbe79fd8f4b68da6f7
IMAGE=eclipse-temurin@sha256:29a28010cbba870b62ada5c495c258393aef8476c9ba886059de4901024bbd6b # 21-jre

sha256() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }

if [ ! -f "$JAR" ]; then
  mkdir -p .tools
  echo "Downloading TLC 1.8.0..."
  curl -fsSL -o "$JAR.part" "$JAR_URL"
  mv "$JAR.part" "$JAR"
fi
if [ "$(sha256 "$JAR")" != "$JAR_SHA256" ]; then
  echo "$JAR does not match its checksum. Delete it and run again." >&2
  exit 2
fi

if [ "$#" -gt 0 ]; then CONFIGS="$*"; else CONFIGS="Baseline.cfg $(ls findings/*.cfg 2>/dev/null | tr '\n' ' ')"; fi
for cfg in $CONFIGS; do
  [ -f "$cfg" ] || { echo "No config $cfg" >&2; exit 2; }
done

rm -rf out && mkdir -p out
# One JVM start per config, all in one container. A finding runs on one worker so TLC reports its shortest path.
SCRIPT='for cfg in "$@"; do
  name=$(basename "$cfg" .cfg)
  workers=1; [ "$name" = Baseline ] && workers=auto
  java -XX:+UseParallelGC -cp '"$JAR"' tlc2.TLC -config "$cfg" -workers "$workers" \
    -metadir "${TMPDIR:-/tmp}/log-outbox-states/$name" -noGenerateSpecTE LogOutbox.tla > "out/$name.txt" 2>&1 || true
done'
echo "Checking $(echo $CONFIGS | wc -w | tr -d ' ') configs..."
if command -v docker >/dev/null 2>&1; then
  docker run --rm -v "$PWD":/m -w /m "$IMAGE" sh -c "$SCRIPT" sh $CONFIGS
else
  sh -c "$SCRIPT" sh $CONFIGS
fi

status=0
printf '%-32s %-15s %-15s %s\n' CONFIG EXPECTED GOT ""
for cfg in $CONFIGS; do
  name=$(basename "$cfg" .cfg)
  want=$(sed -n 's/^\\\* expect: //p' "$cfg" | head -1)
  log="out/$name.txt"
  if grep -q "^Model checking completed. No error has been found." "$log"; then
    got=holds
  elif inv=$(sed -n 's/^Error: Invariant \([A-Za-z]*\) is violated.*/\1/p' "$log" | head -1) && [ -n "$inv" ]; then
    got=$inv
  else
    got=error
  fi
  states=$(sed -n 's/^\([0-9]*\) states generated.*/\1/p' "$log" | tail -1)
  if [ "$got" = "$want" ]; then verdict=ok; else verdict="UNEXPECTED (see $log)"; status=1; fi
  printf '%-32s %-15s %-15s %s\n' "$name" "$want" "$got" "$verdict${states:+, $states states}"
done
exit $status
