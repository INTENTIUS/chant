# Written for TF220 (chant #5679).
# TF220: not determined. The containers come from templatefile().

resource "aws_ecs_task_definition" "templated" {
  family                = "templated"
  container_definitions = templatefile("${path.module}/containers.json", { image = "public.ecr.aws/nginx/nginx:1.27" })
}
