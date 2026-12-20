# Written for TF412 (chant #5679).
# TF412: silent. Every log type is logged for every member.

resource "google_folder_iam_audit_config" "all" {
  folder  = "folders/1234"
  service = "allServices"

  audit_log_config {
    log_type = "DATA_READ"
  }

  audit_log_config {
    log_type = "DATA_WRITE"
  }
}
