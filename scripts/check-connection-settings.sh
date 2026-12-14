#!/usr/bin/env bash
# 反映するジョブの最初に、接続先の登録を確かめる。
#
# 環境変数:
#   DUPLICATED       Variables と Secrets の両方に登録されている名前(空白区切り)
#   SECRET_PROVIDER  Secrets に登録した認証先
set -euo pipefail

duplicated="$(echo ${DUPLICATED:-})"
if [ -n "$duplicated" ]; then
  echo "::error::Variables と Secrets の両方に登録されています。片方にだけ登録してください: ${duplicated}"
  exit 1
fi

# 伏せ字は登録した値と一致する文字列が対象なので、認証先に含まれるプロジェクト番号は、別に伏せる。
number="$(printf '%s' "${SECRET_PROVIDER:-}" | cut -s -d/ -f2)"
if [[ "$number" =~ ^[0-9]+$ ]]; then
  echo "::add-mask::${number}"
fi
