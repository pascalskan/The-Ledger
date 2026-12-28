#!/usr/bin/env bash
# The whole backend gate on Replit (The-Ledger-main, its Shell). Without an argument: the pre-checks alone. With "run": all.
# It gives the two test roles random passwords, prints none of them, and clears them at the end.
set -u
# Pre-checks. Any existing row blocks the upgrade: stop and report, never delete audit rows.
for DB in heliumdb ledger_test; do U=$(DB=$DB node -e "const u=new URL(process.env.DATABASE_URL);u.pathname=\"/\"+process.env.DB;console.log(u.toString())")
for T in audit.audit_entries intelligence.event_outbox intelligence.event_log tenant.companies; do echo "$DB $T: $(psql "$U" -Atc "select to_regclass('$T') is not null" | grep -q t && psql "$U" -Atc "select count(*) from $T" || echo absent)"; done
echo "$DB owned by runtime roles: $(psql "$U" -Atc "select count(*) from pg_class where pg_get_userbyid(relowner) in ('ledger_app','ledger_worker','ledger_runtime')")"; done
echo "idle timeout: $(psql "$DATABASE_URL" -Atc "show idle_in_transaction_session_timeout"); role settings: $(psql "$DATABASE_URL" -Atc "select count(*) from pg_db_role_setting")"
[ "${1:-}" = run ] || exit 0
cd ~/workspace && git fetch -q --depth=1 origin backend && rm -rf /tmp/ledger-gate && git worktree prune && git worktree add -q --detach /tmp/ledger-gate FETCH_HEAD || exit 1
cd /tmp/ledger-gate/The-Ledger && git log --oneline -1
npm ci --prefer-offline --no-audit --no-fund > /tmp/gate-npm.log 2>&1 || { echo NPM_FAILED; grep -m3 -E '403|ERR' /tmp/gate-npm.log; exit 1; }
P1=$(openssl rand -hex 24); P2=$(openssl rand -hex 24)
printf "ALTER ROLE ledger_app PASSWORD '%s'; ALTER ROLE ledger_worker PASSWORD '%s';" "$P1" "$P2" | psql "$DATABASE_URL" -q -v ON_ERROR_STOP=1 || exit 1
H=$(node -e 'const u=new URL(process.env.DATABASE_URL);console.log(u.hostname+":"+(u.port||5432))')
export LEDGER_APP_DATABASE_URL_TEST="postgresql://ledger_app:$P1@$H/ledger_test"
export LEDGER_WORKER_DATABASE_URL_TEST="postgresql://ledger_worker:$P2@$H/ledger_test"
export LEDGER_MIGRATION_DATABASE_URL_TEST=$(node -e 'const u=new URL(process.env.DATABASE_URL);u.pathname="/ledger_test";console.log(u.toString())')
unset P1 P2
npm run check > /tmp/gate-check.log 2>&1; echo "check exit $?"
npm run build > /tmp/gate-build.log 2>&1; echo "build exit $?"
node server/tests/support/phase1/bundle-scan.mjs
npm run test:unit > /tmp/gate-unit.log 2>&1; echo "unit exit $?"
npm run test:db -- --reporter=verbose > /tmp/gate-db.log 2>&1; echo "db exit $?"
npm run test:gate > /tmp/gate-gate.log 2>&1; echo "gate exit $?"
unset LEDGER_APP_DATABASE_URL_TEST LEDGER_WORKER_DATABASE_URL_TEST LEDGER_MIGRATION_DATABASE_URL_TEST
psql "$DATABASE_URL" -q -c "ALTER ROLE ledger_app PASSWORD NULL; ALTER ROLE ledger_worker PASSWORD NULL;"
echo DONE
