// 統合の JavaScript ノードのテストの雛形を、integration-tests/<統合名>.test.mjs に作る。
// 雛形は test.todo だけなので、そのままでは scripts/test-integrations.mjs を通らない(テストを書く必要がある)。
// 既存のファイルは上書きしない。
// 使い方: node scripts/new-integration-test.mjs <統合名>
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAME_PATTERN, readIntegration, scriptTasks } from './lib/script-tasks.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const name = process.argv[2];

if (!name || process.argv.length !== 3 || !NAME_PATTERN.test(name)) {
  console.error('使い方: node scripts/new-integration-test.mjs <統合名>  (integrations/<統合名>.json の統合名)');
  process.exit(2);
}

let doc;
try {
  doc = readIntegration(ROOT, name);
} catch (e) {
  console.error(`integrations/${name}.json を読めません: ${e.message}`);
  process.exit(1);
}

const tasks = scriptTasks(doc);
if (tasks.length === 0) {
  console.log(`${name} には JavaScript ノードがないため、テストは不要です。`);
  process.exit(0);
}

const target = join(ROOT, 'integration-tests', `${name}.test.mjs`);
if (existsSync(target)) {
  console.error(`integration-tests/${name}.test.mjs はすでにあります。上書きしません。`);
  process.exit(1);
}

const oneLine = (text) => String(text).replace(/\s+/g, ' ').trim();
// コードの中の event.getParameter("変数") と event.setParameter("変数", ...) から、変数名を拾う(目安)。
const variables = (code, method) =>
  [...new Set([...code.matchAll(new RegExp(`\\b${method}\\(\\s*(["'])(.+?)\\1`, 'g'))].map((m) => m[2]))];

const blocks = tasks.map((task) => {
  const id = `task${task.taskId.replace(/[^A-Za-z0-9_]/g, '_')}`;
  const label = oneLine(`タスク ${task.taskId}「${task.displayName}」`);
  const reads = task.code ? variables(task.code, 'getParameter') : [];
  const writes = task.code ? variables(task.code, 'setParameter') : [];
  return [
    `// ${label}`,
    `// 読み取る変数: ${reads.length > 0 ? oneLine(reads.join(', ')) : 'なし'}  (コードから拾った目安)`,
    `// 書き込む変数: ${writes.length > 0 ? oneLine(writes.join(', ')) : 'なし'}  (コードから拾った目安)`,
    `const ${id} = loadScriptTask(${JSON.stringify(name)}, ${JSON.stringify(task.taskId)});`,
    '',
    `test.todo(${JSON.stringify(`${label}: 正常な入力`)});`,
    `test.todo(${JSON.stringify(`${label}: 不正な入力`)});`,
  ].join('\n');
});

const content = `import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScriptTask } from '../scripts/lib/load-script-task.mjs';

// ${name} の JavaScript ノードのテスト。書き方は README の「統合のテスト」を参照。
// run(入力) は、ノードが event.setParameter で書いた変数を { 変数名: 値 } で返す。ノードが投げた例外は、そのまま投げ直す。
// test.todo を、実際のテストに置き換える。すべてのノードが 1 回以上実行されるまで、ゲートは通らない。

${blocks.join('\n\n')}
`;

mkdirSync(dirname(target), { recursive: true });
writeFileSync(target, content);
console.log(`作成しました: integration-tests/${name}.test.mjs (JavaScript ノード ${tasks.length} 件)`);
