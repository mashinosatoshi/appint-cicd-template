// ステージングと本番への反映で使う、E2E テストの定義を扱う関数(Google Cloud には接続しない)。
// 定義は integration-e2e/<統合名>.json に書く。
//   tests: 公開前のバージョンに対して、テストケースとして実行する。外部を呼ぶノードは、必ず模擬する。
//   smoke: 公開後に、API トリガーから実際に実行する。模擬はできないので、副作用のない入力だけを書く。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

export const E2E_DIR = 'integration-e2e';

// 外部への副作用がなく、テストで実際に実行してよいノード。これ以外は、tests で模擬を必須にする。
const LOCAL_TASKS = new Set(['JavaScriptTask', 'FieldMappingTask', 'JsonnetMapperTask']);
const SUB_INTEGRATION_TASK = /^SubWorkflow/;

export function readSpec(root, name) {
  const path = join(root, E2E_DIR, `${name}.json`);
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : null;
}

// この統合が呼び出す、サブ統合の名前。
export function dependencies(doc) {
  return (doc.taskConfigs ?? [])
    .filter((task) => SUB_INTEGRATION_TASK.test(task.task))
    .map((task) => task.parameters?.workflowName?.value?.stringValue)
    .filter(Boolean);
}

// 呼び出される側を先にして並べる。withDependencies なら、呼び出し先も対象に足す。
export function releaseOrder(targets, docs, { withDependencies }) {
  const ordered = [];
  const visiting = new Set();
  const visit = (name) => {
    if (ordered.includes(name)) return;
    if (visiting.has(name)) throw new Error(`サブ統合の呼び出しが循環しています: ${name}`);
    if (!docs.has(name)) throw new Error(`integrations/${name}.json がありません(サブ統合の呼び出し先)`);
    visiting.add(name);
    for (const child of dependencies(docs.get(name))) visit(child);
    visiting.delete(name);
    ordered.push(name);
  };
  for (const name of targets) visit(name);
  return withDependencies ? ordered : ordered.filter((name) => targets.includes(name));
}

// ステージング用の複製を作る。自分のトリガー ID と、サブ統合の呼び出し先に、接尾辞を付ける。
export function applySuffix(doc, name, suffix) {
  const copy = structuredClone(doc);
  const renameTrigger = (value, target) => value.replace(new RegExp(`(_trigger/)${target}(?=$|_API_)`), `$1${target}${suffix}`);

  for (const trigger of copy.triggerConfigs ?? []) {
    const renamed = renameTrigger(trigger.triggerId, name);
    if (renamed === trigger.triggerId) {
      throw new Error(`${name}: トリガー ID ${trigger.triggerId} に統合名がないため、接尾辞を付けられません`);
    }
    trigger.triggerId = renamed;
    const label = trigger.properties?.['Trigger name'];
    if (label) trigger.properties['Trigger name'] = renamed.slice(renamed.indexOf('/') + 1);
  }
  for (const task of copy.taskConfigs ?? []) {
    if (!SUB_INTEGRATION_TASK.test(task.task)) continue;
    const child = task.parameters?.workflowName?.value?.stringValue;
    if (!child) throw new Error(`${name}: タスク ${task.taskId} の呼び出し先を読み取れません`);
    task.parameters.workflowName.value.stringValue = `${child}${suffix}`;
    const triggerId = task.parameters.triggerId?.value;
    if (triggerId?.stringValue) triggerId.stringValue = renameTrigger(triggerId.stringValue, child);
  }
  return copy;
}

function findVariable(doc, key) {
  const parameters = doc.integrationParameters ?? [];
  // REST ノードの応答の変数は、名前がバッククォートで囲まれている。定義では省略できる。
  return parameters.find((p) => p.key === key) ?? parameters.find((p) => p.key === `\`${key}\``);
}

// JavaScript の値を、API の ValueType にする。
function toValue(root, dataType, value) {
  if (value !== null && typeof value === 'object' && typeof value.$fixture === 'string') {
    value = readFileSync(join(root, 'integration-tests', 'fixtures', value.$fixture), 'utf8');
  }
  const text = (v) => (typeof v === 'string' ? v : JSON.stringify(v));
  switch (dataType) {
    case 'STRING_VALUE': return { stringValue: text(value) };
    case 'INT_VALUE': return { intValue: String(value) };
    case 'DOUBLE_VALUE': return { doubleValue: Number(value) };
    case 'BOOLEAN_VALUE': return { booleanValue: Boolean(value) };
    case 'JSON_VALUE': return { jsonValue: text(value) };
    case 'STRING_ARRAY': return { stringArray: { stringValues: value } };
    case 'INT_ARRAY': return { intArray: { intValues: value.map(String) } };
    default: throw new Error(`型 ${dataType} の値は、テストの定義に書けません`);
  }
}

function typedEntries(root, doc, values) {
  return Object.entries(values ?? {}).map(([key, value]) => {
    const variable = findVariable(doc, key);
    if (!variable) throw new Error(`統合で宣言されていない変数です: ${key}`);
    return { key: variable.key, dataType: variable.dataType, value: toValue(root, variable.dataType, value) };
  });
}

export const inputParameters = (root, doc, input) =>
  Object.fromEntries(typedEntries(root, doc, input).map(({ key, value }) => [key, value]));

// tests の 1 件から、テストケースの API の本文を作る。
// API の名前には、空白や日本語を使えない(400 になる)ため、名前は番号にして、定義の name は説明に入れる。
export function buildTestCase(root, doc, definition, number = 1) {
  const mock = definition.mock ?? {};
  const taskIds = new Set((doc.taskConfigs ?? []).map((t) => t.taskId));
  for (const id of [...Object.keys(mock), ...(definition.expectNotExecuted ?? []), ...(definition.expectErrorAt ? [definition.expectErrorAt] : [])]) {
    if (!taskIds.has(id)) throw new Error(`存在しないタスク ID です: ${id}`);
  }

  const notExecuted = definition.expectNotExecuted ?? [];
  const testTaskConfigs = doc.taskConfigs.map((task) => {
    const config = { task: task.task, taskNumber: task.taskId };
    // 分岐の確認。模擬の指定は残す(条件が誤っていても、外部を呼ばないようにする)。
    if (notExecuted.includes(task.taskId)) config.assertions = [{ assertionStrategy: 'ASSERT_NO_EXECUTION' }];
    const values = mock[task.taskId];
    if (values === undefined) {
      if (!LOCAL_TASKS.has(task.task)) {
        throw new Error(`タスク ${task.taskId}(${task.task})は外部を呼ぶため、mock を指定してください`);
      }
      const strategy = task.taskId === definition.expectErrorAt ? 'ASSERT_FAILED_EXECUTION' : 'ASSERT_SUCCESSFUL_EXECUTION';
      return { ...config, mockConfig: { mockStrategy: 'NO_MOCK_STRATEGY' }, assertions: config.assertions ?? [{ assertionStrategy: strategy }] };
    }
    if (values === 'skip') return { ...config, mockConfig: { mockStrategy: 'SKIP_MOCK_STRATEGY' } };
    const parameters = typedEntries(root, doc, values).map(({ key, value }) => ({ key, value }));
    return { ...config, mockConfig: { mockStrategy: 'SPECIFIC_MOCK_STRATEGY', parameters } };
  });

  return {
    displayName: `case-${number}`,
    description: definition.name,
    triggerId: doc.triggerConfigs[0].triggerId,
    databasePersistencePolicy: 'DATABASE_PERSISTENCE_ASYNC',
    testInputParameters: typedEntries(root, doc, definition.input).map(({ key, dataType, value }) => ({ key, dataType, defaultValue: value })),
    testTaskConfigs,
  };
}

// 定義の誤りを、クラウドに接続する前に見つける。
export function checkSpec(root, name, doc, spec) {
  if (spec === null) return [`${E2E_DIR}/${name}.json がありません`];
  const errors = [];
  if (!spec.tests?.length) errors.push('tests が 1 件もありません');
  for (const definition of spec.tests ?? []) {
    try {
      if (!definition.name) throw new Error('name がありません');
      buildTestCase(root, doc, definition);
      typedEntries(root, doc, definition.expect);
    } catch (e) {
      errors.push(`tests「${definition.name}」: ${e.message}`);
    }
  }
  for (const definition of spec.smoke ?? []) {
    try {
      if (!definition.name) throw new Error('name がありません');
      if (doc.triggerConfigs[0].triggerType !== 'API') throw new Error('smoke は、API トリガーの統合だけで使えます');
      typedEntries(root, doc, definition.input);
      typedEntries(root, doc, definition.expect);
    } catch (e) {
      errors.push(`smoke「${definition.name}」: ${e.message}`);
    }
  }
  return errors.map((message) => `${name}: ${message}`);
}

// expect に書いた変数だけを比べる。違いの説明を返す。
export function mismatches(expected, actual) {
  return Object.entries(expected ?? {})
    .filter(([key, value]) => !isDeepStrictEqual(actual?.[key], value))
    .map(([key, value]) => `${key}: 期待 ${JSON.stringify(value)}、実際 ${JSON.stringify(actual?.[key]) ?? '(なし)'}`);
}
