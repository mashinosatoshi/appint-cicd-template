# 認証プロファイル。利用者の同意が必要な OAuth(authorization code)は扱わない。
# 定義では type を CONSOLE にして、名前だけを管理し、コンソールで作る。

resource "google_integrations_auth_config" "this" {
  for_each = { for name, profile in var.definitions.auth_profiles : name => profile if profile.type != "CONSOLE" }

  project      = var.project_id
  location     = var.region
  display_name = each.key
  description  = each.value.description
  visibility   = "CLIENT_VISIBLE" # 作った人以外(デプロイするサービスアカウントなど)からも使えるようにする

  decrypted_credential {
    credential_type = each.value.type

    dynamic "auth_token" {
      for_each = each.value.type == "AUTH_TOKEN" ? [each.value] : []
      content {
        type  = auth_token.value.token_type
        token = lookup(var.auth_secrets, each.key, null)
      }
    }

    dynamic "username_and_password" {
      for_each = each.value.type == "USERNAME_AND_PASSWORD" ? [each.value] : []
      content {
        username = username_and_password.value.username
        password = lookup(var.auth_secrets, each.key, null)
      }
    }

    dynamic "oauth2_client_credentials" {
      for_each = each.value.type == "OAUTH2_CLIENT_CREDENTIALS" ? [each.value] : []
      content {
        client_id      = oauth2_client_credentials.value.client_id
        client_secret  = lookup(var.auth_secrets, each.key, null)
        token_endpoint = oauth2_client_credentials.value.token_endpoint
        scope          = oauth2_client_credentials.value.scope
      }
    }

    dynamic "service_account_credentials" {
      for_each = each.value.type == "SERVICE_ACCOUNT" ? [each.value] : []
      content {
        service_account = try(google_service_account.declared[service_account_credentials.value.service_account].email, service_account_credentials.value.service_account_email)
        scope           = service_account_credentials.value.scope
      }
    }

    dynamic "oidc_token" {
      for_each = each.value.type == "OIDC_TOKEN" ? [each.value] : []
      content {
        service_account_email = try(google_service_account.declared[oidc_token.value.service_account].email, oidc_token.value.service_account_email)
        audience              = oidc_token.value.audience
      }
    }
  }

  depends_on = [google_integrations_client.this]

  lifecycle {
    # プロバイダは、取り込み(import)のときにリージョンを読み取らない。無視しないと、作り直し(削除)になる。
    ignore_changes = [location]

    precondition {
      condition = (
        !contains(["AUTH_TOKEN", "USERNAME_AND_PASSWORD", "OAUTH2_CLIENT_CREDENTIALS"], each.value.type)
        || nonsensitive(contains(keys(var.auth_secrets), each.key))
      )
      error_message = "認証プロファイル ${each.key} の秘密の値が、auth_secrets の ${var.environment} にありません。"
    }
  }
}
