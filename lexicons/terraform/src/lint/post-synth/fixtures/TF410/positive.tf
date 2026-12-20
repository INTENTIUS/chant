# Written for TF410 (chant #5679).
# TF410: one error. The policy's only rule turns the constraint off, with no condition.

resource "google_org_policy_policy" "off" {
  name   = "projects/demo/policies/iam.disableServiceAccountKeyCreation"
  parent = "projects/demo"

  spec {
    rules {
      enforce = "FALSE"
    }
  }
}
