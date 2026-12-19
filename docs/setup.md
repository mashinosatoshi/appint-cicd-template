# 設定と運用の手順

## 全体

GitHub の 4 つの環境（Environments）で、認証できる範囲を分けます。

| GitHub の環境 | 使うジョブ | 保護 | Google Cloud |
|---|---|---|---|
| `dev` | Dev | なし | 開発用プロジェクト |
| `staging` | Staging | なし | ステージング用プロジェクト |
| `production-approval` | Production draft | **必須レビュアー（承認ボタン）** | 本番プロジェクト |
| `production` | Publish | デプロイできるブランチを `main` に限定 | 本番プロジェクト |

ブランチごとの反映先は、次のとおりです（[README](../README.md#流れ)）。

| ブランチ | 動くとき | 反映先 | 統合名 |
|---|---|---|---|
| `staging`、`main` 以外 | プルリクエストの作成と更新 | 開発環境（`dev`） | `<統合名>-<ブランチ名>` |
| `staging` | `main` 宛てのプルリクエストの作成と更新 | ステージング（`staging`）。承認すると、本番の下書き | `<統合名>-staging` |
| `main` | マージ | 本番で公開 | `<統合名>` |

本番は、**別のプロジェクト**にします。1 つのプロジェクトでも動きますが（開発環境とステージングは、接尾辞の付いた名前になります）、承認前のプルリクエストのコードが、本番の統合も操作できるようになります。開発環境とステージングは、同じプロジェクトでも動きますが、別にすることをおすすめします。同じにすると、承認前の任意のブランチのコードが、ステージングの統合も操作できます。

## 1. GitHub の設定

GitHub に設定するものの全体と、秘匿の判断は、[8 章](#8-github-の設定と秘匿の一覧)にまとめています。

承認の方法は 2 つあります。リポジトリの公開範囲とプランで選びます。

| リポジトリ | 承認の方法 | 手順 |
|---|---|---|
| 公開、または GitHub Enterprise の非公開 | 承認ボタン | 1.1 と 1.2 |
| 非公開（無料、Pro、Team） | ワークフローの手動実行 | [1.3](#13-手動実行で承認する) |

承認ボタン（`production-approval` の必須レビュアー）は、無料、Pro、Team では公開リポジトリでしか使えません。公開への切り替えは、**Settings** → **General** → **Danger Zone** → **Change repository visibility** です。公開すると、コード、コミット履歴、実行ログを誰でも読めます。切り替える前に、業務の統合や社内の情報が含まれていないことを確認してください。

### 1.1 環境を作る

**Settings** → **Environments** で、上の表の 4 つを作ります。

- `dev`、`staging`: 作るだけです。保護の設定は要りません。
- `production-approval`: **Required reviewers** に承認する人を追加します。1 人で運用する場合は、**Prevent self-review** を無効のままにします。
- `production`: **Deployment branches and tags** で **Selected branches and tags** を選び、`main` を追加します。

> **環境を作り忘れないでください。** ワークフローが存在しない環境を参照すると、保護のない環境が自動で作られ、承認なしで進みます。ドライラン（2 章）の実行で、すでに作られていることもあります。その場合は、その環境に保護の設定を足してください。

### 1.2 `main` を保護する

**Settings** → **Rulesets** → **Rulesets** で、**New ruleset** → **New branch ruleset** を選びます（画面によっては、左のメニューが **Rules** → **Rulesets** です）。次のように設定して、**Create** を押します。

| 項目 | 設定 |
|---|---|
| **Ruleset Name** | 任意（例: `protect-main`） |
| **Enforcement status** | **Active**（**Disabled** のままだと適用されません） |
| **Target branches** | **Add target** → **Include default branch** |

**Branch rules** では、最初から入っているチェックを残して、次を追加します。

- **Require a pull request before merging**: 1 人で運用する場合は、**Required approvals** を `0` のままにします（自分のプルリクエストは承認できないため）。
- **Require status checks to pass**: **Add checks** にチェック名を入力して、`Validate`、`Plan`、`Dev`、`Staging`、`Production draft` を追加します。**Require branches to be up to date before merging** にもチェックを入れます。

`Production draft` が承認待ちの間は、マージできません。

スキップされたジョブは、必須チェックを満たします。次のプルリクエストは、承認ボタンなしでマージできます。

- `integrations/*.json` を追加も変更もしないもの（`Dev`、`Staging`、`Production draft` がスキップされる）
- `staging` 以外のブランチから `main` 宛てのもの（`Staging` と `Production draft` がスキップされる）。マージ後の `Publish` が、承認して作った版がなく失敗し、本番には公開されません。
- フォークからのもの（`Plan` 以降がすべてスキップされる）。統合を変えていた場合は、マージ後の `Publish` が失敗し、本番には公開されません。

いずれの場合も、マージした `scripts/` やワークフローは、その後の `main` の実行で本番の権限を使います。内容を読んでからマージしてください。複数人で運用する場合は、`.github/CODEOWNERS` で `.github/`、`.githooks/`、`scripts/` の担当者を決め、ルールセットの **Require review from Code Owners** を有効にします。

`staging` ブランチも、同じルールで保護すると、直接の push を防げます（任意）。**Target branches** に `staging` を追加します。

### 1.3 手動実行で承認する

非公開のリポジトリでは、承認ボタンの代わりに、ワークフローの手動実行を承認にできます。

**Settings** → **Secrets and variables** → **Actions** → **Variables** の **Repository variables** で、`MANUAL_APPROVAL` に `true` を登録します。無料プランでは、1.1 の環境と 1.2 の保護は設定できないので、不要です。GitHub Pro と Team では、必須レビュアーを除いて設定できるので、設定してください。

流れは次のとおりです。

1. プルリクエストを作ると、開発環境（`staging` 宛て）か、ステージング（`staging` から `main` 宛て）への反映とテストまで動きます。`Production draft` はスキップされます。
2. `staging` から `main` 宛てのプルリクエストで、内容を確認したら、**Actions** → **Integrations** → **Run workflow** の **Use workflow from** で、`staging` ブランチを選んで実行します。これが承認です。ステージングのテストをもう一度行い、本番に非公開で版を作ります。
3. `Production draft` が成功したら、マージします。`Publish` が、2 で作った版を公開します。

2 を忘れてマージした場合や、2 の後で内容が変わった場合は、`Publish` が失敗し、何も公開されません（ドライランではこの確認をしないので、成功します）。ブランチが `main` より古い場合は、2 の前に **Update branch** で追いつかせます。

**承認ボタンより、守りが弱くなります。**

- **書き込み権限のある人は、誰でも本番の権限を使えます。** ブランチのワークフローやスクリプトを書き換えて実行できるためです。信頼できる人だけが書き込めるリポジトリで使ってください。
- 実行する前に、ワークフローと `scripts/` の変更を確認してください。そのブランチのコードが、本番の権限で動きます。
- 無料プランでは `main` を保護できないので、直接の push や、チェックが失敗したままのマージは止まりません。

### 1.4 `staging` ブランチを作る

`main` から `staging` ブランチを作り、GitHub に push します（最初の 1 回）。GitHub の画面でも作れます。

```sh
git switch main
git pull
git switch -c staging
git push -u origin staging
```

## 2. ドライランで流れを試す

Google Cloud を用意する前に、承認の流れだけを試せます。**GitHub に `GCP_WORKLOAD_IDENTITY_PROVIDER` を登録するまでは、自動でドライランになります。** ドライランのための設定は要りません。この値が何かは、[3 章](#3-google-cloud-の準備)で説明します。

1. 作業用のブランチ（例: `feature/try`）で統合の JSON を変更して、`staging` 宛てにプルリクエストを作ります。`Dev` が動きます。
2. マージします。ステージングへは、まだ反映しません。
3. `staging` から `main` 宛てのプルリクエストを作ります。`Staging` が動いた後で、承認します。
   - 承認ボタン: `Production draft` が承認待ちになります。**Review deployments** から承認します。
   - 手動実行（[1.3](#13-手動実行で承認する)）: `Staging` が成功したら、**Run workflow** で `staging` ブランチを選んで実行します。
4. `main` にマージすると、`Publish` が動きます。

ドライランでは Google Cloud に接続せず、対象の統合を表示するだけです。接尾辞を付けた統合名（`gcd-sample-feature-try`、`gcd-sample-staging` など）がログに出ます。**ジョブが成功しても、何も反映していません。**

認証先を登録した後で、一時的にドライランにするには、**Settings** → **Secrets and variables** → **Actions** → **Variables** の **Repository variables** で、`DRY_RUN` に `true` を登録します。本番の運用を始める前に、削除してください。

## 3. Google Cloud の準備

この章の作業は、[Terraform](../terraform/README.md) でもできます。Terraform を使う場合は、この章の代わりに、そちらの手順を実行します。

GitHub Actions は、鍵ファイルを使わずに、**Workload Identity 連携**で Google Cloud の認証を受けます。

1. GitHub が、ジョブごとに、短時間だけ有効な身分証（OIDC トークン）を発行します。どのリポジトリの、どの環境のジョブかが書かれています。
2. Google Cloud の**プロバイダ**（認証の受付窓口）が身分証を確認し、指定したリポジトリと環境だけを通します。
3. 通ったジョブは、サービスアカウントとして Google Cloud を操作できます。

GitHub に登録する `GCP_WORKLOAD_IDENTITY_PROVIDER` の値は、このプロバイダのリソース名です。どの窓口で認証を受けるかを指すもので、パスワードではありません。

| 順 | 場所 | 作業 | 手順 |
|---|---|---|---|
| 1 | 本番のプロジェクト | プールとプロバイダを作る | 3.2 |
| 2 | 開発、ステージング、本番のプロジェクト | サービスアカウントを作り、使える環境を決める | 3.3 |
| 3 | GitHub のリポジトリ | プロバイダのリソース名を登録する | 4 章 |

次の記号を、自分の値に置き換えます。

| 記号 | 内容 |
|---|---|
| `DEV_PROJECT_ID` | 開発用のプロジェクト ID（ステージングと同じプロジェクトでも構いません） |
| `STG_PROJECT_ID` | ステージング用のプロジェクト ID |
| `PROD_PROJECT_ID` | 本番のプロジェクト ID |
| `PROD_PROJECT_NUMBER` | 本番のプロジェクト番号（数字）。`gcloud projects describe PROD_PROJECT_ID --format="value(projectNumber)"` で確認できる |
| `OWNER/REPO` | GitHub のリポジトリ |

### 3.1 Application Integration を使えるようにする

すべてのプロジェクトで、課金を有効にし、コンソールの Application Integration で、同じリージョンをセットアップします。

```sh
gcloud services enable integrations.googleapis.com iamcredentials.googleapis.com --project=DEV_PROJECT_ID
gcloud services enable integrations.googleapis.com iamcredentials.googleapis.com --project=STG_PROJECT_ID
gcloud services enable integrations.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project=PROD_PROJECT_ID
```

### 3.2 Workload Identity のプールとプロバイダを作る

```sh
gcloud iam workload-identity-pools create appint-github --project=PROD_PROJECT_ID --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc appint-deploy --project=PROD_PROJECT_ID --location=global --workload-identity-pool=appint-github --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="google.subject=assertion.sub,attribute.environment=assertion.environment" --attribute-condition="assertion.repository=='OWNER/REPO' && assertion.environment in ['dev','staging','production-approval','production']"
```

指定したリポジトリの、4 つの環境のジョブだけを受け付けます。**この条件は省略しないでください。**

`OWNER/REPO` には、ワークフローを実行するリポジトリを指定します（テンプレートから作った場合は、作ったほうのリポジトリ）。違うと、認証が通りません。

**プールは、このリポジトリ専用にしてください。** 次の 3.3 で `principalSet://` に与える権限は、プロバイダではなく、プール全体に効きます。同じプールに別のリポジトリ用のプロバイダを足すと、属性の割り当て方によっては、そのリポジトリからも本番のサービスアカウントを使えるようになります。`appint-github` がすでにある場合は、別の名前にして、以降のコマンドと変数の値も合わせて変えます。

作ったプロバイダのリソース名は、次のコマンドで表示します。4 章で登録する値です。

```sh
gcloud iam workload-identity-pools providers describe appint-deploy --project=PROD_PROJECT_ID --location=global --workload-identity-pool=appint-github --format="value(name)"
```

### 3.3 サービスアカウントを作り、環境ごとに使えるものを分ける

```sh
gcloud iam service-accounts create appint-dev --project=DEV_PROJECT_ID
gcloud iam service-accounts create appint-staging --project=STG_PROJECT_ID
gcloud iam service-accounts create appint-production --project=PROD_PROJECT_ID

gcloud projects add-iam-policy-binding DEV_PROJECT_ID --member="serviceAccount:appint-dev@DEV_PROJECT_ID.iam.gserviceaccount.com" --role="roles/integrations.integrationEditor"
gcloud projects add-iam-policy-binding STG_PROJECT_ID --member="serviceAccount:appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com" --role="roles/integrations.integrationEditor"
gcloud projects add-iam-policy-binding PROD_PROJECT_ID --member="serviceAccount:appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com" --role="roles/integrations.integrationEditor"

gcloud iam service-accounts add-iam-policy-binding appint-dev@DEV_PROJECT_ID.iam.gserviceaccount.com --project=DEV_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/dev"
gcloud iam service-accounts add-iam-policy-binding appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com --project=STG_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/staging"
gcloud iam service-accounts add-iam-policy-binding appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com --project=PROD_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/production-approval"
gcloud iam service-accounts add-iam-policy-binding appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com --project=PROD_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/production"
```

## 4. GitHub の変数を登録する

ワークフローが読む値は、次のとおりです。

| 名前 | 登録先 | Variables | Secrets | 必要になる場面 |
|---|---|---|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER`、`GCP_REGION` | リポジトリ | ○ | ○ | Google Cloud に接続する |
| `GCP_PROJECT_ID`、`GCP_SERVICE_ACCOUNT` | 環境 | ○ | ○ | Google Cloud に接続する（無料プランの非公開リポジトリを除く） |
| `DEV_GCP_PROJECT_ID`、`DEV_GCP_SERVICE_ACCOUNT`、`STAGING_GCP_PROJECT_ID`、`STAGING_GCP_SERVICE_ACCOUNT`、`PRODUCTION_GCP_PROJECT_ID`、`PRODUCTION_GCP_SERVICE_ACCOUNT` | リポジトリ | ○ | ○ | 無料プランの非公開リポジトリで接続する |
| `MANUAL_APPROVAL` | リポジトリ | ○ | × | 手動実行で承認する（[1.3](#13-手動実行で承認する)） |
| `DRY_RUN` | リポジトリ | ○ | × | 接続を設定した後で、一時的にドライランにする（[2 章](#2-ドライランで流れを試す)） |

**接続先の値（名前に `GCP_` を含むもの）は、Variables と Secrets のどちらか片方に登録します。** 同じ名前が両方にあると、反映するジョブは、接続する前に失敗します。

- **Variables:** 登録した値を画面で確認できます。実行ログにも出ます。
- **Secrets:** 登録した値は画面で確認できません。実行ログでは `***` に置き換わります。

リポジトリの値は **Settings** → **Secrets and variables** → **Actions** で、環境の値は **Settings** → **Environments** → 環境 で登録します。

**`GCP_PROJECT_ID` と `GCP_SERVICE_ACCOUNT` は、リポジトリに登録しないでください。** 環境に値がない場合に、すべての環境で同じ値が使われ、`DEV_`、`STAGING_`、`PRODUCTION_` で始まる値よりも優先されます。

リポジトリの値:

| 名前 | 値 |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/providers/appint-deploy` |
| `GCP_REGION` | リージョン（例: `asia-northeast1`） |

`GCP_WORKLOAD_IDENTITY_PROVIDER` の値は、3.2 の最後のコマンドで表示されるものです。Terraform を使った場合は、`terraform output github_variables` で表示される値を登録します。

環境の値:

| 環境 | `GCP_PROJECT_ID` | `GCP_SERVICE_ACCOUNT` |
|---|---|---|
| `dev` | `DEV_PROJECT_ID` | `appint-dev@DEV_PROJECT_ID.iam.gserviceaccount.com` |
| `staging` | `STG_PROJECT_ID` | `appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com` |
| `production-approval` | `PROD_PROJECT_ID` | `appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com` |
| `production` | `PROD_PROJECT_ID` | `appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com` |

無料プランの非公開リポジトリでは、環境の値を使えません。代わりに、次の名前でリポジトリに登録します。

| 名前 | 値 |
|---|---|
| `DEV_GCP_PROJECT_ID` | `DEV_PROJECT_ID` |
| `DEV_GCP_SERVICE_ACCOUNT` | `appint-dev@DEV_PROJECT_ID.iam.gserviceaccount.com` |
| `STAGING_GCP_PROJECT_ID` | `STG_PROJECT_ID` |
| `STAGING_GCP_SERVICE_ACCOUNT` | `appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com` |
| `PRODUCTION_GCP_PROJECT_ID` | `PROD_PROJECT_ID` |
| `PRODUCTION_GCP_SERVICE_ACCOUNT` | `appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com` |

3 章の認証は、ジョブの OIDC トークンに GitHub の環境名が入ることが前提です。無料プランの非公開リポジトリから、実際の Google Cloud に接続する確認はしていません。

`GCP_WORKLOAD_IDENTITY_PROVIDER` がない間は、ドライランになります。登録すると Google Cloud に接続するようになり、プロジェクト ID やサービスアカウントが足りないジョブは失敗します。**`GCP_WORKLOAD_IDENTITY_PROVIDER` は、ほかの値を登録してから、最後に登録してください。**

### 公開リポジトリで値を伏せる

**Variables に登録した値は、実行ログに出ます。** プロジェクト ID、プロジェクト番号、サービスアカウントのメールアドレスは、認証情報ではありませんが、公開リポジトリでは誰でも読めます。伏せる場合は、Secrets に登録します。ワークフローの書き換えは要りません。どの値を伏せるかは、[8 章](#8-github-の設定と秘匿の一覧)を参照してください。

Secrets に登録しても、次の点に注意します。

- 伏せ字は、登録した値と一致する文字列が対象で、完全には保証されません。最初の実行では、ログを確認してください。漏れても困らないプロジェクトで試すと安全です。
- 認証先を Secrets に登録すると、含まれる本番のプロジェクト番号も伏せます。開発環境とステージングのプロジェクト番号が API のエラーに含まれる場合は、そのまま出ます。
- 統合の JSON と、自動生成する文書は、伏せられません。コネクタを使う統合の JSON には、プロジェクト ID が含まれます。

## 5. 初回の反映

1. `DRY_RUN` を登録している場合は、削除します。
2. **Actions** → **Integrations** → **Run workflow** で、`main` を指定し、`all` にチェックを入れて実行します。
3. `Staging` の後の承認ボタンを押すと、本番への作成と公開まで進みます。手動実行で承認する場合は、2 の実行が承認を兼ねるので、公開まで止まらずに進みます。

## 6. 日常の運用

- **統合を変更する:** JSON を直接編集するか、コンソールで編集して **Download** した JSON で置き換えます。作業用のブランチから `staging` 宛てにプルリクエストを作ると、開発環境で確認できます。確認できたら、`staging` から `main` 宛てのプルリクエストで、ステージングでの確認と承認をします。**リポジトリの JSON を正とします。**
- ダウンロードした JSON には、**メールアドレスや、環境を特定できる値が入ることがあります。** コミットの前に、`name`、`lockHolder`、`lastModifierEmail` を削除してください。
  - 残っていると、フックと Validate で失敗します。ほかの場所のメールアドレスは、警告します（`example.com` などの例示用は除く）。
  - フックを有効にしていないと、Validate で気づいた時点では、すでに push されて公開されています。その場合は、ファイルを直すだけでは履歴に残ります。
- **元に戻す:** すぐ戻すには、コンソールの **Versions** で以前の版を公開します。リポジトリも戻すには、`git revert` をプルリクエストにします。
- **本番の公開をやり直す:** `main` で手動実行します。承認からやり直しになります（手動実行で承認する場合は、この実行が承認を兼ねます）。

## 7. つまずきやすい点

| 症状 | 原因と対処 |
|---|---|
| `Publish` が「承認して作った版がありません」で失敗する | 承認せずにマージしたか、`staging` を経由せずに `main` にマージしたか、承認の後で `main` の同じ統合が変わった。`main` で手動実行する |
| `Dev` や `Staging` が「統合名が 64 文字を超えます」で失敗する | 統合名に、接尾辞（最大 24 文字）と `_API_1` を足した長さの制限。統合名を 34 文字以内にする |
| ステージングに反映されない（`Dev` が動く） | `staging` 以外のブランチのプルリクエストは、開発環境に反映する。ステージングには、`staging` から `main` 宛てのプルリクエストを作る |
| アップロードが 403（`... is currently locked by ...`）で失敗する | コンソールで下書きを開いたままで、編集ロックが残っている。下書きを閉じるか破棄して、再実行する |
| テストケースが `FAILED` になる | API は理由を返さない。コンソールで、下書きのテストケース（`case-1` など）を実行して確認する |
| 承認ボタンが出ずに、先に進んでしまう | `production-approval` に必須レビュアーが設定されていない。無料、Pro、Team の非公開リポジトリでは設定できないので、[手動実行で承認する](#13-手動実行で承認する) |
| ブランチで手動実行しても、ジョブがスキップされる | `MANUAL_APPROVAL` がリポジトリの変数にない。`staging` と `main` 以外のブランチでは、開発環境への反映だけで、承認にはならない |
| ジョブは成功するのに、Google Cloud に何も反映されない | ドライランになっている。`GCP_WORKLOAD_IDENTITY_PROVIDER` が、リポジトリの Variables にも Secrets にもないか、`DRY_RUN` が `true` |
| 「Variables と Secrets の両方に登録されています」で失敗する | 表示された名前を、どちらか片方から削除する |
| 認証のステップか、`GCP_PROJECT_ID` の不足で失敗する | `GCP_WORKLOAD_IDENTITY_PROVIDER` を登録したが、環境ごとの値が足りない。4 章の変数を確認する |

## 8. GitHub の設定と秘匿の一覧

GitHub に登録するものに、漏れるとそのまま悪用される鍵やパスワードはありません。サービスアカウントの鍵やアクセストークンの登録は要りません。秘匿する目的は、公開リポジトリのログから、Google Cloud の構成を知られないようにすることです。**非公開リポジトリでは、すべて Variables で構いません。**

### 登録する値

| 名前 | 要否 | 公開リポジトリでの秘匿 | 理由 |
|---|---|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | 接続するなら必須 | **推奨**（Secrets） | 本番のプロジェクト番号を含む |
| `GCP_PROJECT_ID`（`DEV_`、`STAGING_`、`PRODUCTION_` が付くものを含む） | 接続するなら必須 | **推奨**（Secrets） | Google Cloud の構成が分かる |
| `GCP_SERVICE_ACCOUNT`（同上） | 接続するなら必須 | **推奨**（Secrets） | 権限を持つアカウント名と、プロジェクト ID が分かる |
| `GCP_REGION` | 接続するなら必須 | 不要 | 知られても影響が小さい |
| `MANUAL_APPROVAL` | 手動実行で承認する場合 | 不要 | 動き方の切り替え（Variables のみ） |
| `DRY_RUN` | 任意 | 不要 | 同上 |

Secrets にしても、書き込み権限のある人は、ワークフローを書き換えて値を取り出せます。書き込み権限を渡す相手は絞ってください。

### 値以外の設定

秘匿するものはありません。

| 設定 | 要否 | 場所 |
|---|---|---|
| 環境 4 つ（`dev`、`staging`、`production-approval`、`production`）、`production-approval` の必須レビュアー、`production` の `main` 限定 | 承認ボタンを使うなら必須 | [1.1](#11-環境を作る) |
| `main` のルールセット | 推奨（無料プランの非公開では適用されない） | [1.2](#12-main-を保護する) |
| Secret scanning と push protection | 公開なら推奨 | **Settings** → **Advanced Security** の **Secret Protection** |
| コミットのメールアドレスの非公開 | 公開なら推奨 | 右上のアイコン → **Settings** → **Emails** → **Keep my email addresses private**。手元の Git は、`git config user.email` に noreply のアドレスを設定する |
| フォークからのプルリクエストの実行に承認を求める | 任意（フォークには認証情報が渡らない） | **Settings** → **Actions** → **General** の **Require approval for all external contributors** |

Secret scanning が検出するのは、主に決まった形式の鍵です。自分の push を止める機能（アカウント側）は最初から有効ですが、ほかの人の push も止めるには、リポジトリの push protection を有効にします。

### コミットするファイル

本当の秘密が漏れるとすれば、GitHub の設定ではなく、コミットするファイルからです。

- **統合の JSON と、自動生成する文書:** REST の URL や、ヘッダーに直接書いた API キーは、そのまま公開されます。鍵は認証プロファイルに入れます。
- **E2E の定義と、単体テストの応答の例:** 架空のデータにします。
- **Terraform の定義ファイル:** 接続先やユーザー名は書かず、コミットされない `tfvars` に書きます。

フックと Validate が見つけるのは、メールアドレスと、`name`、`lockHolder`、`lastModifierEmail` だけです。**API キーは検出しません。**

## 参考資料

- [Application Integration: インテグレーションのアップロードとダウンロード](https://docs.cloud.google.com/application-integration/docs/upload-download-integrations)
- [Application Integration REST API](https://docs.cloud.google.com/application-integration/docs/reference/rest)
- [GitHub: Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [google-github-actions/auth](https://github.com/google-github-actions/auth)
