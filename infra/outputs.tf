output "application_url" {
  value = "https://${var.domain}"
}

output "alb_dns_name" {
  value = aws_lb.main.dns_name
}

output "alb_zone_id" {
  value = aws_lb.main.zone_id
}

output "cluster_name" {
  value = aws_ecs_cluster.main.name
}

output "service_name" {
  value = try(aws_ecs_service.app[0].name, null)
}

output "db_identifier" {
  value = aws_db_instance.postgres.identifier
}

output "bootstrap_task_definition_arn" {
  value = try(aws_ecs_task_definition.bootstrap[0].arn, null)
}

output "bootstrap_network_configuration" {
  value = {
    awsvpcConfiguration = {
      assignPublicIp = "DISABLED"
      subnets        = [for subnet in aws_subnet.app : subnet.id]
      securityGroups = [aws_security_group.app.id]
    }
  }
}
