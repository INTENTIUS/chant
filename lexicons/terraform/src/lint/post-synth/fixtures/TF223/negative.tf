# Written for TF223 (chant #5679).
# TF223: silent. Deletion protection on both.

resource "aws_db_instance" "on" {
  identifier          = "orders"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  deletion_protection = true
}

resource "aws_rds_cluster" "on" {
  cluster_identifier  = "orders"
  engine              = "aurora-postgresql"
  deletion_protection = true
}
