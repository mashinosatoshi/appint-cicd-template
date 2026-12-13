output "github_variables" {
  description = "GitHub に登録する変数。repository はリポジトリの変数、ほかは各環境の変数"
  value = merge(
    {
      repository = {
        GCP_WORKLOAD_IDENTITY_PROVIDER = google_iam_workload_identity_pool_provider.github.name
        GCP_REGION                     = var.region
      }
    },
    {
      for github_environment, environment in local.github_environments : github_environment => {
        GCP_PROJECT_ID      = var.environments[environment].project_id
        GCP_SERVICE_ACCOUNT = module.environment[environment].deploy_service_account_email
      }
    },
  )
}
