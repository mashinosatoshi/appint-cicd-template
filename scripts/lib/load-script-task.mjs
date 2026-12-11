// 統合の JSON から、JavaScript ノードのコードを取り出して、テストから実行する。
//
//   const run = loadScriptTask('統合名', 'タスク ID');
//   run({ A: 12, B: 18 })   // => { gcd: 6 }  (ノードが event.setParameter で書いた変数)
//
// コードは、実行のたびに integrations/<統合名>.json から読む。コードを複製しないので、JSON を直すと、
// テストはすぐ新しいコードを検査する。
//
// 実際の実行環境(Application Integration の V8)との違いは、次のとおり。テストで確認できるのは、
// ノードのコードの論理だけで、型の変換や、例外が呼び出し元にどう返るかは、確認できない。
//   - コードは、標準の組み込みオブジェクトだけがある、新しい vm コンテキストで実行する。実行ごとに作り直す。
//   - event は getParameter と setParameter だけを持つ。ほかのメソッドを呼ぶと TypeError になる。
//   - integrationParameters にない変数の読み書きは、打ち間違いの検出のため、エラーにする。
//   - 配列の型の変数に、空の配列を書くと、実環境と同じくエラーにする。
//   - 値を渡していない変数は、既定値(文字列、整数、小数、真偽値)か、null を返す。
//     JSON や配列の既定値は、実環境での渡され方を確認できていないため、テストで値を渡させる。
//   - 現在時刻は固定する(既定は 2026-01-01T00:00:00Z)。
//   - ノードの実行は、環境変数 INTEGRATION_TEST_LOG のファイルに記録する(ゲートが、全ノードの実行を確かめる)。
import { appendFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createContext, Script } from 'node:vm';
import { NAME_PATTERN, readIntegration, scriptTasks, scriptUrl } from './script-tasks.mjs';

const REPO_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DEFAULT_NOW = Date.UTC(2026, 0, 1, 0, 0, 0);
const EXECUTION_TIMEOUT_MS = 5000; // 無限ループで CI が止まらないようにする

// コンテキストの Date を、固定した時刻を返すものに差し替える。引数なしの new Date() と Date.now() が対象。
const FIX_TIME = new Script(
  `(function (fixedNow) {
  const RealDate = Date;
  class FixedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) {
        super(fixedNow);
      } else {
        super(...args);
      }
    }
    static now() {
      return fixedNow;
    }
  }
  globalThis.Date = FixedDate;
})`,
  { filename: 'integration-test://fix-time' },
);
const CALL = new Script('executeScript(__event)', { filename: 'integration-test://call' });
const PARSE = new Script('JSON.parse', { filename: 'integration-test://parse' });

// 既定値のうち、そのまま JavaScript の値にできるもの。
function readDefault(variable) {
  const d = variable.defaultValue;
  if (!d || typeof d !== 'object') return { kind: 'none' };
  if ('stringValue' in d) return { kind: 'value', value: d.stringValue };
  if ('booleanValue' in d) return { kind: 'value', value: Boolean(d.booleanValue) };
  if ('doubleValue' in d) return { kind: 'value', value: Number(d.doubleValue) };
  if ('intValue' in d) {
    const value = Number(d.intValue); // API では文字列で表される
    if (Number.isSafeInteger(value)) return { kind: 'value', value };
  }
  return { kind: 'unsupported', type: Object.keys(d)[0] ?? '不明' };
}

function toHostError(e) {
  const error = new Error(e !== null && typeof e === 'object' && 'message' in e ? String(e.message) : String(e));
  if (e !== null && typeof e === 'object' && typeof e.name === 'string') error.name = e.name;
  error.cause = e;
  return error; // vm の中で作られた Error は instanceof Error にならないため、こちらの Error に包み直す
}

export function loadScriptTask(integrationName, taskId, { now: defaultNow = DEFAULT_NOW } = {}) {
  if (!NAME_PATTERN.test(integrationName)) throw new Error(`統合名が不正です: ${integrationName}`);
  taskId = String(taskId);

  let doc;
  try {
    doc = readIntegration(REPO_ROOT, integrationName);
  } catch (e) {
    throw new Error(`integrations/${integrationName}.json を読めません: ${e.message}`);
  }
  const task = scriptTasks(doc).find((t) => t.taskId === taskId);
  if (!task) {
    const known = scriptTasks(doc).map((t) => t.taskId).join(', ') || 'なし';
    throw new Error(`${integrationName} に、JavaScript ノード ${taskId} がありません(JavaScript ノード: ${known})`);
  }
  if (task.code === null) throw new Error(`${integrationName} のタスク ${taskId} のコードを読み取れません`);

  const variables = new Map((doc.integrationParameters ?? []).map((p) => [p.key, p]));
  const script = new Script(task.code, { filename: scriptUrl(integrationName, taskId) });

  function run(inputs = {}, { now = defaultNow } = {}) {
    const context = createContext({});
    FIX_TIME.runInContext(context)(new Date(now).getTime());

    // 入力のオブジェクトと配列は、コード側の Object と Array で作り直して渡す(instanceof などが実環境と揃う)。
    const contextJsonParse = PARSE.runInContext(context);
    const toContext = (value) => {
      if (value === null || typeof value !== 'object') return value;
      return contextJsonParse(JSON.stringify(value));
    };

    const store = new Map();
    for (const [name, variable] of variables) {
      const d = readDefault(variable);
      if (d.kind === 'value') store.set(name, d.value);
    }
    for (const [name, value] of Object.entries(inputs)) {
      if (!variables.has(name)) {
        throw new Error(`テストの入力に、${integrationName} で宣言されていない変数があります: ${name}`);
      }
      store.set(name, toContext(value));
    }

    const outputs = new Map();
    const requireDeclared = (method, name) => {
      if (typeof name !== 'string') throw new Error(`event.${method}: 変数名は文字列で指定してください`);
      if (!variables.has(name)) throw new Error(`event.${method}: 統合で宣言されていない変数です: ${name}`);
    };
    const event = {
      getParameter(name) {
        requireDeclared('getParameter', name);
        if (store.has(name)) return store.get(name);
        const d = readDefault(variables.get(name));
        if (d.kind === 'unsupported') {
          throw new Error(`event.getParameter: ${name} の既定値(${d.type})は、テストでは再現できません。テストで値を渡してください`);
        }
        return null;
      },
      setParameter(name, value) {
        requireDeclared('setParameter', name);
        // 実環境は、配列の変数に空の配列を書くと失敗する(STRING_ARRAY で確認)。
        if (variables.get(name).dataType?.endsWith('_ARRAY') && Array.isArray(value) && value.length === 0) {
          throw new Error(`Cannot set key ${name} with an empty array.`);
        }
        let copy;
        try {
          copy = structuredClone(value);
        } catch {
          throw new Error(`event.setParameter: ${name} に、複製できない値(関数など)が渡されました`);
        }
        store.set(name, value);
        outputs.set(name, copy);
      },
    };

    context.__event = event;
    let outcome = 'ok';
    try {
      script.runInContext(context, { timeout: EXECUTION_TIMEOUT_MS });
      if (typeof context.executeScript !== 'function') throw new Error('executeScript 関数が定義されていません');
      CALL.runInContext(context, { timeout: EXECUTION_TIMEOUT_MS });
    } catch (e) {
      outcome = 'threw';
      throw toHostError(e);
    } finally {
      if (process.env.INTEGRATION_TEST_LOG) {
        appendFileSync(process.env.INTEGRATION_TEST_LOG, `${JSON.stringify({ integration: integrationName, taskId, outcome })}\n`);
      }
    }
    return Object.fromEntries(outputs);
  }

  return run;
}
