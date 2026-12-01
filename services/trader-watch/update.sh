#!/bin/sh
# Update and restart the trade-watch service: pull latest, install, then restart.
# The steps and the user checks are in ops/update-service.sh.
exec sh "$(dirname "$0")/../../ops/update-service.sh" "$(dirname "$0")" "[s]cripts/trader-watch.ts" "trade-watch"
