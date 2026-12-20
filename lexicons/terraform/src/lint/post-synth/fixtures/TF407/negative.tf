# Written for TF407 (chant #5679).
# TF407: silent. Every grant names a principal, a computed service account or
# a document declared in this module, and google_project_iam_member_remove
# removes a member rather than granting one.

resource "google_service_account" "app" {
  account_id = "app"
}

resource "google_project_iam_member" "app" {
  project = "demo"
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.app.email}"
}

resource "google_storage_bucket_iam_member" "sa" {
  bucket = "site"
  role   = "roles/storage.objectViewer"
  member = google_service_account.app.member
}

resource "google_storage_bucket_iam_binding" "team" {
  bucket  = "site"
  role    = "roles/storage.objectViewer"
  members = ["group:team@example.com"]
}

data "google_iam_policy" "doc" {
  binding {
    role    = "roles/viewer"
    members = ["user:ops@example.com"]
  }
}

resource "google_project_iam_policy" "project" {
  project     = "demo"
  policy_data = data.google_iam_policy.doc.policy_data
}

resource "google_storage_bucket_acl" "acl" {
  bucket      = "site"
  role_entity = ["OWNER:user-ops@example.com", "READER:group-team@example.com"]
}

resource "google_storage_bucket_access_control" "owner" {
  bucket = "site"
  role   = "OWNER"
  entity = "user-ops@example.com"
}

resource "google_project_iam_member_remove" "drop" {
  project = "demo"
  role    = "roles/viewer"
  member  = "allUsers"
}
