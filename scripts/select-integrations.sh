#!/usr/bin/env bash
# デプロイする統合の JSON を、1 行に 1 つ、標準出力に出す。選んだ理由は標準エラーに出す。
# 対象がないときは、何も出力せずに正常終了する。
#
# 環境変数:
#   HEAD_SHA    デプロイするコミット(必須)。このコミットがチェックアウトされていること
#   BASE_SHA    直近に成功した実行のコミット。空なら、すべての統合が対象
#   DEPLOY_ALL  "true" なら、すべての統合が対象
set -euo pipefail

: "${HEAD_SHA:?HEAD_SHA を設定してください}"
BASE_SHA="${BASE_SHA:-}"
DEPLOY_ALL="${DEPLOY_ALL:-false}"
# integrations/ 直下の JSON だけを対象にする。
pathspec=':(glob)integrations/*.json'

log() { echo "$*" >&2; }
select_all() { git ls-files -- "$pathspec"; }

if [ "$DEPLOY_ALL" = "true" ]; then
  log "指定により、すべての統合を対象にします。"
  select_all
  exit 0
fi

if [ -z "$BASE_SHA" ]; then
  log "成功した実行がないため、すべての統合を対象にします。"
  select_all
  exit 0
fi

if ! git cat-file -e "${BASE_SHA}^{commit}" 2>/dev/null; then
  log "::warning::前回成功したコミット ${BASE_SHA::7} が履歴にないため、すべての統合を対象にします。"
  select_all
  exit 0
fi

if ! git merge-base --is-ancestor "$BASE_SHA" "$HEAD_SHA"; then
  # 古い run を再実行した場合は、新しい内容を古い内容で上書きしないように中止する。
  if git merge-base --is-ancestor "$HEAD_SHA" "$BASE_SHA"; then
    log "::error::このコミット ${HEAD_SHA::7} より新しいコミット ${BASE_SHA::7} がデプロイ済みです。古い内容での上書きを防ぐため中止します。内容を戻す場合は、git revert して push してください。"
    exit 1
  fi
  log "::warning::前回成功したコミット ${BASE_SHA::7} から履歴が分岐しているため、すべての統合を対象にします。"
  select_all
  exit 0
fi

log "前回成功したコミット ${BASE_SHA::7} から ${HEAD_SHA::7} までに変更された統合を対象にします。"
# 差分(git diff)に加えて、途中のコミット(git log)も見る。
# 「変更して、後で元に戻した」ファイルも、失敗した実行で途中の内容が公開されている可能性があるため。
{
  git diff --no-renames --diff-filter=d --name-only "$BASE_SHA" "$HEAD_SHA" -- "$pathspec"
  git log --no-renames --diff-filter=d --name-only --pretty=format: "${BASE_SHA}..${HEAD_SHA}" -- "$pathspec"
  echo
} | sort -u | while IFS= read -r file; do
  # 空行と、途中で追加されて今は存在しないファイルは除く。
  if [ -n "$file" ] && git cat-file -e "${HEAD_SHA}:${file}" 2>/dev/null; then
    printf '%s\n' "$file"
  fi
done
