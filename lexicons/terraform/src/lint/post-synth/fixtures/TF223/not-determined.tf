# Written for TF223 (chant #5679).
# TF223: not determined. deletion_protection comes from a variable.

variable "protect" {
  type = bool
}

resource "aws_db_instance" "var" {
  identifier          = "orders"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  deletion_protection = var.protect
}
