// 統合の JSON が使う認証プロファイルとコネクタの接続が、Terraform の定義にあるかを確認する(Google Cloud には接続しない)。
//   node scripts/check-terraform-refs.mjs [リポジトリのフォルダ]
//
// 統合 <名前> が使うものは、次のどちらかになっていること。
//   - terraform/integrations/<名前>.json に定義がある(その統合だけが使うもの)
//   - terraform/common/definitions.json に定義があり、terraform/integrations/<名前>.json の uses に書いてある
// 定義が 1 つもない(Terraform を使っていない)場合は、警告だけにする。
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = process.argv[2] ?? fileURLToPath(new URL('../', import.meta.url));
const COMMON = 'terraform/common/definitions.json';
const DEFINITIONS_DIR = 'terraform/integrations';
const KINDS = { auth_profiles: '認証プロファイル', connections: 'コネクタの接続' };

const jsonNames = (dir) =>
  existsSync(join(ROOT, dir))
    ? readdirSync(join(ROOT, dir)).filter((file) => file.endsWith('.json')).map((file) => basename(file, '.json')).sort()
    : [];

function read(path) {
  try {
    return JSON.parse(readFileSync(join(ROOT, path), 'utf8'));
  } catch (e) {
    console.error(`NG  ${path} を読み込めません: ${e.message}`);
    process.exit(1);
  }
}

// 統合の JSON が参照している名前。実行時に決まる指定($変数$)は、確認できないので含めない。
function references(doc) {
  const found = { auth_profiles: new Set(), connections: new Set() };
  const addProfile = (name) => {
    if (typeof name === 'string' && name !== '' && !name.startsWith('$')) found.auth_profiles.add(name);
  };
  (function walk(value) {
    if (typeof value === 'string') {
      // ノードの設定は、JSON を文字列にして持つことがある。
      for (const [, name] of value.matchAll(/["']authConfigName["']\s*:\s*["']([^"']+)["']/g)) addProfile(name);
      for (const [, name] of value.matchAll(/locations\/[^/"'\s]+\/connections\/([A-Za-z0-9_-]+)/g)) found.connections.add(name);
    } else if (value && typeof value === 'object') {
      const profile = value.authConfigName;
      addProfile(profile?.value?.stringValue ?? profile?.stringValue ?? profile);
      Object.values(value).forEach(walk);
    }
  })(doc);
  return found;
}

const integrations = jsonNames('integrations');
const definitionNames = jsonNames(DEFINITIONS_DIR);
const common = existsSync(join(ROOT, COMMON)) ? read(COMMON) : {};
const definitions = new Map(definitionNames.map((name) => [name, read(`${DEFINITIONS_DIR}/${name}.json`)]));
const used = integrations.map((name) => ({ name, found: references(read(`integrations/${name}.json`)) }));

if (Object.keys(common).length === 0 && definitions.size === 0) {
  const count = used.reduce((sum, { found }) => sum + found.auth_profiles.size + found.connections.size, 0);
  const message = `Terraform の定義がないため、認証プロファイルとコネクタの接続は確認していません(参照 ${count} 件)`;
  console.log(count > 0 && process.env.GITHUB_ACTIONS === 'true' ? `::warning::${message}` : `OK  ${message}`);
  process.exit(0);
}

const errors = definitionNames
  .filter((name) => !integrations.includes(name))
  .map((name) => `${DEFINITIONS_DIR}/${name}.json に対応する統合がありません`);

for (const { name, found } of used) {
  const own = definitions.get(name) ?? {};
  const file = `${DEFINITIONS_DIR}/${name}.json`;
  for (const [kind, label] of Object.entries(KINDS)) {
    for (const reference of found[kind]) {
      if (Object.hasOwn(own[kind] ?? {}, reference)) continue;
      const shared = Object.hasOwn(common[kind] ?? {}, reference);
      if (shared && (own.uses?.[kind] ?? []).includes(reference)) continue;
      errors.push(
        shared
          ? `${name}: ${label} ${reference} を、${file} の uses.${kind} に追加してください`
          : `${name}: ${label} ${reference} の定義がありません(複数の統合で使うなら ${COMMON}、この統合だけなら ${file} に追加します)`,
      );
    }
  }
}

for (const message of errors) console.error(`NG  ${message}`);
if (errors.length > 0) process.exit(1);
console.log(`OK  ${integrations.length} 件の統合が使う認証プロファイルとコネクタの接続は、定義されています`);
