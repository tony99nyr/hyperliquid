#!/bin/sh
# Update and restart the scout-watch daemon: pull latest, install, then restart.
# The steps and the user checks are in ops/update-service.sh.
exec sh "$(dirname "$0")/../../ops/update-service.sh" "$(dirname "$0")" "[s]cripts/scout-watch.ts" "scout-watch"
