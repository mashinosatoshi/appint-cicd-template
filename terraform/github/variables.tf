variable "github_repository" {
  description = "認証を受け付ける GitHub のリポジトリ(OWNER/REPO)"
  type        = string

  validation {
    condition     = can(regex("^[A-Za-z0-9-]+/[A-Za-z0-9._-]+$", var.github_repository))
    error_message = "github_repository は、OWNER/REPO の形で指定してください。"
  }
}

variable "dev_project_id" {
  description = "開発環境のプロジェクト。ステージングと同じ場合は、空のままにする(ステージングのサービスアカウントを使う)"
  type        = string
  default     = ""
}

variable "staging_project_id" {
  type = string
}

variable "production_project_id" {
  type = string
}

variable "region" {
  description = "GitHub の変数 GCP_REGION に登録する値。各環境の region と同じにする"
  type        = string
}

variable "workload_identity_pool_id" {
  description = "このリポジトリ専用の Workload Identity プール。ほかのリポジトリと共用しない"
  type        = string
  default     = "appint-github"
}
