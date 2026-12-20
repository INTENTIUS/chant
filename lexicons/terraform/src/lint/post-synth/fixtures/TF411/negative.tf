# Written for TF411 (chant #5679).
# TF411: silent. A policy with rules, one that inherits, one that resets, and one
# that carries only a dry-run spec.

resource "google_org_policy_policy" "rules" {
  name   = "projects/demo/policies/compute.requireOsLogin"
  parent = "projects/demo"

  spec {
    rules {
      enforce = "TRUE"
    }
  }
}

resource "google_org_policy_policy" "inherits" {
  name   = "projects/demo/policies/gcp.resourceLocations"
  parent = "projects/demo"

  spec {
    inherit_from_parent = true
  }
}

resource "google_org_policy_policy" "reset" {
  name   = "projects/demo/policies/compute.vmExternalIpAccess"
  parent = "projects/demo"

  spec {
    reset = true
  }
}

resource "google_org_policy_policy" "trial" {
  name   = "projects/demo/policies/compute.skipDefaultNetworkCreation"
  parent = "projects/demo"

  dry_run_spec {
    rules {
      enforce = "TRUE"
    }
  }
}
