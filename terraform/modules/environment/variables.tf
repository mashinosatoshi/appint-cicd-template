variable "environment" {
  type = string
}

variable "create_deploy_account" {
  description = "CI が反映に使うサービスアカウントを作るか"
  type        = bool
  default     = true
}

variable "project_id" {
  type = string
}

variable "region" {
  type = string
}

variable "definitions" {
  description = "modules/definitions の result。項目の説明は terraform/README.md を参照"
  type = object({
    auth_profiles = map(object({
      type                  = string
      description           = optional(string)
      token_type            = optional(string, "Bearer") # AUTH_TOKEN
      username              = optional(string)           # USERNAME_AND_PASSWORD
      client_id             = optional(string)           # OAUTH2_CLIENT_CREDENTIALS
      token_endpoint        = optional(string)           # OAUTH2_CLIENT_CREDENTIALS
      scope                 = optional(string)           # OAUTH2_CLIENT_CREDENTIALS、SERVICE_ACCOUNT
      service_account       = optional(string)           # SERVICE_ACCOUNT、OIDC_TOKEN(service_accounts の名前)
      service_account_email = optional(string)           # SERVICE_ACCOUNT、OIDC_TOKEN
      audience              = optional(string)           # OIDC_TOKEN
    }))
    connections = map(object({
      connector_provider = string # 例: gcp
      connector          = string # 例: pubsub
      connector_version  = number
      description        = optional(string)
      config_strings     = optional(map(string), {})
      config_ints        = optional(map(number), {})
      config_bools       = optional(map(bool), {})
      config_secrets     = optional(map(string), {}) # 値は Secret Manager のバージョン名
      auth = optional(object({
        type                    = string # USER_PASSWORD か OAUTH2_CLIENT_CREDENTIALS
        username                = optional(string)
        password_secret_version = optional(string)
        client_id               = optional(string)
        client_secret_version   = optional(string)
      }))
      destinations = optional(map(object({
        host               = optional(string)
        port               = optional(number)
        service_attachment = optional(string)
      })), {})
      connector_roles = optional(set(string), [])
    }))
    service_accounts = map(object({
      description = optional(string)
      roles       = optional(set(string), [])
    }))
    pubsub_topics = set(string)
    apis          = set(string)
    deploy_roles  = set(string)
  })
}

variable "auth_secrets" {
  type      = map(string)
  sensitive = true
}
