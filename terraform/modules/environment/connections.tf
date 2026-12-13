# Integration Connectors の接続と、実行時に使うサービスアカウント。接続がなければ、何も作らない。

locals {
  # コネクタが実行時に使うサービスアカウントに付けるロール。全部の接続の指定を合わせる。
  connector_roles = toset(flatten([for connection in values(var.definitions.connections) : tolist(connection.connector_roles)]))

  # 接続が参照する Secret Manager のバージョン名から、シークレット名を取り出す。
  secret_ids = toset([
    for version in flatten([
      for connection in values(var.definitions.connections) : concat(
        values(connection.config_secrets),
        compact([
          try(connection.auth.password_secret_version, null),
          try(connection.auth.client_secret_version, null),
        ]),
      )
    ]) : regex("^(projects/[^/]+/secrets/[^/]+)/versions/[^/]+$", version)[0]
  ])

  secret_grants = {
    for pair in setproduct(local.secret_ids, ["roles/secretmanager.secretAccessor", "roles/secretmanager.viewer"]) :
    "${pair[0]} ${pair[1]}" => { secret_id = pair[0], role = pair[1] }
  }
}

resource "google_service_account" "connector" {
  count = local.uses_connectors ? 1 : 0

  project      = var.project_id
  account_id   = "appint-connector"
  display_name = "Integration Connectors runtime"

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "connector" {
  for_each = local.connector_roles

  project = var.project_id
  role    = each.value
  member  = google_service_account.connector[0].member
}

resource "google_secret_manager_secret_iam_member" "connector" {
  for_each = local.secret_grants

  secret_id = each.value.secret_id
  role      = each.value.role
  member    = google_service_account.connector[0].member

  depends_on = [google_project_service.apis]
}

resource "google_integration_connectors_connection" "this" {
  for_each = var.definitions.connections

  project           = var.project_id
  location          = var.region
  name              = each.key
  description       = each.value.description
  connector_version = "projects/${var.project_id}/locations/global/providers/${each.value.connector_provider}/connectors/${each.value.connector}/versions/${each.value.connector_version}"
  service_account   = google_service_account.connector[0].email

  dynamic "config_variable" {
    for_each = each.value.config_strings
    content {
      key          = config_variable.key
      string_value = config_variable.value
    }
  }

  dynamic "config_variable" {
    for_each = each.value.config_ints
    content {
      key           = config_variable.key
      integer_value = config_variable.value
    }
  }

  dynamic "config_variable" {
    for_each = each.value.config_bools
    content {
      key           = config_variable.key
      boolean_value = config_variable.value
    }
  }

  dynamic "config_variable" {
    for_each = each.value.config_secrets
    content {
      key = config_variable.key
      secret_value {
        secret_version = config_variable.value
      }
    }
  }

  dynamic "auth_config" {
    for_each = each.value.auth == null ? [] : [each.value.auth]
    content {
      auth_type = auth_config.value.type

      dynamic "user_password" {
        for_each = auth_config.value.type == "USER_PASSWORD" ? [auth_config.value] : []
        content {
          username = user_password.value.username
          password {
            secret_version = user_password.value.password_secret_version
          }
        }
      }

      dynamic "oauth2_client_credentials" {
        for_each = auth_config.value.type == "OAUTH2_CLIENT_CREDENTIALS" ? [auth_config.value] : []
        content {
          client_id = oauth2_client_credentials.value.client_id
          client_secret {
            secret_version = oauth2_client_credentials.value.client_secret_version
          }
        }
      }
    }
  }

  dynamic "destination_config" {
    for_each = each.value.destinations
    content {
      key = destination_config.key
      destination {
        host               = destination_config.value.host
        port               = destination_config.value.port
        service_attachment = destination_config.value.service_attachment
      }
    }
  }

  depends_on = [
    google_project_service.apis,
    google_project_iam_member.connector,
    google_secret_manager_secret_iam_member.connector,
  ]
}
