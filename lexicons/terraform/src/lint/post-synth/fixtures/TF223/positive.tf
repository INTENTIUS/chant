# Written for TF223 (chant #5679).
# TF223: two warnings. aws_db_instance.unset leaves deletion_protection at its default, false;
# aws_rds_cluster.off sets false.

resource "aws_db_instance" "unset" {
  identifier        = "orders"
  engine            = "postgres"
  instance_class    = "db.t3.micro"
  allocated_storage = 20
}

resource "aws_rds_cluster" "off" {
  cluster_identifier  = "orders"
  engine              = "aurora-postgresql"
  deletion_protection = false
}
