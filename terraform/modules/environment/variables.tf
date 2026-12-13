variable "environment" {
  type = string
}

variable "project_id" {
  type = string
}

variable "region" {
  type = string
}

variable "extra_deploy_roles" {
  type = set(string)
}

# 型と説明は、呼び出し元の variables.tf の environments を参照。
variable "auth_profiles" {
  type = map(any)
}

variable "auth_secrets" {
  type      = map(string)
  sensitive = true
}

variable "connections" {
  type = map(any)
}

variable "connector_roles" {
  type = set(string)
}
