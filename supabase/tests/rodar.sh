#!/usr/bin/env bash
# Testa migrações e regras de acesso num Postgres descartável (15 ou mais novo).
set -euo pipefail
raiz="$(cd "$(dirname "$0")/../.." && pwd)"
export QUESTOES="${QUESTOES:-$(ls "$raiz"/provas/enare-2025-2026-psicoterapia/questoes.json)}"
banco="teste_simulados_$$"
createdb "$banco"
trap 'dropdb "$banco"' EXIT
psql -qX -v ON_ERROR_STOP=1 -d "$banco" -f "$raiz/supabase/tests/supabase_local.sql"
for m in "$raiz"/supabase/migrations/*.sql; do psql -qX -v ON_ERROR_STOP=1 -d "$banco" -f "$m"; done
psql -qXAt -d "$banco" -f "$raiz/supabase/tests/acesso.sql" | grep -v '^$'
