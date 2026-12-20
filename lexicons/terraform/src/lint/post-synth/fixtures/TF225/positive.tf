# Written for TF225 (chant #5679).
# TF225: one error. The instance sets backup_retention_period = 0.

resource "aws_db_instance" "off" {
  identifier              = "orders"
  engine                  = "postgres"
  instance_class          = "db.t3.micro"
  allocated_storage       = 20
  backup_retention_period = 0
}
