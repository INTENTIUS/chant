# Written for TF200 (chant #5679).
# TF200: silent. False, unset (the provider default is false) and the string
# "false", which Terraform converts to a bool.

resource "aws_db_instance" "explicit" {
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  publicly_accessible = false
}

resource "aws_db_instance" "unset" {
  engine         = "postgres"
  instance_class = "db.t3.micro"
}

resource "aws_db_instance" "quoted" {
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  publicly_accessible = "false"
}
