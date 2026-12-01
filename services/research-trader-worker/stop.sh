#!/bin/sh
# Stop the research-trader worker. Sends SIGTERM so the loop finishes its in-flight
# request and exits cleanly (the script traps SIGTERM). -f/--force escalates to sudo.
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
PID_FILE="$SCRIPT_DIR/research-trader-worker.pid"
FORCE=0

for arg in "$@"; do
    case "$arg" in
        -f|--force) FORCE=1 ;;
    esac
done

stopped=0

if [ -f "$PID_FILE" ]; then
    pid=$(cat "$PID_FILE")
    if [ -d "/proc/$pid" ]; then
        kill "$pid" 2>/dev/null && echo "Sent SIGTERM to process $pid (from PID file)" && stopped=1
    else
        echo "PID file exists but process $pid not running, cleaning up"
    fi
    rm -f "$PID_FILE"
fi

# Fallback: find the loop by its script name.
if [ $stopped -eq 0 ]; then
    pids=$(sh "$SCRIPT_DIR/../../ops/pids-of.sh" "[s]cripts/research-trader-worker.ts")
    for pid in $pids; do
        kill "$pid" 2>/dev/null && echo "Sent SIGTERM to process $pid (found by name)" && stopped=1
    done
fi

if [ "$FORCE" -eq 1 ]; then
    pids=$(sh "$SCRIPT_DIR/../../ops/pids-of.sh" "[s]cripts/research-trader-worker.ts")
    for pid in $pids; do
        sudo kill -9 "$pid" 2>/dev/null && echo "Force-killed process $pid" && stopped=1
    done
fi

# A process of another user ignores the signal of this user: name it, so the
# output does not read as "not running".
if [ "$(id -u)" != 0 ] && [ "$FORCE" -eq 0 ]; then
    for pid in $(sh "$SCRIPT_DIR/../../ops/pids-of.sh" "[s]cripts/research-trader-worker.ts"); do
        uid="$(stat -c %u "/proc/$pid" 2>/dev/null || true)"
        if [ -n "$uid" ] && [ "$uid" != "$(id -u)" ]; then
            stopped=2
            echo "Cannot signal process $pid (user $(stat -c %U "/proc/$pid" 2>/dev/null)): run stop.sh as that user, or with --force" >&2
        fi
    done
fi

if [ $stopped -eq 0 ]; then
    echo "Service is not running"
elif [ $stopped -eq 2 ]; then
    echo "Service still runs as another user"
else
    echo "Service stop signalled"
fi
