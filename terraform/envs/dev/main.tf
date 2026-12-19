# 開発環境。定義は ../../common と ../../integrations(コミットする)、値は terraform.tfvars(コミットしない)。

provider "google" {}

module "definitions" {
  source = "../../modules/definitions"

  root              = "${path.module}/../.."
  auth_values       = var.auth_values
  connection_values = var.connection_values
  auth_secret_names = nonsensitive(keys(var.auth_secrets))
}

module "environment" {
  source = "../../modules/environment"

  environment           = "dev"
  create_deploy_account = true # プルリクエストの CI が、開発環境に反映する
  project_id            = var.project_id
  region                = var.region
  definitions           = module.definitions.result
  auth_secrets          = var.auth_secrets
}
