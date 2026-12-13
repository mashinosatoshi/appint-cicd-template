output "deploy_service_account_email" {
  value = google_service_account.deploy.email
}

# IAM のバインディングで使う、projects/…/serviceAccounts/… の形の名前。
output "deploy_service_account_name" {
  value = google_service_account.deploy.name
}
