resource "aws_elasticache_subnet_group" "redis" {
  name       = "${local.name}-redis"
  subnet_ids = aws_subnet.private[*].id
}

resource "aws_elasticache_replication_group" "redis" {
  replication_group_id = "${local.name}-redis"
  description          = "SignalForge plans and cached coverage rasters"

  engine               = "redis"
  engine_version       = "7.1"
  node_type            = var.redis_node_type
  num_cache_clusters   = 2
  port                 = 6379
  parameter_group_name = "default.redis7"
  subnet_group_name    = aws_elasticache_subnet_group.redis.name
  security_group_ids   = [aws_security_group.redis.id]

  automatic_failover_enabled = true
  multi_az_enabled           = true
  at_rest_encryption_enabled = true
  transit_encryption_enabled = true
  auth_token                 = var.redis_auth_token
  apply_immediately          = false

  maintenance_window = "sun:03:00-sun:04:00"
  snapshot_window    = "02:00-03:00"
  snapshot_retention_limit = 7

  tags = { Name = "${local.name}-redis" }
}

# The API reads the webhook from SSM at boot, so no secret lands in the task definition.
resource "aws_ssm_parameter" "power_automate" {
  name        = "/${local.name}/power-automate/webhook"
  description = "Power Automate HTTP trigger for Teams alerts"
  type        = "SecureString"
  value       = var.power_automate_webhook_url
  tags        = { Name = "${local.name}-power-automate" }
}
