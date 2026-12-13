# 1 つの環境(プロジェクト)の準備: API、Application Integration のリージョン、デプロイ用のサービスアカウント。

locals {
  uses_connectors = length(var.definitions.connections) > 0
  uses_pubsub     = length(var.definitions.pubsub_topics) > 0

  apis = setunion(
    [
      "cloudresourcemanager.googleapis.com",
      "iam.googleapis.com",
      "iamcredentials.googleapis.com",
      "integrations.googleapis.com",
    ],
    local.uses_connectors ? ["connectors.googleapis.com", "secretmanager.googleapis.com"] : [],
    local.uses_pubsub ? ["pubsub.googleapis.com"] : [],
    var.definitions.apis,
  )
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
  count = var.create_deploy_account ? 1 : 0

  project      = var.project_id
  account_id   = "appint-${var.environment}"
  display_name = "Application Integration deploy (${var.environment})"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "deploy" {
  for_each = var.create_deploy_account ? setunion(["roles/integrations.integrationEditor"], var.definitions.deploy_roles) : toset([])

  project = var.project_id
  role    = each.value
  member  = google_service_account.deploy[0].member
}
