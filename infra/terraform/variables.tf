variable "aws_region" { description = "AWS region for the WiFi home application"
  type = string
  default = "ap-south-1" }
variable "project_name" { type = string
  default = "ghar-net" }
variable "api_image" { description = "Published API image URI in ECR, including tag"
  type = string }
variable "alert_threshold" { description = "Coverage percentage below which the Power Automate webhook is triggered"
  type = number
  default = 60 }
variable "power_automate_webhook_url" { description = "Optional Power Automate HTTP trigger URL
  inject securely in production"
  type = string
  default = ""
  sensitive = true }
variable "availability_zones" { type = list(string)
  default = ["ap-south-1a", "ap-south-1b"] }
