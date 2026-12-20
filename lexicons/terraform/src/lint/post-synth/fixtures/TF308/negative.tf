# Written for TF308 (chant #5679).
# TF308: silent. One assignment leaves enforce at its default, one sets it to true.

resource "azurerm_resource_group_policy_assignment" "default" {
  name                 = "allowed-locations"
  resource_group_id    = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/app"
  policy_definition_id = "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c"
}

resource "azurerm_management_group_policy_assignment" "on" {
  name                 = "allowed-locations"
  management_group_id  = "/providers/Microsoft.Management/managementGroups/root"
  policy_definition_id = "/providers/Microsoft.Authorization/policyDefinitions/e56962a6-4747-49cd-b67b-bf8b01975c4c"
  enforce              = true
}
