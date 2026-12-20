# Written for TF410 (chant #5679).
# TF410: not determined. enforce comes from a variable.

variable "enforce" {
  type = string
}

resource "google_org_policy_policy" "policy" {
  name   = "projects/demo/policies/iam.disableServiceAccountKeyCreation"
  parent = "projects/demo"

  spec {
    rules {
      enforce = var.enforce
    }
  }
}
