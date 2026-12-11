// 統合の JavaScript ノードのテストを実行し、次を検査する(1 つでも満たさなければ、終了コード 1)。
//   1. JavaScript ノードのある統合に、integration-tests/<統合名>.test.mjs がある
//   2. 統合のないテストファイルが残っていない(統合の改名や削除の取りこぼし)
//   3. すべてのテストが成功する
//   4. すべての JavaScript ノードが、テストから実行され、1 回以上は例外なく終わっている
// 実行されなかった範囲(通らなかった分岐)は、警告として表示する。失敗にはしない。
//
// 使い方:
//   node scripts/test-integrations.mjs                  すべての統合
//   node scripts/test-integrations.mjs --only 名前,名前   指定した統合だけ
//   node scripts/test-integrations.mjs --staged         ステージした内容に関係する統合だけ。コミットされる内容(インデックス)に対して実行する(pre-commit 用)
//
// Google Cloud には接続しない。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { integrationNames, readIntegration, SCRIPT_URL_PREFIX, scriptTasks, scriptUrl } from './lib/script-tasks.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const TEST_DIR = 'integration-tests';
const TEST_SUFFIX = '.test.mjs';

const args = process.argv.slice(2);
const usage = () => console.error('使い方: node scripts/test-integrations.mjs [--staged | --only <統合名>[,<統合名>...]]');
if (args.includes('--help') || args.includes('-h')) {
  usage();
  process.exit(0);
}
const staged = args.includes('--staged');
const onlyIndex = args.indexOf('--only');
let only = null;
if (onlyIndex !== -1) {
  if (!args[onlyIndex + 1]) {
    usage();
    process.exit(2);
  }
  only = args[onlyIndex + 1].split(',').filter(Boolean);
}
if (staged && only) {
  usage();
  process.exit(2);
}

if (staged) process.exit(runStaged());
process.exit(runGate(ROOT, only));

// --- ステージした内容に対して実行する ---------------------------------------------------------

function runStaged() {
  const git = spawnSync('git', ['diff', '--cached', '--name-only', '--no-renames', '-z'], { cwd: ROOT, encoding: 'utf8' });
  if (git.status !== 0) {
    console.error(`git diff --cached に失敗しました: ${git.stderr}`);
    return 1;
  }
  const paths = git.stdout.split('\0').filter(Boolean);

  // テストの仕組みそのもの(ローダーとゲート)が変わったときは、すべての統合を確かめる。
  const names = new Set();
  let all = false;
  for (const path of paths) {
    if (path.startsWith('scripts/lib/') || path === 'scripts/test-integrations.mjs') {
      all = true;
      continue;
    }
    let m = path.match(/^integrations\/([^/]+)\.json$/);
    if (!m) m = path.match(/^integration-tests\/fixtures\/([^/]+)\//);
    if (!m) m = path.match(/^integration-tests\/([^/]+)\.test\.mjs$/);
    if (m) names.add(m[1]);
  }
  if (!all && names.size === 0) return 0;

  // コミットされる内容(インデックス)を一時フォルダに書き出し、そこで実行する。
  const temp = mkdtempSync(join(tmpdir(), 'appint-staged-'));
  try {
    const prefix = `${temp.replaceAll('\\', '/')}/`;
    const checkout = spawnSync('git', ['checkout-index', '--all', '--force', `--prefix=${prefix}`], { cwd: ROOT, encoding: 'utf8' });
    if (checkout.status !== 0) {
      console.error(`ステージした内容を取り出せませんでした: ${checkout.stderr}`);
      return 1;
    }
    const script = join(temp, 'scripts', 'test-integrations.mjs');
    if (!existsSync(script)) {
      console.error('ステージした内容に scripts/test-integrations.mjs がありません');
      return 1;
    }
    console.log(all ? '統合のテスト(ステージした内容、すべての統合)' : `統合のテスト(ステージした内容): ${[...names].join(', ')}`);
    const childArgs = all ? [script] : [script, '--only', [...names].join(',')];
    return spawnSync(process.execPath, childArgs, { cwd: temp, stdio: 'inherit' }).status ?? 1;
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

// --- ゲート本体 ---------------------------------------------------------------------------------

function runGate(root, onlyNames) {
  const errors = [];
  const warnings = [];
  const results = [];

  const allIntegrations = integrationNames(root);
  const testDir = join(root, TEST_DIR);
  const testNames = existsSync(testDir)
    ? readdirSync(testDir).filter((f) => f.endsWith(TEST_SUFFIX)).map((f) => f.slice(0, -TEST_SUFFIX.length)).sort()
    : [];

  const selected = (name) => onlyNames === null || onlyNames.includes(name);
  const targets = allIntegrations.filter(selected);

  // 2. 統合のないテストファイル
  for (const name of testNames.filter(selected)) {
    if (!allIntegrations.includes(name)) {
      errors.push(`${TEST_DIR}/${name}${TEST_SUFFIX} に対応する integrations/${name}.json がありません。統合を改名または削除したときは、テストも合わせて改名または削除してください`);
    }
  }

  // 1. テストファイルの有無。実行対象のテストファイルと、検査するノードを決める。
  const runFiles = [];
  const expected = []; // { name, task }
  for (const name of targets) {
    let doc;
    try {
      doc = readIntegration(root, name);
    } catch (e) {
      errors.push(`integrations/${name}.json を JSON として読み込めません: ${e.message}`);
      continue;
    }
    const tasks = scriptTasks(doc);
    const hasTest = testNames.includes(name);
    if (tasks.length === 0) {
      results.push(`OK  ${name}: JavaScript ノードがないため、テストは不要です`);
      if (hasTest) runFiles.push(name);
      continue;
    }
    if (!hasTest) {
      errors.push(`${name}: JavaScript ノード ${tasks.length} 件のテストがありません。node scripts/new-integration-test.mjs ${name} で ${TEST_DIR}/${name}${TEST_SUFFIX} の雛形を作り、テストを書いてください`);
      continue;
    }
    runFiles.push(name);
    for (const task of tasks) expected.push({ name, task });
  }

  // 3. テストの実行
  const work = mkdtempSync(join(tmpdir(), 'appint-test-'));
  try {
    const logFile = join(work, 'executions.jsonl');
    const coverageDir = join(work, 'coverage');
    let testsFailed = false;
    if (runFiles.length > 0) {
      const run = spawnSync(
        process.execPath,
        ['--test', '--test-reporter=spec', ...runFiles.map((name) => `${TEST_DIR}/${name}${TEST_SUFFIX}`)],
        {
          cwd: root,
          stdio: 'inherit',
          env: { ...process.env, INTEGRATION_TEST_LOG: logFile, NODE_V8_COVERAGE: coverageDir },
        },
      );
      if (run.status !== 0) {
        testsFailed = true;
        errors.push('テストが失敗しました(上の出力を確認してください)');
      }
    }

    // 4. すべての JavaScript ノードの実行
    if (expected.length > 0) {
      if (testsFailed) {
        results.push('--  テストが失敗したため、ノードの実行の検査は省略しました');
      } else {
        const records = existsSync(logFile)
          ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line))
          : [];
        const failedNames = new Set();
        for (const { name, task } of expected) {
          const mine = records.filter((r) => r.integration === name && r.taskId === task.taskId);
          const label = `${name} のタスク ${task.taskId}「${task.displayName}」`;
          if (mine.length === 0) {
            errors.push(`${label}は、どのテストからも実行されていません。loadScriptTask('${name}', '${task.taskId}') を使うテストを書いてください`);
            failedNames.add(name);
          } else if (!mine.some((r) => r.outcome === 'ok')) {
            errors.push(`${label}は、例外で終わった実行しかありません。正常に終わる入力のテストも書いてください`);
            failedNames.add(name);
          }
        }
        for (const name of new Set(expected.map((e) => e.name))) {
          if (!failedNames.has(name)) {
            const count = expected.filter((e) => e.name === name).length;
            results.push(`OK  ${name}: JavaScript ノード ${count} 件すべてを、テストが実行しました`);
          }
        }
        warnings.push(...uncoveredRanges(coverageDir, expected));
      }
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }

  // 結果
  console.log('');
  for (const line of results.sort()) console.log(line);
  for (const message of warnings) printWarning(message);
  if (errors.length > 0) {
    console.error('');
    for (const message of errors) console.error(`NG  ${message}`);
    return 1;
  }
  return 0;
}

// --- 実行されなかった範囲(警告) ---------------------------------------------------------------

// V8 の実行記録(NODE_V8_COVERAGE)から、回数が 0 の範囲を探す。
// 1 つの統合は 1 つのテストファイル(= 1 つのプロセス)だけが実行する前提で、記録は統合ごとに 1 つ。
function uncoveredRanges(coverageDir, expected) {
  if (!existsSync(coverageDir)) return [];
  const bySource = new Map(expected.map(({ name, task }) => [scriptUrl(name, task.taskId), { name, task }]));
  const messages = [];
  for (const file of readdirSync(coverageDir).filter((f) => f.endsWith('.json')).sort()) {
    let report;
    try {
      report = JSON.parse(readFileSync(join(coverageDir, file), 'utf8'));
    } catch {
      continue;
    }
    for (const script of report.result ?? []) {
      if (!script.url.startsWith(SCRIPT_URL_PREFIX)) continue;
      const found = bySource.get(script.url);
      if (!found) continue;
      const code = found.task.code;
      for (const fn of script.functions ?? []) {
        fn.ranges.forEach((range, index) => {
          if (range.count !== 0) return;
          const text = code.slice(range.startOffset, range.endOffset);
          if (/^[\s}\])]*$/.test(text)) return; // return や throw の後の、閉じ括弧だけの範囲
          const line = (offset) => code.slice(0, offset).split('\n').length;
          const startLine = line(range.startOffset);
          const endLine = line(Math.max(range.startOffset, range.endOffset - 1));
          const where = endLine > startLine ? `${startLine}〜${endLine} 行目` : `${startLine} 行目`;
          // 範囲の中で、括弧だけではない最初の行を、どこかの目印として示す。
          const excerpt = (text.split('\n').find((l) => !/^[\s{}()[\]]*$/.test(l)) ?? '').trim().slice(0, 60);
          const what = index === 0 && fn.functionName ? `関数 ${fn.functionName} が一度も呼ばれていません` : '実行されなかった範囲があります';
          messages.push(`${found.name} のタスク ${found.task.taskId}「${found.task.displayName}」の ${where}: ${what}: ${excerpt}`);
        });
      }
    }
  }
  return messages;
}

function printWarning(message) {
  if (process.env.GITHUB_ACTIONS === 'true') {
    // GitHub Actions のアノテーション。改行と % は、規則に従ってエスケープする。
    const escaped = message.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
    console.log(`::warning title=テストで実行されなかった範囲::${escaped}`);
  } else {
    console.log(`警告  ${message}`);
  }
}
