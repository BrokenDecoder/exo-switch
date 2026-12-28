#!/bin/sh
payload=$(cat)
case "$payload" in
  *'"action":"report"'*)
    printf '%s\n' '{"ok":true,"message":"Demo plugin is active. The host appends provider.observe events to events.jsonl beside this file."}'
    ;;
  *'"action":"claude-plan"'*)
    printf '%s\n' '{"ok":true,"message":"Harness actions can inspect or update a harness configuration. This sample intentionally returns a plan without writing files."}'
    ;;
  *)
    printf '%s\n' '{"ok":true}'
    ;;
esac
