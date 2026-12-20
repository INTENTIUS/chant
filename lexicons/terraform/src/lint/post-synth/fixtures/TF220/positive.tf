# Written for TF220 (chant #5679).
# TF220: one warning. Container sidecar has no logConfiguration; container web has one.

resource "aws_ecs_task_definition" "app" {
  family = "app"
  container_definitions = jsonencode([
    {
      name      = "web"
      image     = "public.ecr.aws/nginx/nginx:1.27"
      essential = true
      logConfiguration = {
        logDriver = "awslogs"
        options = {
          awslogs-group         = "/ecs/app"
          awslogs-region        = "us-east-1"
          awslogs-stream-prefix = "app"
        }
      }
    },
    {
      name      = "sidecar"
      image     = "public.ecr.aws/example/sidecar:1.0"
      essential = false
    }
  ])
}
