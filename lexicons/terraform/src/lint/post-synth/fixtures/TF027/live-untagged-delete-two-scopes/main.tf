terraform {
  required_version = ">= 1.5.0"
  live {
    estate = "fixture-estate"
    policy {
      undeclared_untagged = "delete"
      scope {
      }
      scope {
        services = ["ec2"]
      }
    }
  }
}
resource "null_resource" "first" {}
