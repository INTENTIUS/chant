# Written for TF212 (chant #5679).
# TF212: silent. No container runs privileged; the heredoc is read as JSON.

resource "aws_ecs_task_definition" "app" {
  family = "app"
  container_definitions = jsonencode([
    {
      name      = "web"
      image     = var.image
      essential = true
    }
  ])
}

resource "aws_ecs_task_definition" "heredoc" {
  family                = "heredoc"
  container_definitions = <<-JSON
    [{"name": "web", "image": "public.ecr.aws/nginx/nginx:1.27", "privileged": false}]
  JSON
}

variable "image" {
  type = string
}
