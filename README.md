# Application Integration CI/CD テンプレート

Google Cloud の [Application Integration](https://docs.cloud.google.com/application-integration/docs) の統合を Git で管理し、開発環境とステージングでのテストと承認を経て、GitHub Actions で本番に公開するためのテンプレートです。

Google の公式なものではありません。

## 流れ

| タイミング | 起きること |
|---|---|
| コミット、push | 手元で、公開してはいけない値の検査と JavaScript ノードのテストを実行し、レビュー用の文書を作り直す |
| `staging`、`main` 以外のブランチのプルリクエストの作成と更新 | **開発環境**に反映して公開し、E2E テストを実行する（統合名は `<統合名>-<ブランチ名>`） |
| `staging` ブランチのプルリクエスト（`main` 宛て）の作成と更新 | **ステージング**に反映して公開し、E2E テストを実行する（統合名は `<統合名>-staging`） |
| 承認ボタン（上のプルリクエスト） | 本番に**非公開**で版を作り、テストする |
| `main` へのマージ | 承認して作った版を、本番で公開する（作り直さない） |

```mermaid
flowchart TD
  feature["作業用のブランチ<br/>staging 宛てのプルリクエスト"] --> dev["Dev<br/>開発環境に反映、E2E テスト、公開"]
  dev --> toStaging["staging にマージ"]
  toStaging --> pr["staging から main 宛ての<br/>プルリクエスト"]
  pr --> staging["Staging<br/>ステージングに反映、E2E テスト、公開"]
  staging --> approve{"承認ボタン"}
  approve --> prepare["Production draft<br/>本番に非公開で作成、テスト"]
  prepare --> merge["main にマージ"]
  merge --> publish["Publish<br/>承認した版を公開"]
```

どのプルリクエストでも、先に Validate（JSON の検査と単体テスト）と Plan（変更した統合を選ぶ）が動きます。

テストした版そのものが本番で公開されます。テストに通った版にだけ、JSON の内容を表すラベル（`ready-<ハッシュ>`）を付け、マージ後は同じ内容の版だけを公開します。承認せずにマージした場合や、承認の後で内容が変わった場合は、何も公開せずに失敗します。

承認ボタンを使えない非公開のリポジトリでは、[ワークフローの手動実行を承認にできます](docs/setup.md#13-手動実行で承認する)。

### ブランチの使い方

ブランチは、本番の `main`、ステージングの `staging`、それ以外（開発）の 3 段階で使います。

1. `main` から `staging` ブランチを作っておきます（最初の 1 回。[手順](docs/setup.md#14-staging-ブランチを作る)）。
2. 作業用のブランチで統合を変更し、`staging` 宛てにプルリクエストを作ります。開発環境で確認できます。マージしても、ステージングには反映されません。
3. `staging` から `main` 宛てにプルリクエストを作ります。ステージングに反映してテストし、承認すると、本番に非公開で版を作ります。
4. `main` にマージすると、本番で公開します。

- 開発環境の統合名に付く接尾辞は、ブランチ名の `/` を `-` に置き換えたものです。24 文字を超える場合と、英数字、`_`、`-`、`/` 以外の文字（日本語など）を含む場合は、短くして、6 文字のハッシュを付けます。
- 統合名は 64 文字までで、トリガー名にも統合名が入ります。**統合名は 34 文字以内にしてください。**
- ブランチを削除しても、開発環境の統合は自動では削除されません。コンソールで削除します。
- `staging` を経由せずに `main` にマージすると、承認して作った版がないため、`Publish` が失敗し、何も公開されません。

## できること

- **本番の前に、実際の Application Integration で確かめる:** REST やサブ統合の呼び出しを模擬したテストと、公開後の呼び出し確認を行います。
- **JavaScript ノードのテストを必須にする:** 統合の JSON からコードを取り出して、Node.js で実行します。
- **鍵ファイルを使わない:** Workload Identity Federation で認証し、GitHub の環境ごとに使える権限を分けます。
- **レビュー用の文書を自動で作る:** 統合の JSON から、変数、フロー図（Mermaid）、ノードの設定、コードをまとめます。

外部のパッケージは使いません（`npm install` は不要です）。Google Cloud の準備には、任意で [Terraform](terraform/README.md) を使えます。

## 構成

| パス | 内容 |
|---|---|
| [integrations/](integrations/) | 統合の JSON。1 ファイルが 1 つの統合で、ファイル名が統合名になる |
| [integration-tests/](integration-tests/) | JavaScript ノードの単体テスト |
| [integration-e2e/](integration-e2e/) | 開発環境、ステージング、本番で実行する E2E テストの定義 |
| [integration-docs/](integration-docs/) | 統合ごとの文書（自動生成） |
| [scripts/](scripts/) | 検証、テスト、反映のスクリプト |
| [terraform/](terraform/) | Google Cloud の準備（任意）。共通と統合ごとの定義を、環境ごとに反映する |
| [.githooks/](.githooks/) | コミット時と push 時に検査するフック |
| [.github/workflows/integrations.yml](.github/workflows/integrations.yml) | ワークフロー |
| [docs/setup.md](docs/setup.md) | GitHub と Google Cloud の設定手順 |

サンプルは [gcd-sample](integrations/gcd-sample.json)（API トリガーで整数 A, B を受け取り、最大公約数を返す）です。[文書](integration-docs/gcd-sample.md)、[単体テスト](integration-tests/gcd-sample.test.mjs)、[E2E の定義](integration-e2e/gcd-sample.json) がそろっています。

## 使い始める

必要なものは、Git と Node.js です。Windows では、Git for Windows に含まれる `sh` でフックが動きます。

1. GitHub の **Use this template** で、自分のリポジトリを作ります。承認ボタンは、公開リポジトリなら無料プランで使えます。非公開リポジトリでは GitHub Enterprise が必要です。それ以外の非公開リポジトリでは、[手動実行で承認](docs/setup.md#13-手動実行で承認する)します。
2. フックを有効にします（クローンごとに 1 回）。

   ```sh
   git config core.hooksPath .githooks
   ```

3. 手元で検査が通ることを確認します。Google Cloud には接続しません。

   ```sh
   node scripts/validate-integrations.mjs integrations   # JSON の構造と、埋め込み JavaScript の構文
   node scripts/check-personal-info.mjs                  # 削除し忘れたメールアドレスなど
   node scripts/test-integrations.mjs                    # 単体テスト
   node scripts/release.mjs check                        # E2E の定義
   node scripts/check-terraform-refs.mjs                 # Terraform の定義の書き忘れ
   node --test scripts/*.test.mjs                        # スクリプトのテスト
   ```

4. [設定手順](docs/setup.md) に従って設定します。Google Cloud の認証先を登録するまでは自動でドライランになるので、用意する前でも承認の流れを試せます。

## 単体テスト

JavaScript ノードのある統合は、すべて、`integration-tests/<統合名>.test.mjs` が必要です。`node scripts/test-integrations.mjs` が次を確かめます。

- JavaScript ノードのある統合にテストファイルがあり、統合のないテストファイルがない
- すべてのテストが成功する
- すべての JavaScript ノードが実行され、1 回以上は例外なく終わっている
- 通らなかった分岐は、警告として表示する

雛形は `node scripts/new-integration-test.mjs <統合名>` で作ります。

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadScriptTask } from '../scripts/lib/load-script-task.mjs';

const gcd = loadScriptTask('gcd-sample', '2'); // 統合名と、JavaScript ノードの taskId

test('12 と 18 の最大公約数は 6', () => {
  assert.deepEqual(gcd({ A: 12, B: 18 }), { gcd: 6 }); // 入力の変数と、ノードが書いた変数
});
```

- 統合の `integrationParameters` にない変数を読み書きすると、エラーになります。
- 配列の型の変数に空の配列を書くと、実環境と同じくエラーになります。
- 現在時刻は `2026-01-01T00:00:00Z` に固定されます。`now` の指定で変えられます。
- API の応答の例は `integration-tests/fixtures/<統合名>/` に置きます。個人情報や社名を含まない架空のデータにします。

## E2E テスト

すべての統合に、`integration-e2e/<統合名>.json` が必要です。

```json
{
  "tests": [
    {
      "name": "更新がない",
      "input": { "folderId": "EXAMPLE_FOLDER" },
      "mock": { "2": { "Task_2_responseBody": "{}" } },
      "expect": { "updateCount": 0 }
    }
  ],
  "smoke": [
    { "name": "API から呼べる", "input": {}, "expect": {} }
  ]
}
```

| 項目 | 内容 |
|---|---|
| `tests` | 公開前の版に対して、Application Integration のテストケースとして実行する。開発環境、ステージング、本番で使う |
| `tests[].input` / `expect` | 入力の変数と、期待する出力の変数（書いた変数だけを比べる） |
| `tests[].mock` | タスク ID ごとの模擬。値を書くか、`"skip"`。**REST やサブ統合など、外部を呼ぶノードは必須**。`{ "$fixture": "..." }` で、単体テストの応答の例を使える |
| `tests[].expectErrorAt` | そのタスクが失敗することを期待する |
| `tests[].expectNotExecuted` | 分岐で、実行されないことを期待するタスク |
| `smoke` | 開発環境とステージングで公開した後に、API トリガーから実際に実行する。**副作用がなく、何度実行してもよい入力**だけを書く。`required: false` は、失敗しても警告 |

開発環境とステージングは、`<統合名>` に接尾辞（`-<ブランチ名>`、`-staging`）を付けた名前で反映します。サブ統合を呼ぶ統合は、呼び出し先も一緒に反映し、同じ接尾辞の統合どうしを呼ぶように書き換えます。そのため、トリガー ID には統合名を含めてください（コンソールの既定の形です）。

## 統合の文書

`integrations/` の変更をコミットすると、pre-commit フックが `integration-docs/` を作り直します。文書は直接編集せず、JSON を変更します。手動で作り直すには、`node scripts/generate-integration-docs.mjs` を実行します。

## 知っておくこと

- **公開の直後は、API の呼び出しが前の版で実行されることがあります。** 公開後の確認は、今公開した版で実行されるまでやり直します。
- **テストケースが失敗すると、API は `FAILED` だけを返します。** 理由は、下書きに残るテストケースを、コンソールで実行して確認します。
- ステージングは 1 つです。反映が重なると、後から反映した内容になります。開発環境は、ブランチごとに別の名前で作られます。
- 呼び出される側の統合だけを変更した場合、呼び出す側の E2E は実行されません。
- JSON を削除しても、Application Integration 側の統合は削除されません。
- 認証プロファイルとコネクタの接続そのものは、統合の JSON に含まれません。環境のそれぞれに、同じ名前で用意します（[Terraform](terraform/README.md) でも作れます）。
- **コネクタを使う統合の JSON には、接続のパス（プロジェクト ID を含む）が書かれます。** `scripts/release.mjs` は、このパスを書き換えません。別のプロジェクトに反映する前に、参照先を確認してください。Pub/Sub や Cloud Scheduler のトリガーの設定に含まれる、環境ごとの値も同じです。

## セキュリティ

- フォークからのプルリクエストでは Validate だけが動き、Google Cloud の認証情報は渡りません。
- 承認ボタンを使う場合、承認前のプルリクエストのコードは、開発環境とステージングの権限しか使えないように設定します（[設定手順](docs/setup.md)）。開発環境とステージングには、承認なしで反映されるので、本番のデータを置かないプロジェクトにします。
- **手動実行で承認する場合は、書き込み権限のある人なら、誰でも本番の権限を使えます**（[手動実行で承認する](docs/setup.md#13-手動実行で承認する)）。
- **承認する前に、ワークフローと `scripts/` の変更も確認してください。** 承認すると、そのプルリクエストのコードが本番の権限で動きます。
- **スキップされたジョブは、必須チェックで合格扱いになります。** フォークからのプルリクエストと、`integrations/*.json` を追加も変更もしないプルリクエストは、承認ボタンなしでマージできます。マージした `scripts/` やワークフローは、その後の `main` の実行で本番の権限を使うので、内容を読んでからマージしてください。
- 公開リポジトリでは、実行ログも公開されます。テストの入力と期待値には、架空のデータを使います。
- **ログには、GitHub の Variables に登録した値も出ます。** 公開リポジトリでは、プロジェクト ID、プロジェクト番号、サービスアカウントのメールアドレスを、誰でも読めます。伏せる場合は Secrets に登録します（[伏せる方法](docs/setup.md#公開リポジトリで値を伏せる)）。
- 統合の JSON に `name`、`lockHolder`、`lastModifierEmail` が残っていると、フックと Validate で失敗します。単体テストの応答の例と E2E の定義は、検査しないので、自分で確認してください。
- フックを有効にすると、チェックアウト中のブランチのスクリプトが手元で実行されます。他人のプルリクエストを確認するときは、内容を読んでからにしてください。

## ライセンス

[MIT License](LICENSE)
