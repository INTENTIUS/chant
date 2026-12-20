# Written for TF411 (chant #5679).
# TF411: not determined. The spec has no rules, and whether it inherits comes
# from a variable.

variable "inherit" {
  type = bool
}

resource "google_org_policy_policy" "policy" {
  name   = "projects/demo/policies/gcp.resourceLocations"
  parent = "projects/demo"

  spec {
    inherit_from_parent = var.inherit
  }
}
