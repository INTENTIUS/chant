# Written for TF410 (chant #5679).
# TF410: silent. An enforced constraint with a tag-scoped exception, a list
# constraint, and a dry-run spec that turns the constraint off.

resource "google_org_policy_policy" "enforced" {
  name   = "projects/demo/policies/iam.disableServiceAccountKeyCreation"
  parent = "projects/demo"

  spec {
    rules {
      enforce = "TRUE"
    }

    rules {
      enforce = "FALSE"

      condition {
        expression = "resource.matchTag('123/env', 'sandbox')"
      }
    }
  }
}

resource "google_org_policy_policy" "locations" {
  name   = "projects/demo/policies/gcp.resourceLocations"
  parent = "projects/demo"

  spec {
    rules {
      values {
        allowed_values = ["in:eu-locations"]
      }
    }
  }
}

resource "google_org_policy_policy" "trial" {
  name   = "projects/demo/policies/compute.requireOsLogin"
  parent = "projects/demo"

  dry_run_spec {
    rules {
      enforce = "FALSE"
    }
  }
}
