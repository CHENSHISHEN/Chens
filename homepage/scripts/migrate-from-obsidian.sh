#!/usr/bin/env bash
set -euo pipefail
# The legacy service was retired on 2026-11-06. Keep the previously shared command
# as an alias for rebuilding the current homepage service without deleting its data.
exec bash "$(dirname -- "${BASH_SOURCE[0]}")/rebuild-homepage.sh"
