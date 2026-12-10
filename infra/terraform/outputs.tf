output "web_url" { value = "https://${aws_cloudfront_distribution.web.domain_name}" }
output "web_bucket" { value = aws_s3_bucket.web.bucket }
output "api_image_repository" { value = aws_ecr_repository.api.repository_url }
output "api_origin" { value = "http://${aws_lb.api.dns_name}" }
output "prometheus_workspace_id" { value = aws_prometheus_workspace.main.id }
output "prometheus_remote_write_url" { value = "${aws_prometheus_workspace.main.prometheus_endpoint}api/v1/remote_write" }
