terraform {
  required_version = ">= 1.5"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 8.0"
    }
  }

  # 状態は、手元に置かず、アクセスを絞った GCS バケットに保存する。
  # バケット名は、初期化のときに渡す: terraform init -backend-config="bucket=<バケット名>"
  backend "gcs" {
    prefix = "appint-cicd/github"
  }
}
