variable "region" {
  description = "AWS region for all resources and the ACM certificate."
  type        = string
  default     = "eu-central-1"
}

variable "name" {
  description = "Unique deployment name in the AWS account and region."
  type        = string
  default     = "slotly-demo"
  validation {
    condition     = can(regex("^[a-z][a-z0-9-]{2,19}$", var.name)) && !endswith(var.name, "-") && !strcontains(var.name, "--")
    error_message = "Use 3 to 20 lowercase letters, numbers and single hyphens, starting with a letter and ending with a letter or number."
  }
}

variable "availability_zones" {
  description = "Two distinct Availability Zone names in region."
  type        = list(string)
  validation {
    condition     = length(var.availability_zones) == 2 && length(toset(var.availability_zones)) == 2
    error_message = "Specify two distinct Availability Zones."
  }
}

variable "domain" {
  description = "Lowercase HTTPS hostname covered by the ACM certificate."
  type        = string
  validation {
    condition     = can(regex("^[a-z0-9][a-z0-9.-]*[.][a-z0-9]+$", var.domain)) && !strcontains(var.domain, "..") && length(var.domain) <= 253
    error_message = "Specify a lowercase DNS hostname without a trailing dot or URL scheme."
  }
}

variable "certificate_arn" {
  description = "Issued ACM certificate for domain in region."
  type        = string
  validation {
    condition     = can(regex("^arn:[^:]+:acm:[^:]+:[0-9]{12}:certificate/[a-f0-9-]+$", var.certificate_arn))
    error_message = "Specify an ACM certificate ARN."
  }
}

variable "route53_zone_id" {
  description = "Existing public Route 53 hosted zone ID. Leave null to manage DNS separately."
  type        = string
  default     = null
}

variable "office_ipv4_cidrs" {
  description = "Public IPv4 egress CIDRs for trusted offices and VPNs. Use /32 where possible."
  type        = set(string)
  validation {
    condition = length(var.office_ipv4_cidrs) > 0 && alltrue([
      for cidr in var.office_ipv4_cidrs : can(cidrnetmask(cidr)) && try(
        tonumber(split("/", cidr)[1]) >= 16 && cidrhost(cidr, 0) == split("/", cidr)[0], false
      )
    ])
    error_message = "Specify at least one canonical office or VPN IPv4 CIDR with a prefix from /16 to /32."
  }
}

variable "image" {
  description = "Application image from an existing private ECR repository, pinned by digest."
  type        = string
  validation {
    condition     = can(regex("^[0-9]{12}[.]dkr[.]ecr[.][a-z0-9-]+[.]amazonaws[.]com([.]cn)?/[a-z0-9][a-z0-9_./-]*@sha256:[a-f0-9]{64}$", var.image))
    error_message = "Use the full private ECR image URI with @sha256:<digest> and no tag."
  }
}

variable "app_secret_arn" {
  description = "Full ARN of an existing same-region Secrets Manager secret with JSON keys username and password."
  type        = string
  validation {
    condition     = can(regex("^arn:[^:]+:secretsmanager:[^:]+:[0-9]{12}:secret:[a-zA-Z0-9/_+=.@-]+-[a-zA-Z0-9]{6}$", var.app_secret_arn))
    error_message = "Specify the full Secrets Manager ARN, including its six-character suffix."
  }
}

variable "app_secret_kms_key_arn" {
  description = "KMS key ARN used by the app secret, if it uses a customer-managed KMS key."
  type        = string
  default     = null
}

variable "db_instance_class" {
  description = "RDS instance class for both sides of the Multi-AZ deployment."
  type        = string
  default     = "db.t4g.medium"
}

variable "enable_db_bootstrap" {
  description = "Temporarily register a one-off ECS task that provisions the database login."
  type        = bool
  default     = false
}

variable "enable_service" {
  description = "Create the ECS application service after the database login has been provisioned."
  type        = bool
  default     = false
}

variable "alarm_topic_arn" {
  description = "Optional existing SNS topic ARN for CloudWatch alarm notifications."
  type        = string
  default     = null
}
