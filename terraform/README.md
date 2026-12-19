# Terraform で Google Cloud を準備する

[設定手順](../docs/setup.md)の Google Cloud の準備と、統合が使う認証プロファイル、コネクタ、トリガーの準備を、環境ごとに行います。Terraform を使うかは任意です。

> 模擬プロバイダと偽の API での確認までで、実際のプロジェクトへの `apply` はまだ確認していません。最初は、`plan` の内容をよく確認してください。

## 構成

| パス | 内容 | コミット |
|---|---|---|
| `common/definitions.json` | 複数の統合で使うものの定義 | する |
| `integrations/<統合名>.json` | その統合だけが使うものの定義と、使う共通部品の名前 | する |
| `envs/dev/`、`envs/staging/`、`envs/production/` | 環境ごとの実行場所。状態も環境ごとに分ける | `.tf` はする |
| `envs/<環境>/terraform.tfvars`、`secrets.auto.tfvars` | その環境の値と、秘密の値 | しない |
| `github/` | GitHub Actions の認証。本番プロジェクトに 1 回作る | `.tf` はする |
| `modules/` | 上から呼び出す部品 | する |

**定義には名前と種類を書き、プロジェクト ID や接続先などの環境ごとの値は `terraform.tfvars` に書きます。** 定義は環境（開発、ステージング、本番）で共通なので、名前は自然にそろいます。

開発環境がステージングと同じプロジェクトの場合は、`envs/dev` を使わず、`github/` の `dev_project_id` を空にします（開発環境の GitHub Actions は、ステージングのサービスアカウントを使います）。

## 作るもの

| 内容 | dev | staging | production | github |
|---|---|---|---|---|
| 必要な API の有効化 | ○ | ○ | ○ | STS（本番） |
| Application Integration のリージョンの有効化 | ○ | ○ | ○ | |
| 定義で指定した、認証プロファイル、接続、サービスアカウント、Pub/Sub のトピック | ○ | ○ | ○ | |
| デプロイ用のサービスアカウント（`appint-dev`、`appint-staging`、`appint-production`）とロール | ○ | ○ | ○ | |
| Workload Identity のプール、プロバイダ、GitHub の環境ごとの権限 | | | | ○ |

## 作らないもの（手作業が残るもの）

- プロジェクトの作成と、課金の有効化
- 利用者の同意が必要な OAuth（authorization code。Gmail などの利用者のデータを読むもの）の認証プロファイル。コンソールで作る
- GitHub の環境、変数、ルールセット（[設定手順](../docs/setup.md)の 1 章と 4 章）
- Secret Manager のシークレット（コネクタが参照する値）
- VPC-SC、Private Service Connect のサービス側、BigQuery のテーブルなど、上の表にないリソース
- コネクタの認証方式は、`USER_PASSWORD` と `OAUTH2_CLIENT_CREDENTIALS` だけに対応

## 前提

- Terraform 1.5 以上と gcloud
- ステージングと本番の、**別々のプロジェクト**（課金を有効にしておく）。開発環境は、ステージングと同じプロジェクトでも、別のプロジェクトでもよい
- 実行する人に、対象のプロジェクトのオーナーか、それに相当する権限

環境ごとに 1 回だけ、次を手で実行します。状態を保存するバケットは、環境ごとのプロジェクトに作ります。同じバケットにまとめると、開発する人が本番の状態（秘密の値を含む）を読めることになります。

```sh
gcloud auth application-default login
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com --project=PROJECT_ID
gcloud storage buckets create gs://STATE_BUCKET --project=PROJECT_ID --location=asia-northeast1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update gs://STATE_BUCKET --versioning
```

## 手順

開発環境で作って確かめてから、ステージング、本番の順に反映します。`apply` は、そのフォルダの環境だけを変更します。

1. 環境のフォルダで、値のファイルを作り、値を書き換えます。

   ```sh
   cd terraform/envs/dev
   cp terraform.tfvars.example terraform.tfvars
   ```

2. 初期化して、内容を確認してから反映します。

   ```sh
   terraform init -backend-config="bucket=STATE_BUCKET"
   terraform plan
   terraform apply
   ```

3. `envs/staging`、`envs/production` でも、同じようにします。開発環境をステージングと別のプロジェクトにする場合は、最初の `envs/dev` が、その作業です。
4. 開発（使う場合）、ステージング、本番の `apply` の後に、GitHub の認証を作ります。状態は、本番のバケットに保存します。

   ```sh
   cd terraform/github
   cp terraform.tfvars.example terraform.tfvars
   terraform init -backend-config="bucket=PROD_STATE_BUCKET"
   terraform apply
   terraform output github_variables
   ```

5. 出力された値を、GitHub の変数に登録します（[設定手順](../docs/setup.md)の 4 章）。

新しい認証プロファイルやコネクタを使う統合は、**反映する環境に、先に `apply` します。** 開発環境はプルリクエストの作成時、ステージングは `staging` から `main` 宛てのプルリクエストの作成時、本番は承認時に使うので、それぞれの前に済ませます。Terraform は、GitHub Actions では実行されません。

うまくいかない場合:

- API を有効にした直後は、反映待ちで失敗することがあります。少し待って、もう一度 `apply` します。
- quota project に関するエラーは、`gcloud auth application-default set-quota-project PROJECT_ID` を実行してから、やり直します。
- `service-…@gcp-sa-integrations.iam.gserviceaccount.com` がないというエラーは、`gcloud beta services identity create --service=integrations.googleapis.com --project=PROJECT_ID` を実行してから、やり直します。

## 定義の書き方

どちらのファイルにも、同じ項目を書けます。`uses` は、統合ごとのファイルだけです。

| 項目 | 内容 |
|---|---|
| `auth_profiles` | 認証プロファイル。キーが名前（統合の JSON の `authConfigName`） |
| `connections` | コネクタの接続。キーが接続名 |
| `service_accounts` | トリガーや実行に使うサービスアカウント。キーがアカウント ID（6〜30 文字の英小文字、数字、ハイフン）。`roles` はプロジェクトに付ける |
| `pubsub_topics` | Pub/Sub のトピック名の一覧 |
| `apis` | 追加で有効にする API の一覧 |
| `deploy_roles` | デプロイ用のサービスアカウントに追加するロール |
| `uses` | その統合が使う、共通の `auth_profiles` と `connections` の名前 |

同じ名前を 2 か所に書くと、`plan` が失敗します。2 つ以上の統合で使うものは、`common` に移します。定義するものがない統合は、ファイルを作りません。

`common/definitions.json` の例:

```json
{
  "auth_profiles": {
    "erp-token": { "type": "AUTH_TOKEN" },
    "gmail-oauth": { "type": "CONSOLE" }
  },
  "connections": {
    "event-bus": {
      "connector_provider": "gcp",
      "connector": "pubsub",
      "connector_version": 1,
      "connector_roles": ["roles/pubsub.publisher"]
    }
  }
}
```

`integrations/order-sync.json` の例（リポジトリに `integrations/order-sync.json` という統合があること）:

```json
{
  "uses": { "auth_profiles": ["erp-token"], "connections": ["event-bus"] },
  "pubsub_topics": ["order-created"],
  "service_accounts": {
    "order-sync-trigger": { "roles": ["roles/integrations.integrationInvoker"] }
  }
}
```

環境の値（`envs/staging/terraform.tfvars`）の例:

```hcl
project_id = "STG_PROJECT_ID"
region     = "asia-northeast1"

connection_values = {
  "event-bus" = {
    config_strings = { project_id = "STG_PROJECT_ID", topic_id = "example-topic" }
  }
}
```

秘密の値（`envs/staging/secrets.auto.tfvars`）の例:

```hcl
auth_secrets = { "erp-token" = "..." }
```

### 認証プロファイル

- `type` は定義に書きます。`AUTH_TOKEN`、`USERNAME_AND_PASSWORD`、`OAUTH2_CLIENT_CREDENTIALS`、`SERVICE_ACCOUNT`、`OIDC_TOKEN`、`CONSOLE` のどれかです。
- `CONSOLE` は、コンソールで作るものです。Terraform は作らず、名前だけを管理します。
- ほかの項目（`client_id`、`token_endpoint`、`scope`、`username`、`service_account_email`、`audience`、`token_type`、`description`）は、定義か、値の `auth_values` に書きます。両方にある場合は、値を使います。
- `SERVICE_ACCOUNT` と `OIDC_TOKEN` は、`service_account` に `service_accounts` の名前を書くと、メールアドレスを環境ごとに書かずに済みます。

### コネクタの接続

- `connector_provider`、`connector`、`connector_version`、`auth.type` は定義に、接続先の値は `connection_values` に書きます。
- `config_strings`、`config_ints`、`config_bools`、`config_secrets`、`destinations`、`auth` は、定義と値を足し合わせます。
- 秘密の値は、先に Secret Manager に登録して、バージョン名（`projects/…/secrets/…/versions/…`）を指定します。
- `config_strings` のキーなどは、コネクタごとに違います。各コネクタのドキュメントを確認してください。
- コネクタを使う統合の公開が権限の不足で失敗する場合は、`deploy_roles` に `roles/connectors.viewer` などを追加します。

### トリガー

| トリガー | 定義に書くもの | 公開時に Application Integration が作るもの |
|---|---|---|
| Pub/Sub | `pubsub_topics` と、`roles/integrations.integrationInvoker` を持つ `service_accounts` | サブスクリプション |
| Cloud Scheduler | `apis` に `cloudscheduler.googleapis.com`、`roles/integrations.integrationInvoker` を持つ `service_accounts` | Cloud Scheduler のジョブ |

Pub/Sub のトピックを定義すると、Application Integration のサービスエージェントに必要な権限も付けます。

## CI の確認

`Validate` ジョブは、統合の JSON が使う認証プロファイルと接続が定義されているかを確認します（`node scripts/check-terraform-refs.mjs`）。Google Cloud には接続しません。

- 共通のものを使う場合は、その統合のファイルの `uses` にも書きます。
- 定義が 1 つもない場合は、警告だけにします。
- 実行時に決まる接続（`$変数$`）は、確認できません。
- 値の過不足と、定義の書き方の誤りは、`plan` で確認します。CI では `plan` を実行しません。

## すでに手で作ってある場合

同じ名前のものがあると `apply` が失敗します。先に定義と値を書き、環境のフォルダに `imports.tf`（コミットしません）を作り、取り込むものを指定します。

```hcl
import {
  to = module.environment.google_integrations_client.this
  id = "projects/PROJECT_ID/locations/asia-northeast1/clients"
}

# 認証プロファイル: 「プロジェクト ID」と「リソース名」を空白で区切る
import {
  to = module.environment.google_integrations_auth_config.this["erp-token"]
  id = "PROJECT_ID projects/PROJECT_NUMBER/locations/asia-northeast1/authConfigs/AUTH_CONFIG_ID"
}

import {
  to = module.environment.google_integration_connectors_connection.this["event-bus"]
  id = "projects/PROJECT_ID/locations/asia-northeast1/connections/event-bus"
}

# デプロイ用のサービスアカウント(dev、staging、production)
import {
  to = module.environment.google_service_account.deploy[0]
  id = "projects/PROJECT_ID/serviceAccounts/appint-staging@PROJECT_ID.iam.gserviceaccount.com"
}
```

認証プロファイルのリソース名は、次で調べられます。

```sh
curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" "https://asia-northeast1-integrations.googleapis.com/v1/projects/PROJECT_ID/locations/asia-northeast1/authConfigs?fields=authConfigs(name,displayName)"
```

`plan` で、取り込むものが `must be replaced` になっていないことと、最後の行が `0 to destroy` であることを確認してから、`apply` します。

- 秘密の値は、自分で `secrets.auto.tfvars` に書きます。コンソールの値と違うと、上書きされる可能性があります。
- 接続に、定義にない設定（ログ、ノード数など）がある場合は、差分が出ます。残すには、モジュールへの項目の追加が必要です。
- GitHub の認証を手で作ってある場合は、`github/imports.tf` に、`google_iam_workload_identity_pool.github` と `google_iam_workload_identity_pool_provider.github` を指定します。
- このコードで扱わないリソースは、`import` を書いて `terraform plan -generate-config-out=generated.tf` を実行すると、コードの下書きを作れます。

## 注意

- **状態には、認証プロファイルの秘密の値が平文で入ります。** 状態のバケットは、読める人を絞ってください。`terraform.tfvars`、`secrets.auto.tfvars`、`imports.tf`、状態のファイルは、コミットしません（`.gitignore` 済み）。
- **GitHub Actions からは実行しません。** IAM を変更できる権限を Actions に渡すと、承認前のプルリクエストのコードが、その権限を使えるようになるためです。
- コネクタの接続は、作っている間は料金がかかります。
- Application Integration のリージョンの有効化は、`terraform destroy` で削除できないようにしています。
- 定義を消すと、次の `apply` で、そのリソースが削除されます。`plan` の `destroy` を確認してください。
