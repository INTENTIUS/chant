# Written for TF411 (chant #5679).
# TF411: two warnings. One policy has an empty spec; the other has no spec at all.

resource "google_org_policy_policy" "empty" {
  name   = "projects/demo/policies/compute.requireOsLogin"
  parent = "projects/demo"

  spec {}
}

resource "google_org_policy_policy" "bare" {
  name   = "projects/demo/policies/compute.skipDefaultNetworkCreation"
  parent = "projects/demo"
}
