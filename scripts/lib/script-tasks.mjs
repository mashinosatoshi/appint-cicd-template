// 統合の JSON から、JavaScript ノードを読み取る共通の関数。
// テストのローダー(load-script-task.mjs)、ゲート(test-integrations.mjs)、
// 雛形の生成(new-integration-test.mjs)が使う。
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';

// ファイル名がそのまま統合名になる。validate-integrations.mjs と同じ規則。
export const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

// V8 の実行記録と、テストの実行記録の中で、統合のコードを見分けるための名前。
export const SCRIPT_URL_PREFIX = 'integration://';
export const scriptUrl = (integrationName, taskId) => `${SCRIPT_URL_PREFIX}${integrationName}#${taskId}`;

// <root>/integrations/*.json の統合名(拡張子を除いたファイル名)を、名前順で返す。
export function integrationNames(root) {
  return readdirSync(join(root, 'integrations'))
    .filter((file) => file.endsWith('.json'))
    .map((file) => basename(file, '.json'))
    .sort();
}

export function readIntegration(root, name) {
  return JSON.parse(readFileSync(join(root, 'integrations', `${name}.json`), 'utf8'));
}

// JavaScript ノードの一覧。code は読み取れなければ null(その検査は validate-integrations.mjs が行う)。
export function scriptTasks(doc) {
  return (doc.taskConfigs ?? [])
    .filter((task) => task.task === 'JavaScriptTask')
    .map((task) => ({
      taskId: String(task.taskId),
      displayName: task.displayName ?? '',
      code: typeof task.parameters?.script?.value?.stringValue === 'string' ? task.parameters.script.value.stringValue : null,
    }));
}
