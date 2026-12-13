// integrations/*.json に、公開してはいけない値が残っていないかを調べる(Google Cloud には接続しない)。
// コンソールからダウンロードした JSON には、作業者のメールアドレスや、環境を特定できる値が入ることがある。
//   - 失敗: いちばん外側の name、lockHolder、lastModifierEmail
//   - 警告: ほかの場所の、メールアドレスらしい文字列(メール送信ノードの宛先のように、必要な場合があるため)
// 公開リポジトリでは実行ログも公開されるので、見つけた値は表示せず、場所だけを示す。
//
// 使い方:
//   node scripts/check-personal-info.mjs            作業ツリーの JSON を調べる
//   node scripts/check-personal-info.mjs --staged   ステージした内容(コミットされる内容)を調べる(pre-commit 用)
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const SOURCE_DIR = 'integrations';
const FORBIDDEN_KEYS = ['name', 'lockHolder', 'lastModifierEmail'];
const EMAIL = /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g;
// 例示用に予約されたドメインは、対象にしない。
const EXAMPLE_DOMAIN = /[@.](?:example|example\.(?:com|net|org|jp|co\.jp))$/i;

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== '--staged')) {
  console.error('使い方: node scripts/check-personal-info.mjs [--staged]');
  process.exit(2);
}
const staged = args[0] === '--staged';

const git = (...gitArgs) => execFileSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const workFiles = () => (existsSync(join(ROOT, SOURCE_DIR)) ? readdirSync(join(ROOT, SOURCE_DIR)).map((f) => `${SOURCE_DIR}/${f}`) : []);
const indexFiles = () => git('ls-files', '-z', '--cached', '--', SOURCE_DIR).split('\0');
const read = (path) => (staged ? git('cat-file', 'blob', `:${path}`) : readFileSync(join(ROOT, path), 'utf8'));

// メールアドレスを含む値の場所(taskConfigs[0].parameters… の形)を返す。
function emailLocations(value, location) {
  if (typeof value === 'string') {
    return (value.match(EMAIL) ?? []).some((email) => !EXAMPLE_DOMAIN.test(email)) ? [location] : [];
  }
  if (value === null || typeof value !== 'object') return [];
  return Object.entries(value).flatMap(([key, child]) =>
    emailLocations(child, Array.isArray(value) ? `${location}[${key}]` : `${location}.${key}`),
  );
}

const files = (staged ? indexFiles() : workFiles()).filter((path) => /^[^/]+\/[^/]+\.json$/.test(path)).sort();
const errors = [];
const warnings = [];

for (const file of files) {
  let doc;
  try {
    doc = JSON.parse(read(file).replace(/^﻿/, ''));
  } catch {
    // 例外の文には、内容の一部が入るので表示しない。
    errors.push(`${file}: JSON として読み込めないため、調べられません`);
    continue;
  }
  for (const [key, value] of Object.entries(doc ?? {})) {
    if (FORBIDDEN_KEYS.includes(key)) {
      errors.push(`${file}: ${key} を削除してください`);
      continue;
    }
    for (const location of emailLocations(value, key)) {
      warnings.push(`${file}: ${location} にメールアドレスらしい値があります。公開してよい値か確認してください`);
    }
  }
}

const annotate = process.env.GITHUB_ACTIONS === 'true';
for (const message of warnings) console.log(annotate ? `::warning::${message}` : `警告  ${message}`);
for (const message of errors) console.error(annotate ? `::error::${message}` : `NG  ${message}`);
if (errors.length > 0) process.exit(1);
console.log(`OK  ${files.length} 件の統合に、削除が必要な項目はありません`);
