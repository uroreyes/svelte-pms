#!/usr/bin/env bash
# Seeds a FRESH database with the demo hotel "Harbor House" (rooms, rates, taxes, catalog, channel mappings,
# staff logins) and, unless --no-demo, 10 demo bookings plus sample hotel page texts and photos.
# Does nothing if the property already exists.
# --content: adds only the sample texts and photos to the existing Harbor House; never overwrites content.
# Run migrate.sh first.
#   bash scripts/ops/seed.sh [--no-demo | --content]
# Needs: DATABASE_URL, PII_ENCRYPTION_KEY. Optional: SEED_ADMIN_PASSWORD, SEED_STAFF_PASSWORD
# (otherwise a random password is generated and printed ONCE — store it in your password manager).
source "$(dirname "${BASH_SOURCE[0]}")/_common.sh"

if (($# > 1)) || [[ "${1:-}" != "" && "$1" != "--no-demo" && "$1" != "--content" ]]; then
	info "Usage: bash scripts/ops/seed.sh [--no-demo | --content]"
	exit 1
fi
load_env
require_node
require_env DATABASE_URL PII_ENCRYPTION_KEY

run_tool seed "$@"
