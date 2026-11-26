#!/usr/bin/env bash
set -euo pipefail

project_root="$(cd "$(dirname "$0")/.." && pwd)"

(
  cd "$project_root/backend"
  uv sync --group dev
  uv run pytest -v
  uvx ruff check app tests
  backend_site_packages="$(.venv/bin/python -c 'import sysconfig; print(sysconfig.get_path("purelib"))')"
  audit_tool=(uvx pip-audit)
  if ! "${audit_tool[@]}" --version; then
    audit_tool=(uvx --offline pip-audit)
  fi
  "${audit_tool[@]}" --path "$backend_site_packages"
)

(
  cd "$project_root/frontend"
  [[ -d node_modules ]] || npm ci
  npm test -- --run
  npm run build
  npm audit
  npm run test:e2e
)

echo "All LearnFlow checks passed."
