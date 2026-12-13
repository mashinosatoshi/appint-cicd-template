# create_deploy_account が false の環境では、null になる。
output "deploy_service_account_email" {
  value = one(google_service_account.deploy[*].email)
}
