variable "region" {
  description = "Application Integration とコネクタのリージョン。GitHub の変数 GCP_REGION と同じ値になる"
  type        = string
}

variable "github_repository" {
  description = "認証を受け付ける GitHub のリポジトリ(OWNER/REPO)"
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "github_repository は、OWNER/REPO の形で指定してください。"
  }
}

variable "workload_identity_pool_id" {
  description = "このリポジトリ専用の Workload Identity プール。ほかのリポジトリと共用しない"
  type        = string
  default     = "appint-github"
}

variable "environments" {
  description = "staging と production の設定"
  type = map(object({
    project_id = string

    # デプロイ用のサービスアカウントに、roles/integrations.integrationEditor のほかに付けるロール
    extra_deploy_roles = optional(set(string), [])

    # 認証プロファイル。キーがプロファイル名(統合の JSON の authConfigName)
    auth_profiles = optional(map(object({
      type                  = string
      description           = optional(string)
      token_type            = optional(string, "Bearer") # AUTH_TOKEN
      username              = optional(string)           # USERNAME_AND_PASSWORD
      client_id             = optional(string)           # OAUTH2_CLIENT_CREDENTIALS
      token_endpoint        = optional(string)           # OAUTH2_CLIENT_CREDENTIALS
      scope                 = optional(string)           # OAUTH2_CLIENT_CREDENTIALS、SERVICE_ACCOUNT
      service_account_email = optional(string)           # SERVICE_ACCOUNT、OIDC_TOKEN
      audience              = optional(string)           # OIDC_TOKEN
    })), {})

    # コネクタの接続。キーが接続名
    connections = optional(map(object({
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
    })), {})

    # コネクタが実行時に使うサービスアカウントに、プロジェクトで付けるロール(接続先に合わせる)
    connector_roles = optional(set(string), [])
  }))

  validation {
    condition     = length(var.environments) == 2 && contains(keys(var.environments), "staging") && contains(keys(var.environments), "production")
    error_message = "environments には、staging と production の 2 つを指定してください。"
  }

  validation {
    condition     = try(var.environments["staging"].project_id != var.environments["production"].project_id, false)
    error_message = "ステージングと本番は、別のプロジェクトにしてください。"
  }

  # 統合の JSON は両方の環境で同じものを使うので、参照する名前をそろえる。
  validation {
    condition     = try(keys(var.environments["staging"].auth_profiles) == keys(var.environments["production"].auth_profiles), false)
    error_message = "認証プロファイルは、ステージングと本番で同じ名前にそろえてください。"
  }

  validation {
    condition     = try(keys(var.environments["staging"].connections) == keys(var.environments["production"].connections), false)
    error_message = "コネクタの接続は、ステージングと本番で同じ名前にそろえてください。"
  }

  validation {
    condition = alltrue(flatten([
      for environment in values(var.environments) : [
        for profile in values(environment.auth_profiles) :
        contains(["AUTH_TOKEN", "USERNAME_AND_PASSWORD", "OAUTH2_CLIENT_CREDENTIALS", "SERVICE_ACCOUNT", "OIDC_TOKEN"], profile.type)
      ]
    ]))
    error_message = "認証プロファイルの type は、AUTH_TOKEN、USERNAME_AND_PASSWORD、OAUTH2_CLIENT_CREDENTIALS、SERVICE_ACCOUNT、OIDC_TOKEN のどれかです。"
  }

  validation {
    condition = alltrue(flatten([
      for environment in values(var.environments) : [
        for connection in values(environment.connections) :
        connection.auth == null ? true : contains(["USER_PASSWORD", "OAUTH2_CLIENT_CREDENTIALS"], connection.auth.type)
      ]
    ]))
    error_message = "コネクタの auth.type は、USER_PASSWORD か OAUTH2_CLIENT_CREDENTIALS です。"
  }
}

variable "auth_secrets" {
  description = "認証プロファイルの秘密の値(トークン、パスワード、クライアントシークレット)。{ 環境 = { プロファイル名 = 値 } }"
  type        = map(map(string))
  default     = {}
  sensitive   = true
}
