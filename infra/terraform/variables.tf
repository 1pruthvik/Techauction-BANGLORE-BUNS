variable "project" {
  description = "Short project slug used in resource names."
  type        = string
  default     = "signalforge"
}

variable "environment" {
  description = "Deployment environment (dev, staging, prod)."
  type        = string
  default     = "prod"

  validation {
    condition     = contains(["dev", "staging", "prod"], var.environment)
    error_message = "environment must be one of dev, staging or prod."
  }
}

variable "aws_region" {
  description = "AWS region for every resource."
  type        = string
  default     = "eu-west-1"
}

variable "vpc_cidr" {
  description = "CIDR block for the VPC."
  type        = string
  default     = "10.42.0.0/16"
}

variable "domain_name" {
  description = "Optional custom domain, e.g. signalforge.example.com. Leave empty to serve the API over the ALB DNS name."
  type        = string
  default     = ""
}

variable "acm_certificate_arn" {
  description = "ACM certificate in the same region covering domain_name. Required when domain_name is set."
  type        = string
  default     = ""
}

variable "container_image" {
  description = "Fully qualified API image, e.g. 123456789012.dkr.ecr.eu-west-1.amazonaws.com/signalforge-api:sha".
  type        = string
  default     = "public.ecr.aws/nginx/nginx:stable"
}

variable "task_cpu" {
  description = "Fargate task CPU units (256 = 0.25 vCPU)."
  type        = number
  default     = 512
}

variable "task_memory" {
  description = "Fargate task memory in MiB."
  type        = number
  default     = 1024
}

variable "desired_count" {
  description = "Number of API tasks behind the load balancer."
  type        = number
  default     = 2
}

variable "redis_node_type" {
  description = "ElastiCache node type for the coverage cache."
  type        = string
  default     = "cache.t4g.small"
}

variable "redis_auth_token" {
  description = "AUTH token for the Redis replication group. Generate with: openssl rand -base64 32"
  type        = string
  sensitive   = true
}

variable "power_automate_webhook_url" {
  description = "Power Automate HTTP trigger URL used for Teams alerts. Empty disables delivery."
  type        = string
  sensitive   = true
  default     = ""
}

variable "alert_email" {
  description = "Email address subscribed to CloudWatch alarms."
  type        = string
  default     = ""
}

variable "log_retention_days" {
  description = "CloudWatch Logs retention for the API."
  type        = number
  default     = 30
}
