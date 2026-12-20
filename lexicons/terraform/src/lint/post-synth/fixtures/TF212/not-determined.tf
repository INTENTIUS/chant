# Written for TF212 (chant #5679).
# TF212: not determined, twice. aws_ecs_task_definition.local takes its containers from a
# local; aws_ecs_task_definition.flag takes privileged from a variable.

variable "privileged" {
  type = bool
}

locals {
  containers = [{ name = "web", image = "public.ecr.aws/nginx/nginx:1.27" }]
}

resource "aws_ecs_task_definition" "local" {
  family                = "local"
  container_definitions = jsonencode(local.containers)
}

resource "aws_ecs_task_definition" "flag" {
  family = "flag"
  container_definitions = jsonencode([
    {
      name       = "web"
      image      = "public.ecr.aws/nginx/nginx:1.27"
      privileged = var.privileged
    }
  ])
}
