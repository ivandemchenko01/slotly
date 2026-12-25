mock_provider "aws" {}
variables {
  availability_zones = ["eu-central-1a", "eu-central-1b"]
  domain             = "slotly.example.org"
  certificate_arn    = "arn:aws:acm:eu-central-1:123456789012:certificate/12345678-1234-1234-1234-123456789abc"
  office_ipv4_cidrs  = ["203.0.113.10/32"]
  image              = "123456789012.dkr.ecr.eu-central-1.amazonaws.com/slotly@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
  app_secret_arn     = "arn:aws:secretsmanager:eu-central-1:123456789012:secret:slotly/demo/database-Abc123"
}

run "bootstrap" {
  command = plan
  variables {
    enable_db_bootstrap = true
  }
  assert {
    condition     = length(aws_ecs_service.app) == 0 && length(aws_ecs_task_definition.bootstrap) == 1
    error_message = "Initialize PostgreSQL before running the app."
  }
}

run "high_availability" {
  command = plan
  variables {
    enable_service = true
  }
  assert {
    condition     = length(aws_nat_gateway.main) == 2 && length(aws_subnet.app) == 2 && length(aws_subnet.db) == 2
    error_message = "Need private application and DB subnets and NAT in each AZ."
  }
  assert {
    condition     = aws_ecs_service.app[0].desired_count >= 2 && !aws_ecs_service.app[0].network_configuration[0].assign_public_ip && length(aws_ecs_task_definition.bootstrap) == 0
    error_message = "Run private replicas without the bootstrap task."
  }
  assert {
    condition     = aws_db_instance.postgres.multi_az && !aws_db_instance.postgres.publicly_accessible && aws_db_instance.postgres.storage_encrypted && aws_db_instance.postgres.backup_retention_period >= 7
    error_message = "Require private, encrypted, backed-up Multi-AZ PostgreSQL."
  }
}

run "reject_public_demo" {
  command = plan
  variables {
    office_ipv4_cidrs = ["0.0.0.0/0"]
  }
  expect_failures = [var.office_ipv4_cidrs]
}
