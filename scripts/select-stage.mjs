// どの環境に反映するか(stage)と、統合名に付ける接尾辞(suffix)を決める。
//
//   開発環境(dev)  : staging と main 以外のブランチ。接尾辞は -<ブランチ名>
//   ステージング   : staging ブランチ。接尾辞は -staging
//   (反映しない)   : main への push、main ブランチからのプルリクエスト
//
//   手動実行は、main と staging ブランチならステージング、ほかのブランチなら開発環境になる。
//
// 環境変数: EVENT(github.event_name)、HEAD_REF(プルリクエストの元のブランチ)、REF_NAME(実行したブランチ)
// 結果は GITHUB_OUTPUT に書く(なければ標準出力)。ブランチ名は外部から来る値なので、出力には英数字、_、- だけを使う。
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// 統合名は 64 文字まで。トリガー名にも統合名が入るので、接尾辞は短く抑える。
export const MAX_SUFFIX = 24;

const none = { stage: '', suffix: '' };

function devSuffix(branch) {
  const clean = branch.replace(/[^A-Za-z0-9_-]/gu, '-');
  // / は、feature/xxx のように普通に使うので、そのまま - にする。ほかの文字を置き換えたときと、長いときは、別の名前と重ならないようにハッシュを付ける。
  const lossy = /[^A-Za-z0-9_/-]/u.test(branch);
  let suffix = `-${clean}`;
  if (lossy || suffix.length > MAX_SUFFIX) {
    const hash = createHash('sha1').update(branch).digest('hex').slice(0, 6);
    suffix = `-${clean.slice(0, MAX_SUFFIX - 8)}-${hash}`;
  }
  // ステージングの統合を上書きしないようにする。
  if (suffix.toLowerCase() === '-staging') suffix += '-dev';
  return suffix;
}

export function selectStage({ event, headRef = '', refName = '' }) {
  if (event === 'pull_request') {
    if (!headRef || headRef === 'main') return none;
    if (headRef === 'staging') return { stage: 'staging', suffix: '-staging' };
    return { stage: 'dev', suffix: devSuffix(headRef) };
  }
  if (event === 'workflow_dispatch') {
    if (!refName) return none;
    if (refName === 'main' || refName === 'staging') return { stage: 'staging', suffix: '-staging' };
    return { stage: 'dev', suffix: devSuffix(refName) };
  }
  return none;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { stage, suffix } = selectStage({
    event: process.env.EVENT ?? '',
    headRef: process.env.HEAD_REF ?? '',
    refName: process.env.REF_NAME ?? '',
  });
  const lines = `stage=${stage}\nsuffix=${suffix}\n`;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, lines);
  else process.stdout.write(lines);
  console.error(stage ? `反映先: ${stage}、接尾辞: ${suffix}` : '反映先: なし');
}
