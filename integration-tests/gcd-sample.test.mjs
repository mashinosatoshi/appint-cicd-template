import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScriptTask } from '../scripts/lib/load-script-task.mjs';

// gcd-sample の JavaScript ノードのテスト。
// run(入力) は、ノードが event.setParameter で書いた変数を { 変数名: 値 } で返す。ノードが投げた例外は、そのまま投げ直す。

// タスク 2「最大公約数を計算」
const gcd = loadScriptTask('gcd-sample', '2');

test('12 と 18 の最大公約数は 6', () => {
  assert.deepEqual(gcd({ A: 12, B: 18 }), { gcd: 6 });
});

test('A と B を入れ替えても同じ結果になる', () => {
  assert.deepEqual(gcd({ A: 18, B: 12 }), { gcd: 6 });
});

test('互いに素なら 1', () => {
  assert.deepEqual(gcd({ A: 7, B: 13 }), { gcd: 1 });
});

test('同じ値なら、その値', () => {
  assert.deepEqual(gcd({ A: 5, B: 5 }), { gcd: 5 });
});

test('一方がもう一方の倍数なら、小さいほう', () => {
  assert.deepEqual(gcd({ A: 4, B: 12 }), { gcd: 4 });
});

test('1 との最大公約数は 1', () => {
  assert.deepEqual(gcd({ A: 1, B: 1 }), { gcd: 1 });
});

test('安全な整数の上限(9007199254740991)でも、整数のまま正しく求まる', () => {
  const max = Number.MAX_SAFE_INTEGER; // 9007199254740991 = 6361 × 69431 × 20394401
  assert.deepEqual(gcd({ A: max, B: 1 }), { gcd: 1 });
  assert.deepEqual(gcd({ A: max, B: 6361 }), { gcd: 6361 });
  assert.deepEqual(gcd({ A: max, B: max }), { gcd: max });
});

test('A が 1 以上の整数でなければ、A を示して例外を投げる', () => {
  assert.throws(() => gcd({ A: 0, B: 5 }), { message: 'A には 1 以上の整数を指定してください: 0' });
  assert.throws(() => gcd({ A: -3, B: 5 }), { message: 'A には 1 以上の整数を指定してください: -3' });
  assert.throws(() => gcd({ A: 1.5, B: 5 }), { message: 'A には 1 以上の整数を指定してください: 1.5' });
  assert.throws(() => gcd({ A: 'abc', B: 5 }), { message: 'A には 1 以上の整数を指定してください: abc' });
});

test('B が 1 以上の整数でなければ、B を示して例外を投げる', () => {
  assert.throws(() => gcd({ A: 5, B: 0 }), { message: 'B には 1 以上の整数を指定してください: 0' });
  assert.throws(() => gcd({ A: 5, B: -1 }), { message: 'B には 1 以上の整数を指定してください: -1' });
});

test('安全な整数を超える値は受け付けない', () => {
  assert.throws(() => gcd({ A: Number.MAX_SAFE_INTEGER + 2, B: 5 }), { message: /^A には 1 以上の整数/ });
});

test('A も B も不正なら、先に確認する A を示す', () => {
  assert.throws(() => gcd({ A: 0, B: 0 }), { message: /^A には/ });
});

test('値を渡さなければ、例外を投げる', () => {
  assert.throws(() => gcd({ B: 5 }), { message: /^A には 1 以上の整数/ });
  assert.throws(() => gcd({ A: 5 }), { message: /^B には 1 以上の整数/ });
});

test('テストの入力に、宣言されていない変数があれば、打ち間違いとして失敗する', () => {
  assert.throws(() => gcd({ A: 12, b: 18 }), { message: /宣言されていない変数/ });
});
