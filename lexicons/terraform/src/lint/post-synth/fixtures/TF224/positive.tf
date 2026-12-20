# Written for TF224 (chant #5679).
# TF224: one error. The service control policy deny_leave has no attachment; the tag policy
# tags is not a service control policy.

resource "aws_organizations_policy" "deny_leave" {
  name    = "deny-leave"
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Deny", Action = "organizations:LeaveOrganization", Resource = "*" }]
  })
}

resource "aws_organizations_policy" "tags" {
  name    = "tags"
  type    = "TAG_POLICY"
  content = jsonencode({ tags = {} })
}
