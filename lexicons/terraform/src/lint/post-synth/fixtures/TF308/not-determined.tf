# Written for TF308 (chant #5679).
# TF308: not determined. enforce comes from a variable.

variable "enforce" {
  type = bool
}

resource "azurerm_resource_policy_assignment" "assignment" {
  name                 = "allowed-locations"
  resource_id          = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app/providers/Microsoft.Storage/storageAccounts/data"
  policy_definition_id = "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c"
  enforce              = var.enforce
}
