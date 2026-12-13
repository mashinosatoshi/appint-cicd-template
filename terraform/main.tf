# ステージングと本番の、それぞれのプロジェクトの準備。
module "environment" {
  source   = "./modules/environment"
  for_each = var.environments

  environment        = each.key
  project_id         = each.value.project_id
  region             = var.region
  extra_deploy_roles = each.value.extra_deploy_roles
  auth_profiles      = each.value.auth_profiles
  auth_secrets       = try(var.auth_secrets[each.key], {})
  connections        = each.value.connections
  connector_roles    = each.value.connector_roles
}

# ---- GitHub Actions の認証(Workload Identity Federation)。プールは本番プロジェクトに置く ----

locals {
  # GitHub の環境ごとに、どちらの環境のサービスアカウントを使えるか。
  github_environments = {
    "staging"             = "staging"
    "production-approval" = "production"
    "production"          = "production"
  }
}

resource "google_project_service" "sts" {
  project            = var.environments["production"].project_id
  service            = "sts.googleapis.com"
  disable_on_destroy = false
}

resource "google_iam_workload_identity_pool" "github" {
  project                   = var.environments["production"].project_id
  workload_identity_pool_id = var.workload_identity_pool_id
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.sts, module.environment]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.environments["production"].project_id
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
  for_each = local.github_environments

  service_account_id = module.environment[each.value].deploy_service_account_name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.environment/${each.key}"
}
