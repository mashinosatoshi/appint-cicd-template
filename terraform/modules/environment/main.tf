# 1 つの環境(プロジェクト)の準備: API、Application Integration のリージョン、デプロイ用のサービスアカウント。

locals {
  uses_connectors = length(var.connections) > 0

  apis = toset(concat(
    [
      "cloudresourcemanager.googleapis.com",
      "iam.googleapis.com",
      "iamcredentials.googleapis.com",
      "integrations.googleapis.com",
    ],
    local.uses_connectors ? ["connectors.googleapis.com", "secretmanager.googleapis.com"] : [],
  ))
}

resource "google_project_service" "apis" {
  for_each = local.apis

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}

# コンソールで行う、リージョンの初回セットアップに当たる。
resource "google_integrations_client" "this" {
  project  = var.project_id
  location = var.region

  depends_on = [google_project_service.apis]

  # 削除するとリージョンの統合が失われるため、terraform destroy では消せないようにする。
  lifecycle {
    prevent_destroy = true
  }
}

resource "google_service_account" "deploy" {
  project      = var.project_id
  account_id   = "appint-${var.environment}"
  display_name = "Application Integration deploy (${var.environment})"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "deploy" {
  for_each = setunion(["roles/integrations.integrationEditor"], var.extra_deploy_roles)

  project = var.project_id
  role    = each.value
  member  = google_service_account.deploy.member
}
