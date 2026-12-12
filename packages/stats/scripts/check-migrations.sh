#!/usr/bin/env bash
# migration が本番でうまくいきそうかを、使い捨ての Postgres で確かめる（CI の migrations の job。D-263・prd/15 §7.3）。
#   bash packages/stats/scripts/check-migrations.sh <比べる元のコミット>
#
# 1. 流し済みの migration を書き換えていない・schema.ts と drizzle/ がそろっている
# 2. 元の版で DB を作り、元のサーバーでプレイを保存する（本番の今の形）
# 3. 今の版の migration を流す（行が減らない・流した後は残りが無い）
# 4. 新しい表の上で、元のサーバー（切り戻したとき）と今のサーバーの両方が動く
#
# 前提の環境変数: PGHOST・PGPORT・PGUSER（使い捨ての Postgres の管理者。パスワードが要れば PGPASSWORD）・REDIS_URL
# 🔒 PGHOST は手元だけを受ける。本番には向けない
set -euo pipefail

BASE="${1:?比べる元のコミットを渡してください}"
: "${PGHOST:?}" "${PGPORT:?}" "${PGUSER:?}" "${REDIS_URL:?}"
case "$PGHOST" in localhost|127.0.0.1) ;; *) echo "PGHOST は手元だけ: $PGHOST" >&2; exit 2 ;; esac
export PGHOST PGPORT PGUSER REDIS_URL

ROOT=$(git rev-parse --show-toplevel)
cd "$ROOT"
BASE=$(git rev-parse --verify "$BASE^{commit}")
STATS=packages/stats
WORK=$(mktemp -d)
SERVER_PID=''
cleanup() {
  if [ -n "$SERVER_PID" ]; then kill "$SERVER_PID" 2>/dev/null || true; fi
  git worktree remove --force "$WORK/base" 2>/dev/null || true
  rm -rf "$WORK"
}
trap cleanup EXIT
step() { printf '\n== %s\n' "$*"; }
fail() { echo "🔴 $*" >&2; exit 1; }

step '流し済みの migration を書き換えていない'
changed=$(git diff --name-only --no-renames --diff-filter=MD "$BASE" -- "$STATS/drizzle")
[ -z "$changed" ] || fail "元の版にある migration を変えています（足すだけにしてください）: $changed"
echo OK

step 'schema.ts と drizzle/ がそろっている'
cp -r "$STATS/drizzle" "$WORK/drizzle-before"
# 対話の問い（列の改名か作り直しか）で止まらないよう、標準入力を閉じる
timeout 120 pnpm --filter stats db:generate --name ci_check < /dev/null
if ! diff -r "$WORK/drizzle-before" "$STATS/drizzle" >/dev/null; then
  rm -rf "$STATS/drizzle"; cp -r "$WORK/drizzle-before" "$STATS/drizzle"
  fail 'schema.ts の変更に当たる migration がありません（pnpm --filter stats db:generate）'
fi

step '元の版と今の版をビルドする'
# 本番のイメージと同じ並び（バンドル + drizzle/）にする
stage() { # <リポジトリの根> <置き場>
  (cd "$1" && pnpm --filter stats build)
  mkdir -p "$2"
  cp "$1/$STATS"/dist/*.js "$2/"
  cp -r "$1/$STATS/drizzle" "$2/drizzle"
  echo '{"type":"module"}' > "$2/package.json"
}
git worktree add --quiet --detach "$WORK/base" "$BASE"
(cd "$WORK/base" && pnpm install --frozen-lockfile --filter stats... --reporter=silent)
# 元のサーバーには元の版の smoke.ts を使う（枝でテスト用の部品の形を変えても、誤って落ちない）。まだ無い版のときだけ写す
[ -f "$WORK/base/$STATS/scripts/smoke.ts" ] ||
  cp "$STATS/scripts/smoke.ts" "$WORK/base/$STATS/scripts/smoke.ts"
stage "$WORK/base" "$WORK/stage-base"
stage "$ROOT" "$WORK/stage-head"

step 'ロールと DB を作る（本番と同じ create-db.sh）'
printf 'ci-admin\nci-server\ny\n' |
  PSQL='psql -X -q -d postgres' sh "$STATS/scripts/create-db.sh" 2>/dev/null
export DB_HOST="$PGHOST" DB_PORT="$PGPORT" DB_NAME=infra_supra
as_admin() { DB_ADMIN_USER=infra_supra_admin DB_ADMIN_PASSWORD=ci-admin node "$@"; }
rows() { psql -X -At -d infra_supra -c 'select count(*) from results'; }
# 起動して、その版のソースの smoke を流して、止める。<名前> <置き場> <ソースの根> <シード>
serve_and_smoke() {
  local log="$WORK/server-$1.log" port=4319 i
  # ⚠ 管理ロールの値は渡さない（常駐のロールの権限だけで動くことも確かめる）
  NODE_ENV=production PORT=$port DB_USER=infra_supra_server DB_PASSWORD=ci-server \
    node "$2/server.js" > "$log" 2>&1 &
  SERVER_PID=$!
  for i in $(seq 1 40); do
    if curl -fsS -o /dev/null "http://127.0.0.1:$port/api/version" 2>/dev/null; then break; fi
    sleep 0.25
  done
  if ! (cd "$3/$STATS" && pnpm exec tsx scripts/smoke.ts "http://127.0.0.1:$port" "$4"); then
    cat "$log" >&2; fail "$1 のサーバーが動きません"
  fi
  kill "$SERVER_PID"; wait "$SERVER_PID" || true; SERVER_PID=''
}

step '元の版の DB に、元のサーバーでプレイを保存する'
as_admin "$WORK/stage-base/migrate.js"
serve_and_smoke 元の版 "$WORK/stage-base" "$WORK/base" 1
before=$(rows)

step '今の版の migration を流す'
rc=0; as_admin "$WORK/stage-head/migrate-check.js" || rc=$?
case "$rc" in
  0|10) ;;
  *) fail "流すものを調べられません（終了コード $rc）" ;;
esac
as_admin "$WORK/stage-head/migrate.js"
as_admin "$WORK/stage-head/migrate-check.js" || fail '流した後も、流していない migration が残っています'
[ "$(rows)" = "$before" ] || fail "results の行の数が変わりました: $before → $(rows)"

step '新しい表の上で、元のサーバー（切り戻したとき）が動く'
serve_and_smoke 切り戻した元の版 "$WORK/stage-base" "$WORK/base" 2

step '新しい表の上で、今のサーバーが動く'
serve_and_smoke 今の版 "$WORK/stage-head" "$ROOT" 3

step "すべて通りました（results $(rows) 行）"
