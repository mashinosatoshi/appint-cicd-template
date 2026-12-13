variable "project_id" {
  type = string
}

variable "region" {
  description = "Application Integration とコネクタのリージョン"
  type        = string
}

variable "auth_values" {
  description = "認証プロファイルの、この環境の値。{ 名前 = { client_id = ... } }"
  type        = any
  default     = {}
}

variable "connection_values" {
  description = "コネクタの接続の、この環境の値。{ 名前 = { config_strings = ... } }"
  type        = any
  default     = {}
}

variable "auth_secrets" {
  description = "認証プロファイルの秘密の値(トークン、パスワード、クライアントシークレット)。{ 名前 = 値 }"
  type        = map(string)
  default     = {}
  sensitive   = true
}
