# Written for TF204 (chant #5679).
# TF204: silent. A retention of 7 days, and an unset retention (the provider default is 1 day).

resource "aws_rds_cluster" "week" {
  cluster_identifier = "week"
  engine             = "aurora-postgresql"
  master_username    = "app"
  manage_master_user_password = true
  backup_retention_period = 7
}

resource "aws_rds_cluster" "unset" {
  cluster_identifier = "unset"
  engine             = "aurora-postgresql"
  master_username    = "app"
  manage_master_user_password = true
}
