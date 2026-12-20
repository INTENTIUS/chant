# Written for TF412 (chant #5679).
# TF412: not determined. The exemptions come from a variable.

variable "exempt" {
  type = list(string)
}

resource "google_organization_iam_audit_config" "all" {
  org_id  = "1234"
  service = "allServices"

  audit_log_config {
    log_type         = "DATA_READ"
    exempted_members = var.exempt
  }
}
