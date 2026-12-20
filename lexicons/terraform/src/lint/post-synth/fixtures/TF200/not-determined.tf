# Written for TF200 (chant #5679).
# TF200: not determined. publicly_accessible comes from a variable.

variable "public" {
  type = bool
}

resource "aws_db_instance" "db" {
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  publicly_accessible = var.public
}
