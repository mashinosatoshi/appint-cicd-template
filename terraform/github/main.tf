# GitHub Actions の認証(Workload Identity Federation)。プールは本番プロジェクトに置く。
# ステージングと本番を apply して、デプロイ用のサービスアカウントができた後に、実行する。

provider "google" {}

locals {
  # GitHub の環境ごとに、どちらのサービスアカウントを使えるか。
  accounts = {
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
  # 指定したリポジトリの、3 つの環境のジョブだけを受け付ける。
  attribute_condition = "assertion.repository=='${var.github_repository}' && assertion.environment in ['staging','production-approval','production']"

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
