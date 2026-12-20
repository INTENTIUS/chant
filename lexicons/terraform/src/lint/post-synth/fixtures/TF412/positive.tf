# Written for TF412 (chant #5679).
# TF412: one error. The project config exempts a service account from data-read logs.

resource "google_project_iam_audit_config" "all" {
  project = "demo"
  service = "allServices"

  audit_log_config {
    log_type = "ADMIN_READ"
  }

  audit_log_config {
    log_type         = "DATA_READ"
    exempted_members = ["serviceAccount:batch@demo.iam.gserviceaccount.com"]
  }
}
