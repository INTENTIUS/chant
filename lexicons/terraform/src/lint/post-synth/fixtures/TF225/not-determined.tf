# Written for TF225 (chant #5679).
# TF225: not determined. backup_retention_period comes from a variable.

variable "retention" {
  type = number
}

resource "aws_db_instance" "var" {
  identifier              = "orders"
  engine                  = "postgres"
  instance_class          = "db.t3.micro"
  allocated_storage       = 20
  backup_retention_period = var.retention
}
