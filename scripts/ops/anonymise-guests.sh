#!/usr/bin/env bash
# Guest data retention on a server without Docker: anonymises guests and deletes dormant online accounts
# older than --months. Wraps dist-tools/anonymise-guests.mjs. Dry run unless --apply, which cannot be undone.
#   bash scripts/ops/anonymise-guests.sh --months <1-600> [--property <slug>]            # dry run
#   bash scripts/ops/anonymise-guests.sh --months <1-600> [--property <slug>] --apply    # e.g. weekly from cron
# Needs: DATABASE_URL. Exit codes: 0 ok · 1 fatal or bad arguments.
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

if [[ $# -eq 0 || "${1:-}" == "-h" || "${1:-}" == "--help" ]]; then
	info "Usage: bash scripts/ops/anonymise-guests.sh --months <1-600> [--property <slug>] [--apply]"
	exit 1
fi
load_env
require_node
require_env DATABASE_URL

run_tool anonymise-guests "$@"
