import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { MAX_SUFFIX, selectStage } from './select-stage.mjs';

const pr = (headRef) => selectStage({ event: 'pull_request', headRef });
const run = (refName) => selectStage({ event: 'workflow_dispatch', refName });

test('staging ブランチのプルリクエストは、ステージングに -staging で反映する', () => {
  assert.deepEqual(pr('staging'), { stage: 'staging', suffix: '-staging' });
});

test('staging と main 以外のブランチは、開発環境に -<ブランチ名> で反映する', () => {
  assert.deepEqual(pr('add-order-sync'), { stage: 'dev', suffix: '-add-order-sync' });
  assert.deepEqual(pr('Fix_1'), { stage: 'dev', suffix: '-Fix_1' });
});

test('ブランチ名の / は - にする', () => {
  assert.deepEqual(pr('feature/order-sync'), { stage: 'dev', suffix: '-feature-order-sync' });
});

test('main ブランチからのプルリクエストと、push は反映しない', () => {
  assert.deepEqual(pr('main'), { stage: '', suffix: '' });
  assert.deepEqual(pr(''), { stage: '', suffix: '' });
  assert.deepEqual(selectStage({ event: 'push', refName: 'main' }), { stage: '', suffix: '' });
});

test('staging ブランチに似た名前は、開発環境になる', () => {
  assert.deepEqual(pr('staging2'), { stage: 'dev', suffix: '-staging2' });
  assert.deepEqual(pr('feature/staging'), { stage: 'dev', suffix: '-feature-staging' });
  assert.deepEqual(pr('Staging'), { stage: 'dev', suffix: '-Staging-dev' }); // -staging と区別する
});

test('手動実行は、main と staging ならステージング、ほかは開発環境', () => {
  assert.deepEqual(run('main'), { stage: 'staging', suffix: '-staging' });
  assert.deepEqual(run('staging'), { stage: 'staging', suffix: '-staging' });
  assert.deepEqual(run('feature/x'), { stage: 'dev', suffix: '-feature-x' });
});

test('英数字、_、- 以外の文字は置き換えて、別の名前と重ならないようにハッシュを付ける', () => {
  const dangerous = '$(curl evil)`id`;"\'<>&|*?';
  const { stage, suffix } = pr(dangerous);
  assert.equal(stage, 'dev');
  assert.match(suffix, /^-[A-Za-z0-9_-]+$/);
  assert.notEqual(pr('日本語のブランチ').suffix, pr('別の日本語').suffix);
  assert.match(pr('日本語のブランチ').suffix, /^-[A-Za-z0-9_-]+-[0-9a-f]{6}$/);
});

test('長いブランチ名は、決まった長さに切ってハッシュを付ける', () => {
  const long = `feature/${'a'.repeat(80)}`;
  const { suffix } = pr(long);
  assert.equal(suffix.length, MAX_SUFFIX);
  assert.match(suffix, /^-feature-aaaaaaaa-[0-9a-f]{6}$/);
  assert.notEqual(suffix, pr(`feature/${'a'.repeat(81)}`).suffix);
  assert.equal(pr('a'.repeat(MAX_SUFFIX - 1)).suffix.length, MAX_SUFFIX); // ちょうどなら切らない
});

test('どんなブランチ名でも、接尾辞は決まった長さと文字に収まる', () => {
  for (const branch of ['x', '/', '///', '-', '--', 'a b', '🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂🙂', 'é'.repeat(100), 'a/'.repeat(50)]) {
    const { suffix } = pr(branch);
    assert.match(suffix, /^-[A-Za-z0-9_-]+$/, branch);
    assert.ok(suffix.length <= MAX_SUFFIX, branch);
  }
});

test('コマンドとして実行すると、GITHUB_OUTPUT の形式で出力する', () => {
  const script = fileURLToPath(new URL('./select-stage.mjs', import.meta.url));
  const env = { PATH: process.env.PATH, EVENT: 'pull_request', HEAD_REF: 'feature/$(id)', REF_NAME: 'refs/pull/1/merge' };
  const output = execFileSync(process.execPath, [script], { env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  assert.match(output, /^stage=dev\nsuffix=-feature---id--[0-9a-f]{6}\n$/); // feature/$(id) → feature---id- に、ハッシュ
});
