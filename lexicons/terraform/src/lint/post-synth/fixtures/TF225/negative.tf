# Written for TF225 (chant #5679).
# TF225: silent. A 7-day retention; an unset retention (RDS keeps 1 day); a read replica,
# whose backups follow its source.

resource "aws_db_instance" "week" {
  identifier              = "orders"
  engine                  = "postgres"
  instance_class          = "db.t3.micro"
  allocated_storage       = 20
  backup_retention_period = 7
}

resource "aws_db_instance" "unset" {
  identifier        = "reports"
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
}

resource "aws_db_instance" "replica" {
  identifier              = "orders-replica"
  instance_class          = "db.t3.micro"
  replicate_source_db     = aws_db_instance.week.identifier
  backup_retention_period = 0
}
