# Written for TF204 (chant #5679).
# TF204: one error. aws_rds_cluster.off sets backup_retention_period = 0.

resource "aws_rds_cluster" "off" {
  cluster_identifier = "off"
  engine             = "aurora-postgresql"
  master_username    = "app"
  manage_master_user_password = true
  backup_retention_period = 0
}
