resource "aws_ecs_cluster" "main" {
  name = var.name
}

locals {
  execution_roles = toset(var.enable_db_bootstrap ? ["app", "bootstrap"] : ["app"])
  master_secret   = aws_db_instance.postgres.master_user_secret[0].secret_arn
  db_env = {
    PGHOST     = aws_db_instance.postgres.address
    PGPORT     = tostring(local.db_port)
    PGDATABASE = aws_db_instance.postgres.db_name
    PG_CA      = "/app/global-bundle.pem"
  }
}

resource "aws_cloudwatch_log_group" "ecs" {
  for_each          = local.execution_roles
  name              = "/ecs/${var.name}/${each.key}"
  retention_in_days = 14
}

resource "aws_iam_role" "execution" {
  for_each = local.execution_roles
  name     = "${var.name}-${each.key}-execution"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Action    = "sts:AssumeRole"
      Principal = { Service = "ecs-tasks.amazonaws.com" }
    }]
  })
}

resource "aws_iam_role_policy" "execution" {
  for_each = local.execution_roles
  name     = "pull-log-inject"
  role     = aws_iam_role.execution[each.key].id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = concat([
      {
        Effect   = "Allow"
        Action   = ["ecr:GetAuthorizationToken"]
        Resource = "*"
      },
      {
        Effect   = "Allow"
        Action   = ["ecr:BatchCheckLayerAvailability", "ecr:GetDownloadUrlForLayer", "ecr:BatchGetImage"]
        Resource = local.repository_arn
      },
      {
        Effect   = "Allow"
        Action   = ["logs:CreateLogStream", "logs:PutLogEvents"]
        Resource = "${aws_cloudwatch_log_group.ecs[each.key].arn}:log-stream:*"
      },
      {
        Effect   = "Allow"
        Action   = ["secretsmanager:GetSecretValue"]
        Resource = each.key == "bootstrap" ? [var.app_secret_arn, local.master_secret] : [var.app_secret_arn]
      },
      ], var.app_secret_kms_key_arn == null ? [] : [{
        Effect   = "Allow"
        Action   = ["kms:Decrypt"]
        Resource = var.app_secret_kms_key_arn
        Condition = {
          StringEquals = {
            "kms:ViaService"                  = "secretsmanager.${var.region}.${data.aws_partition.current.dns_suffix}"
            "kms:EncryptionContext:SecretARN" = var.app_secret_arn
          }
        }
    }])
  })
}

resource "aws_ecs_task_definition" "app" {
  family                   = "${var.name}-app"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "512"
  memory                   = "1024"
  execution_role_arn       = aws_iam_role.execution["app"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name      = local.container_name
    image     = var.image
    essential = true
    portMappings = [{
      containerPort = local.app_port
      protocol      = "tcp"
    }]
    environment = [
      for name, value in merge(local.db_env, {
        APP_ORIGIN            = "https://${var.domain}"
        AUTH_MODE             = "demo"
        DEMO_SEED             = "false"
        BIND_HOST             = "0.0.0.0"
        ALLOW_RESTRICTED_DEMO = "true"
        PORT                  = tostring(local.app_port)
      }) : { name = name, value = value }
    ]
    secrets = [
      { name = "PGUSER", valueFrom = "${var.app_secret_arn}:username::" },
      { name = "PGPASSWORD", valueFrom = "${var.app_secret_arn}:password::" },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.ecs["app"].name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "app"
      }
    }
  }])

  lifecycle {
    precondition {
      condition     = split(":", var.app_secret_arn)[3] == var.region
      error_message = "The application secret must be in the ECS region."
    }
  }
}

resource "aws_ecs_task_definition" "bootstrap" {
  count                    = var.enable_db_bootstrap ? 1 : 0
  family                   = "${var.name}-bootstrap"
  network_mode             = "awsvpc"
  requires_compatibilities = ["FARGATE"]
  cpu                      = "256"
  memory                   = "512"
  execution_role_arn       = aws_iam_role.execution["bootstrap"].arn

  runtime_platform {
    operating_system_family = "LINUX"
    cpu_architecture        = "X86_64"
  }

  container_definitions = jsonencode([{
    name       = "bootstrap"
    image      = var.image
    essential  = true
    entryPoint = ["node", "-e"]
    command    = [file("${path.module}/bootstrap.cjs")]
    environment = [
      for name, value in local.db_env : { name = name, value = value }
    ]
    secrets = [
      { name = "PGUSER", valueFrom = "${local.master_secret}:username::" },
      { name = "PGPASSWORD", valueFrom = "${local.master_secret}:password::" },
      { name = "APP_DB_USERNAME", valueFrom = "${var.app_secret_arn}:username::" },
      { name = "APP_DB_PASSWORD", valueFrom = "${var.app_secret_arn}:password::" },
    ]
    logConfiguration = {
      logDriver = "awslogs"
      options = {
        "awslogs-group"         = aws_cloudwatch_log_group.ecs["bootstrap"].name
        "awslogs-region"        = var.region
        "awslogs-stream-prefix" = "bootstrap"
      }
    }
  }])
}

resource "aws_ecs_service" "app" {
  count                              = var.enable_service ? 1 : 0
  name                               = var.name
  cluster                            = aws_ecs_cluster.main.arn
  task_definition                    = aws_ecs_task_definition.app.arn
  launch_type                        = "FARGATE"
  platform_version                   = "1.4.0"
  desired_count                      = local.min_tasks
  availability_zone_rebalancing      = "ENABLED"
  deployment_minimum_healthy_percent = 100
  deployment_maximum_percent         = 150
  health_check_grace_period_seconds  = 60
  wait_for_steady_state              = true
  enable_ecs_managed_tags            = true
  propagate_tags                     = "SERVICE"

  deployment_circuit_breaker {
    enable   = true
    rollback = true
  }

  network_configuration {
    assign_public_ip = false
    subnets          = [for subnet in aws_subnet.app : subnet.id]
    security_groups  = [aws_security_group.app.id]
  }

  load_balancer {
    target_group_arn = aws_lb_target_group.app.arn
    container_name   = local.container_name
    container_port   = local.app_port
  }

  lifecycle {
    ignore_changes = [desired_count]
  }

  depends_on = [
    aws_lb_listener_rule.domain,
    aws_iam_role_policy.execution,
    aws_route_table_association.app,
    aws_route_table_association.db,
    aws_vpc_security_group_egress_rule.alb_app,
    aws_vpc_security_group_ingress_rule.app_alb,
    aws_vpc_security_group_egress_rule.app_db,
    aws_vpc_security_group_ingress_rule.db_app,
    aws_vpc_security_group_egress_rule.app_https,
  ]
}
