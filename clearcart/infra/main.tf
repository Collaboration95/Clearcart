terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 5.0" }
  }
}

provider "aws" {
  region  = "ap-southeast-1"
  profile = "rewind-terraform-apply"
}

resource "aws_lightsail_key_pair" "clearcart" {
  name       = "clearcart-deploy"
  public_key = file("${path.module}/.ssh/clearcart.pub")
}

resource "aws_lightsail_instance" "clearcart" {
  name              = "clearcart"
  availability_zone = "ap-southeast-1a"
  blueprint_id      = "ubuntu_24_04"
  bundle_id         = "micro_3_0"
  key_pair_name     = aws_lightsail_key_pair.clearcart.name
  user_data         = file("${path.module}/cloud-init.sh")
  tags              = { project = "clearcart-hackathon" }
}

resource "aws_lightsail_static_ip" "clearcart" {
  name = "clearcart-ip"
}

resource "aws_lightsail_static_ip_attachment" "clearcart" {
  static_ip_name = aws_lightsail_static_ip.clearcart.name
  instance_name  = aws_lightsail_instance.clearcart.name
}

resource "aws_lightsail_instance_public_ports" "clearcart" {
  instance_name = aws_lightsail_instance.clearcart.name
  port_info {
    protocol  = "tcp"
    from_port = 22
    to_port   = 22
  }
  port_info {
    protocol  = "tcp"
    from_port = 80
    to_port   = 80
  }
  port_info {
    protocol  = "tcp"
    from_port = 443
    to_port   = 443
  }
}

output "ip" {
  value = aws_lightsail_static_ip.clearcart.ip_address
}

output "url" {
  value = "https://${replace(aws_lightsail_static_ip.clearcart.ip_address, ".", "-")}.sslip.io"
}
