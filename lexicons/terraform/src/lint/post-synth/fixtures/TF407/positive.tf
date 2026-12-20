# Written for TF407 (chant #5679).
# TF407: six warnings, one per public grant: an IAM member, an IAM binding, a
# policy built by jsonencode, a google_iam_policy document, a bucket ACL entry
# and a BigQuery dataset access block.

resource "google_cloud_run_v2_service_iam_member" "invoker" {
  name   = "web"
  role   = "roles/run.invoker"
  member = "allUsers"
}

resource "google_storage_bucket_iam_binding" "readers" {
  bucket  = "site"
  role    = "roles/storage.objectViewer"
  members = ["group:team@example.com", "allAuthenticatedUsers"]
}

resource "google_pubsub_topic_iam_policy" "inline" {
  topic = "events"
  policy_data = jsonencode({
    bindings = [{
      role    = "roles/pubsub.subscriber"
      members = ["allUsers"]
    }]
  })
}

data "google_iam_policy" "doc" {
  binding {
    role    = "roles/viewer"
    members = ["allAuthenticatedUsers"]
  }
}

resource "google_storage_bucket_acl" "acl" {
  bucket      = "site"
  role_entity = ["OWNER:user-ops@example.com", "READER:allUsers"]
}

resource "google_bigquery_dataset" "shared" {
  dataset_id = "shared"

  access {
    role          = "READER"
    special_group = "allAuthenticatedUsers"
  }
}
