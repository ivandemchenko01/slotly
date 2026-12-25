provider "aws" {
  region = var.region
  default_tags {
    tags = { Project = var.name }
  }
}

data "aws_partition" "current" {}

locals {
  azs = { for index, az in var.availability_zones : az => index }

  container_name = "slotly"
  app_port       = 3000
  db_port        = 5432
  min_tasks      = 2
  max_tasks      = 4

  image_components = regex("^(?P<account>[0-9]{12})[.]dkr[.]ecr[.](?P<region>[a-z0-9-]+)[.]amazonaws[.]com(?:[.]cn)?/(?P<repository>[^@]+)@", var.image)
  repository_arn   = "arn:${data.aws_partition.current.partition}:ecr:${local.image_components.region}:${local.image_components.account}:repository/${local.image_components.repository}"
  alarm_actions    = var.alarm_topic_arn == null ? [] : [var.alarm_topic_arn]
}
