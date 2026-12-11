// integrations/*.json をデプロイ前に静的検証する(Google Cloud には接続しない)。
//   - ファイル名(= 統合名)の形式
//   - JSON として読めること、triggerConfigs / taskConfigs があること
//   - taskId の重複と、startTasks / nextTasks の参照先の有無
//   - JavaScriptTask のコードの構文(実行はしない)
// 使い方: node scripts/validate-integrations.mjs [integrations のディレクトリ]
import { readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Script } from 'node:vm';

const dir = process.argv[2] ?? 'integrations';
// ファイル名がそのまま統合名になり、API の URL とコマンド引数に使われる。
const NAME_PATTERN = /^[A-Za-z0-9_-]+$/;

const files = readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
if (files.length === 0) {
  console.error(`${dir}/ に *.json がありません`);
  process.exit(1);
}

const errors = [];

for (const file of files) {
  const path = join(dir, file);
  const fail = (message) => errors.push(`${path}: ${message}`);
  const name = basename(file, '.json');

  if (!NAME_PATTERN.test(name)) {
    fail('ファイル名(統合名)は英数字、アンダースコア、ハイフンだけにしてください');
  }

  let doc;
  try {
    const text = readFileSync(path, 'utf8');
    // BOM 付きの JSON は読み込めない。Windows のエディタで付きやすい。
    if (text.charCodeAt(0) === 0xfeff) throw new Error('BOM 付きです。BOM なしの UTF-8 で保存してください');
    doc = JSON.parse(text);
  } catch (e) {
    fail(`JSON として読み込めません: ${e.message}`);
    continue;
  }

  const triggers = doc.triggerConfigs;
  const tasks = doc.taskConfigs;
  if (!Array.isArray(triggers) || triggers.length === 0) fail('triggerConfigs がありません');
  if (!Array.isArray(tasks) || tasks.length === 0) fail('taskConfigs がありません');
  if (!Array.isArray(triggers) || !Array.isArray(tasks)) continue;

  const taskIds = new Set();
  for (const task of tasks) {
    if (taskIds.has(task.taskId)) fail(`taskId が重複しています: ${task.taskId}`);
    taskIds.add(task.taskId);
  }

  const checkRef = (from, taskId) => {
    if (!taskIds.has(taskId)) fail(`${from} が存在しない taskId を指しています: ${taskId}`);
  };
  for (const trigger of triggers) {
    for (const start of trigger.startTasks ?? []) {
      checkRef(`トリガー ${trigger.triggerId} の startTasks`, start.taskId);
    }
  }
  for (const task of tasks) {
    for (const next of task.nextTasks ?? []) {
      checkRef(`タスク ${task.taskId} の nextTasks`, next.taskId);
    }
  }

  for (const task of tasks) {
    if (task.task !== 'JavaScriptTask') continue;
    const code = task.parameters?.script?.value?.stringValue;
    if (typeof code !== 'string') {
      fail(`タスク ${task.taskId}: JavaScript のコードを読み取れません`);
      continue;
    }
    if (!/function\s+executeScript\s*\(/.test(code)) {
      fail(`タスク ${task.taskId}: executeScript 関数が定義されていません`);
    }
    try {
      new Script(code, { filename: `${file}#task${task.taskId}` }); // 構文解析のみ。実行はしない
    } catch (e) {
      fail(`タスク ${task.taskId} の JavaScript に構文エラーがあります: ${e.message}`);
    }
  }

  if (!errors.some((m) => m.startsWith(`${path}:`))) {
    console.log(`OK  ${path} (トリガー ${triggers.length}、タスク ${tasks.length})`);
  }
}

if (errors.length > 0) {
  console.error('');
  for (const message of errors) console.error(`NG  ${message}`);
  process.exit(1);
}
