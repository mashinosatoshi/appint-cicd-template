# 共通の定義(common/definitions.json)と、統合ごとの定義(integrations/<統合名>.json)を読み、
# 環境ごとの値と合わせて、1 つにまとめる。矛盾があれば、plan を失敗させる。何も作らない。

variable "root" {
  description = "common と integrations があるフォルダ"
  type        = string
}

variable "auth_values" {
  type = any
}

variable "connection_values" {
  type = any
}

variable "auth_secret_names" {
  type = list(string)
}

locals {
  common = jsondecode(file("${var.root}/common/definitions.json"))
  integrations = {
    for file_name in fileset("${var.root}/integrations", "*.json") :
    trimsuffix(file_name, ".json") => jsondecode(file("${var.root}/integrations/${file_name}"))
  }
  documents = concat([local.common], values(local.integrations))

  # ---- まとめる ----

  named_kinds = ["auth_profiles", "connections", "service_accounts"]
  defined = {
    for kind in local.named_kinds :
    kind => merge({}, [for document in local.documents : try(document[kind], {})]...)
  }
  topics = flatten([for document in local.documents : try(document.pubsub_topics, [])])

  auth_profiles = {
    for name, profile in local.defined.auth_profiles :
    name => merge(profile, try(var.auth_values[name], {}))
  }

  connections = {
    for name, connection in local.defined.connections :
    name => merge(
      connection,
      try(var.connection_values[name], {}),
      # 項目をまとめた指定は、定義と値を足し合わせる。
      {
        for key in ["config_strings", "config_ints", "config_bools", "config_secrets", "destinations"] :
        key => merge(try(connection[key], {}), try(var.connection_values[name][key], {}))
      },
      {
        for key in ["auth"] :
        key => merge(try(connection[key], {}), try(var.connection_values[name][key], {}))
        if try(connection[key], null) != null || try(var.connection_values[name][key], null) != null
      },
    )
  }

  # ---- 確認 ----

  kinds              = ["auth_profiles", "connections", "apis", "pubsub_topics", "service_accounts", "deploy_roles"]
  profile_types      = ["AUTH_TOKEN", "USERNAME_AND_PASSWORD", "OAUTH2_CLIENT_CREDENTIALS", "SERVICE_ACCOUNT", "OIDC_TOKEN", "CONSOLE"]
  profile_fields     = ["type", "description", "token_type", "username", "client_id", "token_endpoint", "scope", "service_account", "service_account_email", "audience"]
  connection_fields  = ["connector_provider", "connector", "connector_version", "description", "config_strings", "config_ints", "config_bools", "config_secrets", "auth", "destinations", "connector_roles"]
  auth_fields        = ["type", "username", "password_secret_version", "client_id", "client_secret_version"]
  destination_fields = ["host", "port", "service_attachment"]

  names_by_kind = merge(
    { for kind in local.named_kinds : kind => flatten([for document in local.documents : keys(try(document[kind], {}))]) },
    { pubsub_topics = local.topics },
  )

  errors = concat(
    [for key in setsubtract(keys(local.common), local.kinds) : "common/definitions.json: 知らない項目です: ${key}"],
    flatten([
      for name, document in local.integrations : [
        for key in setsubtract(keys(document), concat(local.kinds, ["uses"])) : "integrations/${name}.json: 知らない項目です: ${key}"
      ]
    ]),
    [
      for kind, names in local.names_by_kind :
      "${kind} の名前が重複しています(共通のものは common に 1 回だけ書きます): ${join(", ", distinct([for n in names : n if length([for m in names : m if m == n]) > 1]))}"
      if length(names) != length(distinct(names))
    ],
    flatten([
      for name, document in local.integrations : [
        for key in setsubtract(keys(try(document.uses, {})), ["auth_profiles", "connections"]) : "integrations/${name}.json の uses: 知らない項目です: ${key}"
      ]
    ]),
    flatten([
      for name, document in local.integrations : [
        for kind in ["auth_profiles", "connections"] : [
          for used in try(document.uses[kind], []) :
          "integrations/${name}.json の uses.${kind} にある ${used} は、common にありません"
          if !contains(keys(try(local.common[kind], {})), used)
        ]
      ]
    ]),

    # 認証プロファイル
    flatten([
      for name, profile in local.auth_profiles : [
        for key in setsubtract(keys(profile), local.profile_fields) : "認証プロファイル ${name}: 知らない項目です: ${key}"
      ]
    ]),
    [
      for name, profile in local.auth_profiles : "認証プロファイル ${name}: type は ${join("、", local.profile_types)} のどれかです"
      if !contains(local.profile_types, try(profile.type, ""))
    ],
    [
      for name, profile in local.auth_profiles : "認証プロファイル ${name}: service_account の ${profile.service_account} は、service_accounts にありません"
      if try(!contains(keys(local.defined.service_accounts), profile.service_account), false)
    ],
    [for name in keys(var.auth_values) : "auth_values の ${name}: type は定義のファイルに書きます" if can(var.auth_values[name].type)],
    [for name in keys(var.auth_values) : "auth_values の ${name} は、定義にない認証プロファイルです" if !contains(keys(local.defined.auth_profiles), name)],
    [for name in var.auth_secret_names : "auth_secrets の ${name} は、定義にない認証プロファイルです" if !contains(keys(local.defined.auth_profiles), name)],

    # コネクタの接続
    [for name in keys(var.connection_values) : "connection_values の ${name} は、定義にない接続です" if !contains(keys(local.defined.connections), name)],
    flatten([
      for name, connection in local.connections : [
        for key in ["connector_provider", "connector", "connector_version"] : "接続 ${name}: ${key} がありません"
        if !contains(keys(connection), key)
      ]
    ]),
    flatten([
      for name, connection in local.connections : [
        for key in setsubtract(keys(connection), local.connection_fields) : "接続 ${name}: 知らない項目です: ${key}"
      ]
    ]),
    flatten([
      for name, connection in local.connections : [
        for key in setsubtract(keys(try(connection.auth, {})), local.auth_fields) : "接続 ${name} の auth: 知らない項目です: ${key}"
      ]
    ]),
    [
      for name, connection in local.connections : "接続 ${name}: auth.type は USER_PASSWORD か OAUTH2_CLIENT_CREDENTIALS です"
      if can(connection.auth) && !contains(["USER_PASSWORD", "OAUTH2_CLIENT_CREDENTIALS"], try(connection.auth.type, ""))
    ],
    flatten([
      for name, connection in local.connections : [
        for destination_key, destination in connection.destinations : [
          for key in setsubtract(keys(destination), local.destination_fields) : "接続 ${name} の destinations.${destination_key}: 知らない項目です: ${key}"
        ]
      ]
    ]),

    # サービスアカウント
    flatten([
      for name, account in local.defined.service_accounts : [
        for key in setsubtract(keys(account), ["roles", "description"]) : "サービスアカウント ${name}: 知らない項目です: ${key}"
      ]
    ]),
  )
}

output "result" {
  value = {
    auth_profiles    = local.auth_profiles
    connections      = local.connections
    service_accounts = local.defined.service_accounts
    pubsub_topics    = distinct(local.topics)
    apis             = distinct(flatten([for document in local.documents : try(document.apis, [])]))
    deploy_roles     = distinct(flatten([for document in local.documents : try(document.deploy_roles, [])]))
  }

  precondition {
    condition     = length(local.errors) == 0
    error_message = join("\n", concat(["定義に誤りがあります。"], local.errors))
  }
}
