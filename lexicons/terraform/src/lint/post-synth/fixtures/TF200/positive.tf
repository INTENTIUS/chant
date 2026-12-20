# Written for TF200 (chant #5679).
# TF200: one error. aws_db_instance.public sets publicly_accessible = true;
# aws_db_instance.private is silent.

resource "aws_db_instance" "public" {
  identifier          = "orders-public"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  publicly_accessible = true
}

resource "aws_db_instance" "private" {
  identifier          = "orders-private"
  engine              = "postgres"
  instance_class      = "db.t3.micro"
  allocated_storage   = 20
  publicly_accessible = false
}
