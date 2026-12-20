# Written for TF308 (chant #5679).
# TF308: one error. The assignment sets enforce = false.

resource "azurerm_subscription_policy_assignment" "audit_only" {
  name                 = "allowed-locations"
  subscription_id      = "/subscriptions/00000000-0000-0000-0000-000000000000"
  policy_definition_id = "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c"
  enforce              = false
}
