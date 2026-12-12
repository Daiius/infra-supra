#!/bin/sh
# サーバーを入れ替えずに、指定したコミットのイメージで migration だけを流す（prd/15 §7.2・§5.7）。
# main にマージする前に、表を先に足しておくために使う。compose.yml と同じディレクトリで流す。
#
#   sh migrate-only.sh <コミットの SHA> --check   # 変えずに、イメージの有無だけを見る
#   sh migrate-only.sh <コミットの SHA>           # 確認のうえで migration を流す（流し済みなら何もしない）
#
# 前提: PR の枝で Actions の「Stats image」を手で走らせ、その SHA のイメージができている（latest は動かない）。
# 切り戻し: migration は足す方向だけなので、今のサーバーはそのまま動く。表を消す必要はない。
set -eu

SHA="${1:-}"
MODE="${2:-}"
printf '%s' "$SHA" | grep -Eq '^[0-9a-f]{40}$' || { echo '使い方: sh migrate-only.sh <コミットの SHA（40 桁）> [--check]' >&2; exit 1; }
case "$MODE" in
  ''|--check) ;;
  *) echo "知らない指定です: $MODE" >&2; exit 1 ;;
esac
for f in compose.yml migrate.env; do
  [ -f "$f" ] || { echo "$f がありません（compose.yml と同じディレクトリで流してください）" >&2; exit 1; }
done

IMAGE="ghcr.io/daiius/infra-supra-stats:$SHA"
docker manifest inspect "$IMAGE" >/dev/null 2>&1 \
  || { echo "イメージが見つかりません: $IMAGE（Actions の Stats image を走らせたか・login が要るか）" >&2; exit 1; }
echo "イメージは GHCR にあります: $IMAGE"
[ "$MODE" = "--check" ] && exit 0

printf 'このイメージの migration を本番の DB に流します（サーバーは入れ替えません）。よいですか？ [y/N] '
read -r ok
[ "$ok" = y ] || { echo 'やめました'; exit 1; }

export STATS_TAG="$SHA"
docker compose -f compose.yml --profile migrate pull migrate
docker compose -f compose.yml --profile migrate run --rm migrate
