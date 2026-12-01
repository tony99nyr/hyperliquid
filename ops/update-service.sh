#!/bin/sh
# Update and restart one NAS service: pull latest, install, then restart.
#
# Usage: sh ops/update-service.sh SERVICE_DIR PATTERN LABEL
#   SERVICE_DIR  the folder under services/ (it holds build.sh, stop.sh, start.sh)
#   PATTERN      the ops/pids-of.sh pattern of the daemon, e.g. "[s]cripts/scout-watch.ts"
#   LABEL        the name to print
#
# Runs as the owner of the checkout (admin on the NAS), the user the daemon runs as.
# Started as root (sudo), it re-runs itself as the owner, so root never writes into
# the checkout. Started as another user while the daemon runs, it refuses: stop.sh
# could not signal the daemon, and start.sh would start a second copy (that happened
# to research-trader-worker on 2026-11-23).
#
# The daemon keeps running during the pull and the install, so a failed pull or
# install leaves it up. The script finds the daemon in /proc by its command line, not
# with `kill -0`: `kill -0` fails on a process of another user, and the process then
# reads as stopped (the iamrossi relayer, 2026-11-30).
set -e
# The NAS keeps Node, pnpm and git outside the PATH of cron and of `su -l`.
export PATH="/volume1/home/admin/.local/node/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
[ $# -eq 3 ] || { echo "usage: update-service.sh SERVICE_DIR PATTERN LABEL" >&2; exit 2; }
SERVICE_DIR="$(cd "$1" && pwd)"
PATTERN="$2"
LABEL="$3"
REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$SERVICE_DIR"

owner="$(stat -c %U "$REPO_ROOT/.git")"
if [ "$(id -u)" = 0 ] && [ "$owner" != root ]; then
    exec su -l -s /bin/sh "$owner" -c "sh '$REPO_ROOT/ops/update-service.sh' '$SERVICE_DIR' '$PATTERN' '$LABEL'"
fi

# PIDs of the running daemon, read from /proc (see ops/pids-of.sh).
daemon_pids() { sh "$REPO_ROOT/ops/pids-of.sh" "$PATTERN"; }

for pid in $(daemon_pids); do
    # An empty uid means that the daemon stopped after the lookup: go on.
    uid="$(stat -c %u "/proc/$pid" 2>/dev/null || true)"
    if [ -n "$uid" ] && [ "$uid" != "$(id -u)" ]; then
        echo "$LABEL runs as $(stat -c %U "/proc/$pid" 2>/dev/null) (PID $pid), not as $(id -un)." >&2
        echo "Stop it first: sudo sh $SERVICE_DIR/stop.sh --force. Then run update.sh again as $(id -un)." >&2
        exit 1
    fi
done

echo "Pulling latest code…"
( cd "$REPO_ROOT" && git pull origin main )

echo "Installing deps…"
./build.sh

echo "Restarting $LABEL…"
./stop.sh 2>/dev/null || true
i=0
while [ -n "$(daemon_pids)" ]; do
    i=$((i + 1))
    if [ "$i" -gt 60 ]; then
        echo "$LABEL did not stop within 60 s; not restarting. The watchdog starts it after it stops. Check: sh status.sh" >&2
        exit 1
    fi
    sleep 1
done
./start.sh
sleep 15
[ -n "$(daemon_pids)" ] || { echo "$LABEL did not stay up: see the service log in $SERVICE_DIR/logs" >&2; exit 1; }

echo "Done!"
