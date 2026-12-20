# Written for TF224 (chant #5679).
# TF224: silent. The policy is attached to the organization root.

resource "aws_organizations_policy" "deny_leave" {
  name    = "deny-leave"
  type    = "SERVICE_CONTROL_POLICY"
  content = jsonencode({
    Version = "2012-10-17"
    Statement = [{ Effect = "Deny", Action = "organizations:LeaveOrganization", Resource = "*" }]
  })
}

resource "aws_organizations_policy_attachment" "root" {
  policy_id = aws_organizations_policy.deny_leave.id
  target_id = "r-a1b2"
}
