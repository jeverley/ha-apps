#!/usr/bin/env bash
# Start a virtual X display, then run the server headful under it. Xvfb directly
# (not xvfb-run, which does not work in this base image).
set -e

: "${DISPLAY:=:99}"
export DISPLAY

Xvfb "${DISPLAY}" -screen 0 1280x1024x24 -nolisten tcp >/tmp/xvfb.log 2>&1 &
XVFB_PID=$!

# Wait briefly for the display socket to appear.
for i in $(seq 1 25); do
  if [ -e "/tmp/.X11-unix/X${DISPLAY#:}" ]; then break; fi
  sleep 0.2
done

exec node server.js
