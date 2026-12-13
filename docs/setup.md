# 設定と運用の手順

## 全体

GitHub の 3 つの環境（Environments）で、認証できる範囲を分けます。

| GitHub の環境 | 使うジョブ | 保護 | Google Cloud |
|---|---|---|---|
| `staging` | Staging | なし | ステージング用プロジェクト |
| `production-approval` | Production draft | **必須レビュアー（承認ボタン）** | 本番プロジェクト |
| `production` | Publish | デプロイできるブランチを `main` に限定 | 本番プロジェクト |

ステージングと本番は、**別のプロジェクト**にします。1 つのプロジェクトでも動きますが（ステージングは `-stg` の名前になります）、承認前のプルリクエストのコードが、本番の統合も操作できるようになります。

## 1. GitHub の設定

**無料プランで承認の流れを使うには、リポジトリを公開（Public）にします。** 無料プランの非公開リポジトリでは、`production-approval` の必須レビュアー（承認ボタン）を設定できず、ルールセットも適用されません。必須レビュアーは、GitHub Pro と Team でも公開リポジトリでしか使えません。非公開のまま承認の流れを使うには、GitHub Enterprise が必要です。

公開の切り替えは、**Settings** → **General** → **Danger Zone** → **Change repository visibility** です。公開すると、コード、コミット履歴、実行ログを誰でも読めます。切り替える前に、業務の統合や社内の情報が含まれていないことを確認してください。

### 1.1 環境を作る

**Settings** → **Environments** で、上の表の 3 つを作ります。

- `production-approval`: **Required reviewers** に承認する人を追加します。1 人で運用する場合は、**Prevent self-review** を無効のままにします。
- `production`: **Deployment branches and tags** で **Selected branches and tags** を選び、`main` を追加します。

> **環境を作り忘れないでください。** ワークフローが存在しない環境を参照すると、保護のない環境が自動で作られ、承認なしで進みます。

### 1.2 `main` を保護する

**Settings** → **Rulesets** → **Rulesets** で、**New ruleset** → **New branch ruleset** を選びます（画面によっては、左のメニューが **Rules** → **Rulesets** です）。次のように設定して、**Create** を押します。

| 項目 | 設定 |
|---|---|
| **Ruleset Name** | 任意（例: `protect-main`） |
| **Enforcement status** | **Active**（**Disabled** のままだと適用されません） |
| **Target branches** | **Add target** → **Include default branch** |

**Branch rules** では、最初から入っているチェックを残して、次を追加します。

- **Require a pull request before merging**: 1 人で運用する場合は、**Required approvals** を `0` のままにします（自分のプルリクエストは承認できないため）。
- **Require status checks to pass**: **Add checks** にチェック名を入力して、`Validate`、`Plan`、`Staging`、`Production draft` を追加します。**Require branches to be up to date before merging** にもチェックを入れます。

`Production draft` が承認待ちの間は、マージできません。

スキップされたジョブは、必須チェックを満たします。次のプルリクエストは、承認ボタンなしでマージできます。

- `integrations/*.json` を追加も変更もしないもの（`Staging` と `Production draft` がスキップされる）
- フォークからのもの（`Plan` 以降がすべてスキップされる）。統合を変えていた場合は、マージ後の `Publish` が失敗し、本番には公開されません。

どちらの場合も、マージした `scripts/` やワークフローは、その後の `main` の実行で本番の権限を使います。内容を読んでからマージしてください。複数人で運用する場合は、`.github/CODEOWNERS` で `.github/`、`.githooks/`、`scripts/` の担当者を決め、ルールセットの **Require review from Code Owners** を有効にします。

## 2. ドライランで流れを試す

Google Cloud を用意する前に、承認の流れだけを試せます。

1. **Settings** → **Secrets and variables** → **Actions** → **Variables** で、`DRY_RUN` に `true` を登録します。
2. 統合の JSON を変更して、プルリクエストを作ります。
3. `Staging` の後、`Production draft` が承認待ちになります。**Review deployments** から承認します。
4. マージすると、`Publish` が動きます。

ドライランでは Google Cloud に接続せず、対象の統合を表示するだけです。**本番の運用を始める前に、`DRY_RUN` を削除してください。**

## 3. Google Cloud の準備

この章の作業は、[Terraform](../terraform/README.md) でもできます。Terraform を使う場合は、この章の代わりに、そちらの手順を実行します。

次の記号を、自分の値に置き換えます。

| 記号 | 内容 |
|---|---|
| `STG_PROJECT_ID` | ステージング用のプロジェクト ID |
| `PROD_PROJECT_ID` | 本番のプロジェクト ID |
| `PROD_PROJECT_NUMBER` | 本番のプロジェクト番号（数字） |
| `OWNER/REPO` | GitHub のリポジトリ |

### 3.1 Application Integration を使えるようにする

両方のプロジェクトで、課金を有効にし、コンソールの Application Integration で、同じリージョンをセットアップします。

```sh
gcloud services enable integrations.googleapis.com iamcredentials.googleapis.com --project=STG_PROJECT_ID
gcloud services enable integrations.googleapis.com iamcredentials.googleapis.com sts.googleapis.com --project=PROD_PROJECT_ID
```

### 3.2 Workload Identity のプールとプロバイダを作る

```sh
gcloud iam workload-identity-pools create appint-github --project=PROD_PROJECT_ID --location=global --display-name="GitHub Actions"
gcloud iam workload-identity-pools providers create-oidc appint-deploy --project=PROD_PROJECT_ID --location=global --workload-identity-pool=appint-github --issuer-uri="https://token.actions.githubusercontent.com" --attribute-mapping="google.subject=assertion.sub,attribute.environment=assertion.environment" --attribute-condition="assertion.repository=='OWNER/REPO' && assertion.environment in ['staging','production-approval','production']"
```

指定したリポジトリの、3 つの環境のジョブだけを受け付けます。**この条件は省略しないでください。**

**プールは、このリポジトリ専用にしてください。** 次の 3.3 で `principalSet://` に与える権限は、プロバイダではなく、プール全体に効きます。同じプールに別のリポジトリ用のプロバイダを足すと、属性の割り当て方によっては、そのリポジトリからも本番のサービスアカウントを使えるようになります。`appint-github` がすでにある場合は、別の名前にして、以降のコマンドと変数の値も合わせて変えます。

### 3.3 サービスアカウントを作り、環境ごとに使えるものを分ける

```sh
gcloud iam service-accounts create appint-staging --project=STG_PROJECT_ID
gcloud iam service-accounts create appint-production --project=PROD_PROJECT_ID

gcloud projects add-iam-policy-binding STG_PROJECT_ID --member="serviceAccount:appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com" --role="roles/integrations.integrationEditor"
gcloud projects add-iam-policy-binding PROD_PROJECT_ID --member="serviceAccount:appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com" --role="roles/integrations.integrationEditor"

gcloud iam service-accounts add-iam-policy-binding appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com --project=STG_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/staging"
gcloud iam service-accounts add-iam-policy-binding appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com --project=PROD_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/production-approval"
gcloud iam service-accounts add-iam-policy-binding appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com --project=PROD_PROJECT_ID --role="roles/iam.workloadIdentityUser" --member="principalSet://iam.googleapis.com/projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/attribute.environment/production"
```

## 4. GitHub の変数を登録する

リポジトリの変数（**Settings** → **Secrets and variables** → **Actions** → **Variables**）:

| 名前 | 値 |
|---|---|
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `projects/PROD_PROJECT_NUMBER/locations/global/workloadIdentityPools/appint-github/providers/appint-deploy` |
| `GCP_REGION` | リージョン（例: `asia-northeast1`） |

環境の変数（**Settings** → **Environments** → 環境 → **Environment variables**）:

| 環境 | `GCP_PROJECT_ID` | `GCP_SERVICE_ACCOUNT` |
|---|---|---|
| `staging` | `STG_PROJECT_ID` | `appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com` |
| `production-approval` | `PROD_PROJECT_ID` | `appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com` |
| `production` | `PROD_PROJECT_ID` | `appint-production@PROD_PROJECT_ID.iam.gserviceaccount.com` |

`GCP_WORKLOAD_IDENTITY_PROVIDER` も `DRY_RUN` もない間は、反映するジョブはすべてスキップされます。

**公開リポジトリでは、ここで登録した値が実行ログに出ます。** プロジェクト ID、プロジェクト番号（`GCP_WORKLOAD_IDENTITY_PROVIDER` の一部）、サービスアカウントのメールアドレスは、認証情報ではありませんが、誰でも読めるようになります。伏せたい場合は、シークレットに登録して、ワークフローの `vars.` を `secrets.` に書き換えます。ただし、`Plan` の `if` ではシークレットを参照できないため、そこで見ている `GCP_WORKLOAD_IDENTITY_PROVIDER` は、設定済みかを表す別の変数に置き換えてください。

## 5. 初回の反映

1. `DRY_RUN` を削除します。
2. **Actions** → **Integrations** → **Run workflow** で、`main` を指定し、`all` にチェックを入れて実行します。
3. `Staging` の後の承認ボタンを押すと、本番への作成と公開まで進みます。

## 6. 日常の運用

- **統合を変更する:** JSON を直接編集するか、コンソールで編集して **Download** した JSON で置き換え、プルリクエストを作ります。**リポジトリの JSON を正とします。**
- ダウンロードした JSON には、**メールアドレスや、環境を特定できる値が入ることがあります。** コミットの前に、`name`、`lockHolder`、`lastModifierEmail` を削除してください。
  - 残っていると、フックと Validate で失敗します。ほかの場所のメールアドレスは、警告します（`example.com` などの例示用は除く）。
  - フックを有効にしていないと、Validate で気づいた時点では、すでに push されて公開されています。その場合は、ファイルを直すだけでは履歴に残ります。
- **元に戻す:** すぐ戻すには、コンソールの **Versions** で以前の版を公開します。リポジトリも戻すには、`git revert` をプルリクエストにします。
- **本番の公開をやり直す:** `main` で手動実行します。承認からやり直しになります。

## 7. つまずきやすい点

| 症状 | 原因と対処 |
|---|---|
| `Publish` が「承認して作った版がありません」で失敗する | 承認せずにマージしたか、承認の後で `main` の同じ統合が変わった。`main` で手動実行する |
| アップロードが 403（`... is currently locked by ...`）で失敗する | コンソールで下書きを開いたままで、編集ロックが残っている。下書きを閉じるか破棄して、再実行する |
| テストケースが `FAILED` になる | API は理由を返さない。コンソールで、下書きのテストケース（`case-1` など）を実行して確認する |
| 承認ボタンが出ずに、先に進んでしまう | `production-approval` に必須レビュアーが設定されていない。無料プランの非公開リポジトリでは設定できない（[1 章](#1-github-の設定)） |

## 参考資料

- [Application Integration: インテグレーションのアップロードとダウンロード](https://docs.cloud.google.com/application-integration/docs/upload-download-integrations)
- [Application Integration REST API](https://docs.cloud.google.com/application-integration/docs/reference/rest)
- [GitHub: Deployments and environments](https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments)
- [google-github-actions/auth](https://github.com/google-github-actions/auth)
