// 統合を Application Integration に反映する。
//
//   node scripts/release.mjs check
//       E2E の定義の検査だけ(Google Cloud に接続しない)
//   node scripts/release.mjs preview integrations/<統合名>.json [...]
//       開発環境またはステージングに、<統合名><DEPLOY_SUFFIX> としてアップロードし、テストケースが通ったら公開して、
//       公開後の確認(smoke)をする。サブ統合を呼ぶ統合は、呼び出し先も一緒に反映する。
//   node scripts/release.mjs prepare integrations/<統合名>.json [...]
//       本番に、公開せずにアップロードする。テストケースが通った版にだけ、内容を表すラベル(ready-<ハッシュ>)を付ける。
//   node scripts/release.mjs publish integrations/<統合名>.json [...]
//       今の JSON と同じ内容の、prepare を通った版を公開する。1 つでもなければ、どれも公開しない。
//
// 環境変数: GCP_PROJECT_ID、GCP_REGION、GCP_ACCESS_TOKEN(check 以外で必須)
//   DEPLOY_SUFFIX   preview で必須。統合名に付ける接尾辞(例: -staging、-feature-x)。空にはできない
//   DRY_RUN         true なら、Google Cloud に接続せず、行うことを表示する
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applySuffix, buildTestCase, checkSpec, E2E_DIR, inputParameters, mismatches, readSpec, releaseOrder } from './lib/e2e.mjs';
import { integrationNames, readIntegration } from './lib/script-tasks.mjs';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
// 統合名と、トリガー名の長さの上限(Application Integration の制限)
const MAX_NAME = 64;
const COMMANDS = {
  preview: '開発環境またはステージングに反映して、E2E テストを実行',
  prepare: '本番に非公開でアップロードして、テスト',
  publish: '承認して作った版を、本番で公開',
};

const usage = () => {
  console.error('使い方: node scripts/release.mjs check | preview|prepare|publish integrations/<統合名>.json ...');
  process.exit(2);
};

const [command, ...files] = process.argv.slice(2);
if (command !== 'check' && !(Object.hasOwn(COMMANDS, command) && files.length > 0)) usage();

const names = integrationNames(ROOT);
const docs = new Map(names.map((name) => [name, readIntegration(ROOT, name)]));

function checkDefinitions(targets) {
  const errors = targets.flatMap((name) => checkSpec(ROOT, name, docs.get(name), readSpec(ROOT, name)));
  const dir = join(ROOT, E2E_DIR);
  for (const file of existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.json')) : []) {
    if (!names.includes(basename(file, '.json'))) errors.push(`${E2E_DIR}/${file} に対応する統合がありません`);
  }
  for (const message of errors) console.error(`NG  ${message}`);
  return errors.length === 0;
}

if (command === 'check') {
  if (files.length > 0) usage();
  releaseOrder(names, docs, { withDependencies: true }); // 呼び出しの循環と、呼び出し先の欠落を検出する
  if (!checkDefinitions(names)) process.exit(1);
  console.log(`OK  ${names.length} 件の統合の E2E の定義`);
  process.exit(0);
}

const targets = files.map((file) => basename(file, '.json'));
for (const name of targets) {
  if (!docs.has(name)) {
    console.error(`integrations/${name}.json がありません`);
    process.exit(2);
  }
}
const order = releaseOrder(targets, docs, { withDependencies: command === 'preview' });
if (!checkDefinitions(order)) process.exit(1);

function report(kind, message) {
  const annotate = process.env.GITHUB_ACTIONS === 'true' && kind !== 'OK';
  console.log(annotate ? `::${kind === 'NG' ? 'error' : 'warning'}::${message}` : `${kind}  ${message}`);
}

// 接尾辞を付けた統合を作る。何かをアップロードする前に、名前が使えるかを確かめる。
// 接尾辞を空にはできない(別の環境と同じプロジェクトを指しても、ほかの統合を上書きしないため)。
const previews = [];
if (command === 'preview') {
  const suffix = process.env.DEPLOY_SUFFIX ?? '';
  if (!/^[_-][A-Za-z0-9_-]+$/.test(suffix)) {
    console.error(`DEPLOY_SUFFIX を、- か _ で始まる英数字で指定してください(例: -staging): ${suffix}`);
    process.exit(2);
  }
  const problems = [];
  for (const name of order) {
    const integration = `${name}${suffix}`;
    let doc;
    try {
      doc = applySuffix(docs.get(name), name, suffix);
    } catch (e) {
      problems.push(e.message);
      continue;
    }
    previews.push({ name, integration, doc });
    if (integration.length > MAX_NAME) problems.push(`${integration}: 統合名が ${integration.length} 文字で、${MAX_NAME} 文字を超えます。統合名かブランチ名を短くしてください`);
    for (const { triggerId } of doc.triggerConfigs ?? []) {
      const triggerName = triggerId.slice(triggerId.indexOf('/') + 1);
      if (triggerName.length > MAX_NAME) problems.push(`${integration}: トリガー名 ${triggerName} が ${triggerName.length} 文字で、${MAX_NAME} 文字を超えます。統合名かブランチ名を短くしてください`);
    }
  }
  for (const message of problems) console.error(`NG  ${message}`);
  if (problems.length > 0) process.exit(1);
}

if (process.env.DRY_RUN?.toLowerCase() === 'true') {
  const targets = command === 'preview' ? previews.map((p) => p.integration) : order;
  report('警告', `ドライランのため、Google Cloud には何もしていません(認証先が未登録か、DRY_RUN が true)。対象(${COMMANDS[command]}): ${targets.join(', ')}`);
  process.exit(0);
}

const { GCP_PROJECT_ID: project, GCP_REGION: region, GCP_ACCESS_TOKEN: token } = process.env;
if (!project || !region || !token) {
  console.error('GCP_PROJECT_ID、GCP_REGION、GCP_ACCESS_TOKEN を設定してください');
  process.exit(2);
}

// ---- API ----

const base = `https://${region}-integrations.googleapis.com/v1/projects/${project}/locations/${region}`;

// エラーの文には、編集ロックを持つ人のメールアドレスなどが入るため、ログに出す前に消す。
const redact = (text) => String(text).replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+/g, '<email>').replace(/\s+/g, ' ').slice(0, 500);

async function api(method, path, body) {
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${redact(json.error?.message ?? '')}`);
  return json;
}

const relative = (resourceName) => resourceName.slice(resourceName.indexOf('integrations/'));

async function upload(integration, doc, userLabel) {
  const { integrationVersion } = await api('POST', `integrations/${integration}/versions:upload`, {
    content: JSON.stringify({ ...doc, userLabel }),
    fileFormat: 'JSON',
  });
  return relative(integrationVersion.name);
}

// 内容が同じ JSON かどうかを表すラベル。改行コードの違いは無視する。
function contentHash(name) {
  const content = readFileSync(join(ROOT, 'integrations', `${name}.json`), 'utf8').replaceAll('\r\n', '\n');
  return createHash('sha256').update(content).digest('hex').slice(0, 16);
}

// ---- テストケース(公開前の版に対して実行する) ----

async function runTests(releases) {
  console.log('\n公開前のテスト(外部の呼び出しは模擬)');
  let passed = true;
  for (const { integration, name, doc, version } of releases) {
    for (const [index, definition] of readSpec(ROOT, name).tests.entries()) {
      const title = `${integration}「${definition.name}」`;
      let problems;
      try {
        const testCase = await api('POST', `${version}/testCases`, buildTestCase(ROOT, doc, definition, index + 1));
        const result = await api('POST', `${relative(testCase.name)}:executeTest`, {});
        if (result.testExecutionState === 'PASSED') problems = mismatches(definition.expect, result.outputParameters);
        // 失敗した理由は API の応答に入らず、テストケースの実行は実行履歴の一覧にも出ない。
        else problems = [`実行が失敗したか、ノードの検査に合いません。下書きのテストケース case-${index + 1} を、コンソールで実行して確認してください`];
      } catch (e) {
        problems = [e.message];
      }
      if (problems.length === 0) report('OK', title);
      else {
        passed = false;
        report('NG', `${title}: ${problems.join(' / ')}`);
      }
    }
  }
  return passed;
}

// ---- preview(開発環境、ステージング) ----

// 公開の直後は、API の呼び出しが、少しの間、前の版で実行されることがある。
// 前の版の結果で合否を決めないように、今公開した版で実行されたかを確かめて、違えばやり直す。
// そのため smoke は、何度実行してもよい入力にする。
async function smoke({ integration, doc, snapshot }, definition) {
  let problem;
  for (let attempt = 0; attempt < 8; attempt++) {
    if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 5000));
    try {
      const result = await api('POST', `integrations/${integration}:execute`, {
        triggerId: doc.triggerConfigs[0].triggerId,
        inputParameters: inputParameters(ROOT, doc, definition.input),
      });
      const execution = await api('GET', `integrations/${integration}/executions/${result.executionId}`);
      if (String(execution.snapshotNumber) !== snapshot) {
        problem = `今公開した版(snapshot ${snapshot})ではなく、snapshot ${execution.snapshotNumber} が実行されました`;
        continue;
      }
      return result.executionFailed ? ['実行が失敗しました'] : mismatches(definition.expect, result.outputParameters);
    } catch (e) {
      problem = e.message; // エラーの応答からは版が分からないので、前の版の可能性を考えてやり直す
    }
  }
  return [problem];
}

async function preview() {
  const label = `preview-${Date.now().toString(36)}`;
  const releases = [];
  for (const { name, integration, doc } of previews) {
    releases.push({ name, integration, doc, version: await upload(integration, doc, label) });
    report('OK', `${integration}: アップロード(非公開)`);
  }
  if (!(await runTests(releases))) {
    console.error('\nテストが失敗したため、どれも公開しません。');
    return false;
  }

  console.log('\n公開');
  for (const release of releases) {
    await api('POST', `${release.version}:publish`, {});
    release.snapshot = String((await api('GET', release.version)).snapshotNumber);
    report('OK', `${release.integration}: 公開(snapshot ${release.snapshot})`);
  }

  console.log('\n公開後の確認(API トリガーから実行)');
  let passed = true;
  for (const release of releases) {
    for (const definition of readSpec(ROOT, release.name).smoke ?? []) {
      const title = `${release.integration}「${definition.name}」`;
      const problems = await smoke(release, definition);
      if (problems.length === 0) report('OK', title);
      else {
        // required が false の確認は、失敗しても警告にする(認証の期限切れなど、コード以外で落ちるもの)。
        const kind = definition.required === false ? '警告' : 'NG';
        passed &&= kind !== 'NG';
        report(kind, `${title}: ${problems.join(' / ')}`);
      }
    }
  }
  return passed;
}

// ---- prepare ----

// 先に pending- のラベルで作り、テストに通った後で ready- に付け替える。
// 途中で失敗や中断をしても、テストしていない版が、公開の対象になることはない。
async function prepare() {
  const releases = [];
  for (const name of order) {
    const version = await upload(name, docs.get(name), `pending-${contentHash(name)}`);
    releases.push({ name, integration: name, doc: docs.get(name), version });
    report('OK', `${name}: アップロード(非公開)`);
  }
  if (!(await runTests(releases))) {
    console.error('\nテストが失敗したため、公開の対象にしません。');
    return false;
  }
  console.log('');
  for (const { name, version } of releases) {
    const userLabel = `ready-${contentHash(name)}`;
    await api('PATCH', `${version}?updateMask=userLabel`, { userLabel });
    report('OK', `${name}: 公開の準備ができました(${userLabel})`);
  }
  return true;
}

// ---- publish ----

async function publish() {
  const found = [];
  let missing = false;
  for (const name of order) {
    const userLabel = `ready-${contentHash(name)}`;
    const query = `filter=${encodeURIComponent(`userLabel=${userLabel}`)}&fields=integrationVersions(name,state,snapshotNumber)`;
    const { integrationVersions = [] } = await api('GET', `integrations/${name}/versions?${query}`);
    if (integrationVersions.length === 0) {
      missing = true;
      report('NG', `${name}: 承認して作った版がありません(${userLabel})。承認せずにマージしたか、承認の後で内容が変わっています`);
      continue;
    }
    const newest = integrationVersions.sort((a, b) => Number(b.snapshotNumber) - Number(a.snapshotNumber))[0];
    found.push({ name, active: integrationVersions.some((v) => v.state === 'ACTIVE'), version: relative(newest.name) });
  }
  if (missing) {
    console.error('\nどれも公開しません。ワークフローを main で手動実行(all)すると、承認からやり直せます。');
    return false;
  }
  for (const { name, active, version } of found) {
    if (active) report('OK', `${name}: 同じ内容が公開済みです`);
    else {
      await api('POST', `${version}:publish`, {});
      report('OK', `${name}: 公開`);
    }
  }
  return true;
}

process.exit((await { preview, prepare, publish }[command]()) ? 0 : 1);
