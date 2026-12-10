# Deploy runbook

## 0. Prerequisites

* Terraform ≥ 1.6, AWS credentials with admin rights for the first apply
* Docker (to build the API image), Node 22 (to build the SPA)
* A Teams channel where you can add a Power Automate flow

## 1. Bootstrap state (once)

```bash
aws s3api create-bucket --bucket signalforge-terraform-state --region eu-west-1 \
  --create-bucket-configuration LocationConstraint=eu-west-1
aws s3api put-bucket-versioning --bucket signalforge-terraform-state --versioning-configuration Status=Enabled
aws dynamodb create-table --table-name signalforge-terraform-locks \
  --attribute-definitions AttributeName=LockID,AttributeType=S \
  --key-schema AttributeName=LockID,KeyType=HASH --billing-mode PAY_PER_REQUEST
```

Uncomment `backend "s3" {}` in `infra/terraform/versions.tf`, then:

```bash
cd infra/terraform
terraform init -backend-config=backend.hcl
```

## 2. First apply

```bash
cp terraform.tfvars.example terraform.tfvars
# mandatory: redis_auth_token = "$(openssl rand -base64 32)"
terraform plan -out plan.bin
terraform apply plan.bin
```

`container_image` starts as a placeholder; the service comes up healthy only after the first push.

## 3. Build and push the API

```bash
AWS_ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REPO="$AWS_ACCOUNT.dkr.ecr.eu-west-1.amazonaws.com/signalforge-prod-api"
aws ecr get-login-password | docker login --username AWS --password-stdin "$AWS_ACCOUNT.dkr.ecr.eu-west-1.amazonaws.com"

docker build -f apps/api/Dockerfile -t "$REPO:$(git rev-parse --short HEAD)" .
docker push "$REPO:$(git rev-parse --short HEAD)"

terraform -chdir=infra/terraform apply -var="container_image=$REPO:$(git rev-parse --short HEAD)"
```

CI does the same thing in `.github/workflows/deploy.yml` through GitHub OIDC — create the role and
store `AWS_DEPLOY_ROLE_ARN` as a repository secret.

## 4. Publish the studio

```bash
npm ci && npm run build -w @signalforge/engine && npm run build -w @signalforge/web
aws s3 sync apps/web/dist/browser "s3://$(terraform -chdir=infra/terraform output -raw web_bucket)" --delete
aws cloudfront create-invalidation \
  --distribution-id "$(terraform -chdir=infra/terraform output -raw cloudfront_distribution_id)" \
  --paths '/*'
```

The CloudFront distribution serves the SPA from a private bucket and proxies `/api/*` to the ALB, so
there is no CORS surface in production.

## 5. Teams alerts

1. Import `ops/power-automate/flow-definition.json` into Power Automate.
2. Set team and channel in **Post card to channel**.
3. Copy the trigger URL and update the SSM parameter:

```bash
aws ssm put-parameter --name /signalforge-prod/power-automate/webhook \
  --value 'https://prod-…' --type SecureString --overwrite
```

4. Restart the service: `aws ecs update-service --cluster signalforge-prod \
   --service signalforge-prod-api --force-new-deployment`.

Check with `curl https://<api>/api/alerts/config` (`configured: true`) and
`curl -X POST https://<api>/api/alerts/test`.

## 6. Monitoring

Point Prometheus at `http://<alb_dns>/api/metrics` (the Terraform output `alb_dns_name`). Local
`docker compose up` gives you the same stack with the provided scrape config. Grafana provisions the
`SignalForge · coverage API` dashboard and the alert rules live in `ops/prometheus/alerts.yml`.

## 7. Custom domain

Set `domain_name` and `acm_certificate_arn` (certificate **must** be in `us-east-1` for CloudFront),
then apply. The ALB listener redirects HTTP to HTTPS and CloudFront serves the alias.

## Verification checklist

```bash
curl -s https://<api>/api/health        | jq
curl -s https://<api>/api/health/ready  | jq
curl -s https://<api>/api/status        | jq '.redis'
curl -s https://<api>/api/metrics | grep -c '^signalforge_'
curl -s https://<web>/ | grep -o '<title>[^<]*'
```

* Studio loads, draws a room, and the heatmap appears.
* `?p=<id>` opens a saved plan; `#/s/<token>` (or `?share=<token>`) opens a shared one.
* An audit with notify reaches Teams within ~5 s.
* Grafana shows request rate and cache hit rate moving as you draw.
