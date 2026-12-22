#!/bin/sh
# Lance les migrations + seed + tests RLS dans un PostgreSQL jetable (Docker requis).
# Usage : sh supabase/tests/run.sh   (depuis la racine du projet ; sous Git Bash : MSYS_NO_PATHCONV=1)
# Code de sortie non nul à la première erreur SQL : utilisable en intégration continue.
set -eu
NAME=khoule-pg-test
docker rm -f "$NAME" >/dev/null 2>&1 || true
trap 'docker rm -f "$NAME" >/dev/null 2>&1 || true' EXIT
# Image PostgreSQL 15 avec l’extension pgvector (comme sur Supabase)
docker run -d --name "$NAME" -e POSTGRES_PASSWORD=test pgvector/pgvector:pg15 >/dev/null
until docker exec "$NAME" pg_isready -U postgres >/dev/null 2>&1; do sleep 1; done
sleep 2

TMP=$(mktemp)
# Exécute un fichier SQL lu sur l'entrée standard ; affiche les lignes utiles, s'arrête en cas d'erreur.
run() {
  label=$1
  if ! out=$(docker exec -i "$NAME" psql -U postgres -v ON_ERROR_STOP=1 -q -t -f - 2>&1); then
    echo "$out" | tail -25
    echo "ÉCHEC dans $label"
    exit 1
  fi
  echo "$out" | grep -E 'OK |===' || true
}

run "stub Supabase" < supabase/tests/00_supabase_stub.sql
for f in supabase/migrations/*.sql; do
  echo "-> $f"
  # pg_cron n'existe pas dans l'image postgres : le stub fournit cron.schedule
  sed '/create extension if not exists pg_cron/d' "$f" > "$TMP"
  run "$f" < "$TMP"
done
rm -f "$TMP"
run "seed" < supabase/seed.sql
for t in supabase/tests/rls_test*.sql; do
  echo "== $t"
  run "$t" < "$t"
done
echo "=== Base de données : tous les tests sont passés ==="
