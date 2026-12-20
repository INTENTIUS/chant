# Written for TF224 (chant #5679).
# TF224: not determined. The one attachment takes its policy_id from a variable, so it may
# name this policy.

variable "policy_id" {
  type = string
}

resource "aws_organizations_policy" "deny_leave" {
  name    = "deny-leave"
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Deny", Action = "organizations:LeaveOrganization", Resource = "*" }]
  })
}

resource "aws_organizations_policy_attachment" "root" {
  policy_id = var.policy_id
  target_id = "r-a1b2"
}
