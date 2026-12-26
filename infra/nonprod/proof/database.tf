# The password is generated for one apply and written straight to the database
# and the secret, so it is never in Terraform's state. Raise the version to
# replace it in both places.
locals { password_version = 1 }
ephemeral "random_password" "db" {
  length  = 40
  special = false
}

resource "aws_db_instance" "app" {
  identifier                 = local.name
  engine                     = "postgres"
  engine_version             = "16"
  instance_class             = "db.t4g.micro"
  allocated_storage          = 20
  storage_type               = "gp3"
  storage_encrypted          = true
  db_name                    = "overhype"
  username                   = "overhype"
  password_wo                = ephemeral.random_password.db.result
  password_wo_version        = local.password_version
  vpc_security_group_ids     = [aws_security_group.db.id]
  publicly_accessible        = false
  backup_retention_period    = 1
  copy_tags_to_snapshot      = true
  skip_final_snapshot        = true
  delete_automated_backups   = true
  auto_minor_version_upgrade = false
  apply_immediately          = true
}

resource "aws_secretsmanager_secret" "database_url" {
  name                    = "${local.name}/DATABASE_URL"
  recovery_window_in_days = 0
}
resource "aws_secretsmanager_secret_version" "database_url" {
  secret_id = aws_secretsmanager_secret.database_url.id
  # The image trusts Amazon's database certificates, so the connection is verified.
  secret_string_wo         = "postgres://overhype:${ephemeral.random_password.db.result}@${aws_db_instance.app.endpoint}/overhype?sslmode=verify-full"
  secret_string_wo_version = local.password_version
}
