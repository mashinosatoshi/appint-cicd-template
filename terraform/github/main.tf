# GitHub Actions の認証(Workload Identity Federation)。プールは本番プロジェクトに置く。
# 開発、ステージング、本番を apply して、デプロイ用のサービスアカウントができた後に、実行する。

provider "google" {}

locals {
  # 開発環境がステージングと同じプロジェクトなら、ステージングのサービスアカウントを使う。
  separate_dev   = var.dev_project_id != ""
  dev_project_id = local.separate_dev ? var.dev_project_id : var.staging_project_id
  dev_account_id = local.separate_dev ? "appint-dev" : "appint-staging"

  # GitHub の環境ごとに、どのサービスアカウントを使えるか。
  accounts = {
    "dev"                 = { project_id = local.dev_project_id, email = "${local.dev_account_id}@${local.dev_project_id}.iam.gserviceaccount.com" }
    "staging"             = { project_id = var.staging_project_id, email = "appint-staging@${var.staging_project_id}.iam.gserviceaccount.com" }
    "production-approval" = { project_id = var.production_project_id, email = "appint-production@${var.production_project_id}.iam.gserviceaccount.com" }
    "production"          = { project_id = var.production_project_id, email = "appint-production@${var.production_project_id}.iam.gserviceaccount.com" }
  }
}

resource "google_project_service" "sts" {
  project            = var.production_project_id
  service            = "sts.googleapis.com"
  disable_on_destroy = false
}

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.production_project_id
  workload_identity_pool_id = var.workload_identity_pool_id
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.sts]

  lifecycle {
    precondition {
      condition     = var.staging_project_id != var.production_project_id
      error_message = "ステージングと本番は、別のプロジェクトにしてください。"
    }
    precondition {
      condition     = local.dev_project_id != var.production_project_id
      error_message = "開発環境と本番は、別のプロジェクトにしてください。"
    }
  }
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.production_project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "appint-deploy"

  attribute_mapping = {
    "google.subject"        = "assertion.sub"
    "attribute.environment" = "assertion.environment"
  }
  # 指定したリポジトリの、4 つの環境のジョブだけを受け付ける。
  attribute_condition = "assertion.repository=='${var.github_repository}' && assertion.environment in ['dev','staging','production-approval','production']"

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account_iam_member" "github" {
  for_each = local.accounts

  service_account_id = "projects/${each.value.project_id}/serviceAccounts/${each.value.email}"
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.environment/${each.key}"
}
