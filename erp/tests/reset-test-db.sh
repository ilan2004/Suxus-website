#!/usr/bin/env bash
# Recreate a LOCAL test database from a template database that already has the P2/P3 data (0038/0039), then migrate it (0040…).
# usage: tests/reset-test-db.sh <template_db> <new_db>      (local Postgres at 127.0.0.1:5432, user postgres)
set -euo pipefail
T="${1:?template db}"; N="${2:?new db}"; U="${PGBASE:-postgres://postgres:pw@127.0.0.1:5432}"
case "$U" in *127.0.0.1*|*localhost*) ;; *) echo "REFUSED: local databases only"; exit 2;; esac
psql "$U/postgres" -qc "drop database if exists $N" -c "create database $N template $T"
cd "$(dirname "$0")/.." && DATABASE_URL="$U/$N" npx tsx scripts/migrate.ts 2>&1 | grep -E "^\[migrate\]|^\[data-fix\]"
