terraform {
  required_version = ">= 1.6.0"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.60"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # Configure a remote backend before the first shared apply:
  #   terraform init -backend-config=backend.hcl
  # backend "s3" {}
}

provider "aws" {
  region = var.aws_region

  default_tags {
    tags = local.tags
  }
}

data "aws_caller_identity" "current" {}
data "aws_availability_zones" "available" {
  state = "available"
}

locals {
  name = "${var.project}-${var.environment}"

  tags = {
    Project     = var.project
    Environment = var.environment
    ManagedBy   = "terraform"
    Repository  = "signalforge"
  }

  azs = slice(data.aws_availability_zones.available.names, 0, 2)

  # 10.42.0.0/16 carved into two public and two private /24s.
  public_subnets  = [cidrsubnet(var.vpc_cidr, 8, 1), cidrsubnet(var.vpc_cidr, 8, 2)]
  private_subnets = [cidrsubnet(var.vpc_cidr, 8, 11), cidrsubnet(var.vpc_cidr, 8, 12)]

  has_domain = var.domain_name != ""
  api_origin = local.has_domain ? "https://${var.domain_name}" : "http://${aws_lb.api.dns_name}"

  # Browser origins allowed to call the API (the SPA itself, plus a custom domain).
  allowed_origins = compact([
    "https://${aws_cloudfront_distribution.web.domain_name}",
    local.has_domain ? "https://${var.domain_name}" : "",
    local.has_domain ? "https://www.${var.domain_name}" : "",
  ])
}
