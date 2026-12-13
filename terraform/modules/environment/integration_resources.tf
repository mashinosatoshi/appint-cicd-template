# 定義で指定した、サービスアカウントと Pub/Sub のトピック。
# トリガーのサブスクリプションと Cloud Scheduler のジョブは、Application Integration が公開時に作るので、ここでは作らない。

locals {
  service_account_roles = merge({}, [
    for name, account in var.definitions.service_accounts : {
      for role in account.roles : "${name} ${role}" => { name = name, role = role }
    }
  ]...)

  # Application Integration のサービスエージェント。Pub/Sub トリガーを使う場合にだけ参照する。
  integrations_agent = local.uses_pubsub ? "serviceAccount:service-${data.google_project.this[0].number}@gcp-sa-integrations.iam.gserviceaccount.com" : null
}

resource "google_service_account" "declared" {
  for_each = var.definitions.service_accounts

  project      = var.project_id
  account_id   = each.key
  display_name = each.key
  description  = each.value.description

  depends_on = [google_project_service.apis]
}

resource "google_project_iam_member" "declared" {
  for_each = local.service_account_roles

  project = var.project_id
  role    = each.value.role
  member  = google_service_account.declared[each.value.name].member
}

# このサービスアカウントを使う統合を、CI が公開できるようにする。
resource "google_service_account_iam_member" "deploy_act_as" {
  for_each = { for name, account in var.definitions.service_accounts : name => account if var.create_deploy_account }

  service_account_id = google_service_account.declared[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.deploy[0].member
}

resource "google_pubsub_topic" "this" {
  for_each = var.definitions.pubsub_topics

  project = var.project_id
  name    = each.value

  depends_on = [google_project_service.apis]
}

data "google_project" "this" {
  count = local.uses_pubsub ? 1 : 0

  project_id = var.project_id
}

# Pub/Sub トリガーの公開で、サブスクリプションを作るための権限。
resource "google_project_iam_member" "integrations_agent_pubsub" {
  count = local.uses_pubsub ? 1 : 0

  project = var.project_id
  role    = "roles/pubsub.editor"
  member  = local.integrations_agent

  depends_on = [google_integrations_client.this]
}

resource "google_service_account_iam_member" "integrations_agent_act_as" {
  for_each = { for name, account in var.definitions.service_accounts : name => account if local.uses_pubsub }

  service_account_id = google_service_account.declared[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = local.integrations_agent

  depends_on = [google_integrations_client.this]
}
