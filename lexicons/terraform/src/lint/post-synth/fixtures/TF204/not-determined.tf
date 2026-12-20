# Written for TF204 (chant #5679).
# TF204: not determined. The retention comes from a variable.

variable "retention" {
  type = number
}

resource "aws_rds_cluster" "var" {
  cluster_identifier = "var"
  engine             = "aurora-postgresql"
  master_username    = "app"
  manage_master_user_password = true
  backup_retention_period = var.retention
}
