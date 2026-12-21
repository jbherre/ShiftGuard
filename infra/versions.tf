terraform {
  required_version = ">= 1.10" # native S3 state locking (use_lockfile)
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    archive = {
      source  = "hashicorp/archive"
      version = "~> 2.7"
    }
  }
  # bucket and region come from backend.hcl (see backend.hcl.example).
  backend "s3" {
    key          = "shiftguard/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  # Refuses to touch any other account, whatever profile is active.
  allowed_account_ids = [var.account_id]
  default_tags {
    tags = { Project = "shiftguard", ManagedBy = "terraform" }
  }
}
