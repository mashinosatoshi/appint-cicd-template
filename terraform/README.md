# Terraform で Google Cloud を準備する

[設定手順](../docs/setup.md)の Google Cloud の準備と、統合が使う認証プロファイル、コネクタを、ステージングと本番の両方に作ります。Terraform を使うかは任意です。

> 模擬プロバイダでの確認までで、実際のプロジェクトへの `apply` はまだ確認していません。最初は、`plan` の内容をよく確認してください。

## 作るもの

| 内容 | 対象 |
|---|---|
| 必要な API の有効化 | 両方 |
| Application Integration のリージョンの有効化 | 両方 |
| デプロイ用のサービスアカウント（`appint-staging`、`appint-production`）とロール | 両方 |
| Workload Identity のプール、プロバイダ、GitHub の環境ごとの権限 | 本番 |
| 認証プロファイル（指定した場合） | 両方 |
| コネクタの接続と、実行用のサービスアカウント（指定した場合） | 両方 |

## 作らないもの（手作業が残るもの）

- プロジェクトの作成と、課金の有効化
- 利用者の同意が必要な OAuth（authorization code。Gmail などの利用者のデータを読むもの）の認証プロファイル。コンソールで作る
- GitHub の環境、変数、ルールセット（[設定手順](../docs/setup.md)の 1 章と 4 章）
- Secret Manager のシークレット（コネクタが参照する値）
- Pub/Sub のトピック、Cloud Scheduler、VPC-SC、Private Service Connect のサービス側など、統合ごとに必要なほかのリソース
- 上の表にないコネクタの認証方式（`USER_PASSWORD` と `OAUTH2_CLIENT_CREDENTIALS` だけに対応）

## 前提

- Terraform 1.5 以上と gcloud
- ステージングと本番の、**別々のプロジェクト**（課金を有効にしておく）
- 実行する人に、両方のプロジェクトのオーナーか、それに相当する権限

最初の 1 回だけ、次を手で実行します。状態を保存するバケットは、本番プロジェクトに作る例です。

```sh
gcloud auth application-default login
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com --project=STG_PROJECT_ID
gcloud services enable serviceusage.googleapis.com cloudresourcemanager.googleapis.com --project=PROD_PROJECT_ID
gcloud storage buckets create gs://STATE_BUCKET --project=PROD_PROJECT_ID --location=asia-northeast1 --uniform-bucket-level-access --public-access-prevention
gcloud storage buckets update gs://STATE_BUCKET --versioning
```

## 手順

1. 変数のファイルを作り、値を書き換えます。

   ```sh
   cd terraform
   cp terraform.tfvars.example terraform.tfvars
   ```

2. 初期化して、内容を確認してから反映します。

   ```sh
   terraform init -backend-config="bucket=STATE_BUCKET"
   terraform plan
   terraform apply
   ```

   - API を有効にした直後は、反映待ちで失敗することがあります。少し待って、もう一度 `apply` します。
   - quota project に関するエラーが出る場合は、`gcloud auth application-default set-quota-project PROD_PROJECT_ID` を実行してから、やり直します。

3. 出力された `github_variables` の値を、GitHub の変数に登録します（[設定手順](../docs/setup.md)の 4 章）。

   ```sh
   terraform output github_variables
   ```

## 認証プロファイルとコネクタ

`terraform.tfvars` の `auth_profiles` と `connections` に書きます。記入例は [terraform.tfvars.example](terraform.tfvars.example) にあります。

- **名前（キー）は、ステージングと本番で同じにします。** 違うと、`plan` が失敗します。接続先などの値は、環境ごとに変えられます。
- 認証プロファイルの名前は、統合の JSON の `authConfigName` と一致させます。
- 認証プロファイルの秘密の値は、`secrets.auto.tfvars` の `auth_secrets` に書きます。
- コネクタの秘密の値は、先に Secret Manager に登録して、バージョン名（`projects/…/secrets/…/versions/…`）を指定します。
- コネクタの接続先に必要なロールは、`connector_roles` に指定します。
- サービスアカウントを使う認証プロファイル（`SERVICE_ACCOUNT`、`OIDC_TOKEN`）は、そのアカウントへの権限の付与が、別に必要になることがあります。
- コネクタを使う統合の公開が権限の不足で失敗する場合は、`extra_deploy_roles` に `roles/connectors.viewer` などを追加します。
- コネクタの指定の項目（`config_strings` のキーなど）は、コネクタごとに違います。各コネクタのドキュメントを確認してください。

## すでに手で作ってある場合

同じ名前のものがあると `apply` が失敗します。`terraform` フォルダに `imports.tf` を作り、取り込むものを書いてから `plan` します。

```hcl
import {
  to = module.environment["staging"].google_integrations_client.this
  id = "projects/STG_PROJECT_ID/locations/asia-northeast1/clients"
}

import {
  to = module.environment["staging"].google_service_account.deploy
  id = "projects/STG_PROJECT_ID/serviceAccounts/appint-staging@STG_PROJECT_ID.iam.gserviceaccount.com"
}

import {
  to = google_iam_workload_identity_pool.github
  id = "projects/PROD_PROJECT_ID/locations/global/workloadIdentityPools/appint-github"
}

import {
  to = google_iam_workload_identity_pool_provider.github
  id = "projects/PROD_PROJECT_ID/locations/global/workloadIdentityPools/appint-github/providers/appint-deploy"
}
```

認証プロファイルと接続も、同じ方法で取り込めます。ID の形式は、[Google プロバイダのドキュメント](https://registry.terraform.io/providers/hashicorp/google/latest/docs)を参照してください。

## 注意

- **状態には、認証プロファイルの秘密の値が平文で入ります。** 状態のバケットは、読める人を絞ってください。`terraform.tfvars`、`secrets.auto.tfvars`、状態のファイルは、コミットしません（`.gitignore` 済み）。
- **GitHub Actions からは実行しません。** IAM を変更できる権限を Actions に渡すと、承認前のプルリクエストのコードが、その権限を使えるようになるためです。
- コネクタの接続は、作っている間は料金がかかります。
- Application Integration のリージョンの有効化は、`terraform destroy` で削除できないようにしています。
