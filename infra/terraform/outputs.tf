output "web_url" {
  description = "CloudFront URL of the SignalForge studio."
  value       = "https://${aws_cloudfront_distribution.web.domain_name}"
}

output "api_url" {
  description = "Public API endpoint."
  value       = local.api_origin
}

output "alb_dns_name" {
  description = "Load balancer DNS — point Prometheus at http://<dns>/api/metrics."
  value       = aws_lb.api.dns_name
}

output "ecr_repository_url" {
  description = "Push target for the API image."
  value       = aws_ecr_repository.api.repository_url
}

output "redis_primary_endpoint" {
  description = "ElastiCache primary endpoint (rediss + AUTH)."
  value       = aws_elasticache_replication_group.redis.primary_endpoint_address
}

output "web_bucket" {
  description = "S3 bucket that receives the Angular build."
  value       = aws_s3_bucket.web.bucket
}

output "cloudfront_distribution_id" {
  description = "Distribution to invalidate after a deploy."
  value       = aws_cloudfront_distribution.web.id
}

output "deploy_access_key_id" {
  description = "Access key for the static-site deploy user (store in CI secrets)."
  value       = aws_iam_access_key.deployer.id
  sensitive   = true
}

output "deploy_secret_access_key" {
  description = "Secret key for the static-site deploy user (store in CI secrets)."
  value       = aws_iam_access_key.deployer.secret
  sensitive   = true
}

output "alarm_topic_arn" {
  description = "SNS topic that fans out operational alarms."
  value       = aws_sns_topic.alarms.arn
}
