# Deployment

ShipStream supports two deployment shapes from the same code:

|                 | **Vercel (primary)**                                                                  | **Docker Compose on a VM**                       |
| --------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------ |
| Frontend        | Vercel CDN                                                                            | Nginx container                                  |
| API             | One Vercel Function running all five services ([`api/index.js`](../api/index.js))     | Six containers                                   |
| Background work | On-demand **pump** (after each write, from open pages, and a GitHub Actions schedule) | Long-running consumers, relays and simulator     |
| Postgres        | Neon (free): one database, one **schema per service**                                 | Postgres container: one **database per service** |
| RabbitMQ        | CloudAMQP "Little Lemur" (free)                                                       | RabbitMQ container                               |
| Redis           | Upstash (free, `rediss://`)                                                           | Redis container                                  |
| Cost            | ₹0                                                                                    | ₹0 on Oracle Cloud Always Free                   |

---

## A. Vercel (fast, free)

### 1. Create the free backing services (about 10 minutes)

1. **Neon** (https://neon.tech): create a project, then copy the **pooled** connection string (it contains `-pooler`), for example
   `postgres://user:pass@ep-xxx-pooler.ap-southeast-1.aws.neon.tech/neondb?sslmode=require`
2. **Upstash Redis** (https://upstash.com): create a database in the region nearest your Vercel region and copy the **`rediss://`** URL (TCP, not REST).
3. **CloudAMQP** (https://www.cloudamqp.com): create a free **Little Lemur** instance and copy the **AMQPS URL** (`amqps://…`).

### 2. Push the repo to GitHub, import it into Vercel

1. https://vercel.com/new → import your repository. Vercel reads [`vercel.json`](../vercel.json); leave the framework preset as **Other**.
2. Before deploying, add these **Environment Variables** (Production + Preview):

| Name                     | Value                                                                                                |
| ------------------------ | ---------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`           | Neon pooled URL                                                                                      |
| `REDIS_URL`              | Upstash `rediss://…` URL                                                                             |
| `RABBITMQ_URL`           | CloudAMQP `amqps://…` URL                                                                            |
| `JWT_ACCESS_SECRET`      | 64 random hex characters: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `CARRIER_WEBHOOK_SECRET` | another random string                                                                                |
| `NODE_ENV`               | `production`                                                                                         |
| `RUN_SEEDS`              | `true` (demo users and catalog)                                                                      |
| `PUBLIC_APP_URL`         | `https://<your-project>.vercel.app` (used in email links)                                            |
| `SIM_STEP_MS`            | `4000` (courier moves every ~4s while someone is watching)                                           |
| `MAIL_TRANSPORT`         | `ethereal`                                                                                           |

3. Deploy. The build ([`scripts/vercel-build.js`](../scripts/vercel-build.js)) builds the React app, runs every service's migrations into its own schema (`auth`, `orders`, `inventory`, `shipments`, `notifications`) and seeds demo data.
4. Open `https://<your-project>.vercel.app`, sign in as the demo customer and place an order. The order page pumps the saga while it is open.

### 3. Keep the saga moving when nobody is watching (optional)

GitHub → repo **Settings → Secrets and variables → Actions → Variables** → add `APP_URL = https://<your-project>.vercel.app`. The [`pump.yml`](../.github/workflows/pump.yml) workflow then drains outboxes and queues every 10 minutes.

### 4. Optional: a fixed Ethereal inbox

Ethereal creates a new throwaway inbox on every cold start. To keep one inbox, create an account at https://ethereal.email/create and set `SMTP_USER` and `SMTP_PASS`; preview links then all land in the same place.

### How the serverless mode works

- Every service's Express app is mounted under the same `/api/<service>` prefix Nginx uses, so the UI and clients behave identically.
- Each service still has its own schema, outbox table, queues, retry tiers and DLQ.
- Nothing runs between requests, so after any write the function keeps running for a few seconds (`waitUntil`) to:
  1. relay outbox rows (publisher confirms),
  2. pull messages from each service's queue (`basic.get`) through the same retry/DLQ logic,
  3. advance the courier simulator and send pending emails.
- `POST /api/system/pump` triggers the same loop. The UI calls it while an order or tracking page is open.
- **Limits to know:** a cold start takes 1–3s; CloudAMQP free allows 20 connections and each warm function instance uses 6, so a few instances fit; retry delays (5s/30s/2m) only advance when the pump runs.

To reproduce Vercel mode locally: `node scripts/serve-vercel-local.js`, then `E2E_BASE_URL=http://localhost:8081 E2E_PUMP=1 npm run test:e2e`.

---

## B. Docker Compose on Oracle Cloud Always Free (full microservices)

1. Create an **Always Free Ampere A1** VM (Ubuntu 22.04, 2 OCPU / 12 GB is plenty). In the subnet's security list, open TCP **80** and **443**.
2. On the VM:
   ```bash
   sudo apt update && sudo apt install -y docker.io docker-compose-v2 git
   sudo usermod -aG docker $USER && newgrp docker
   sudo iptables -I INPUT 6 -p tcp --dport 80 -j ACCEPT && sudo iptables -I INPUT 6 -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   git clone https://github.com/Priyeshsoni1/shipstream.git ~/shipstream && cd ~/shipstream
   cp .env.example .env   # set strong secrets, PUBLIC_APP_URL=https://<name>.duckdns.org
   ```
3. Get a free domain at https://www.duckdns.org pointing at the VM's public IP.
4. Start it with automatic HTTPS (Caddy):
   ```bash
   echo "DOMAIN=<name>.duckdns.org" >> .env
   docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml pull
   docker compose -f docker-compose.yml -f deploy/docker-compose.prod.yml up -d
   docker compose -f docker-compose.yml -f docker-compose.observability.yml up -d prometheus grafana
   ```
5. Continuous deployment: CI pushes multi-arch images to GHCR on every push to `main`. Add the secrets `VM_HOST`, `VM_USER`, `VM_SSH_KEY` and the variable `VM_DEPLOY_ENABLED=true`, and [`deploy-vm.yml`](../.github/workflows/deploy-vm.yml) pulls and restarts the stack after each green CI run. (GHCR packages are private by default: make them public, or `docker login ghcr.io` once on the VM.)

## C. Render (fallback)

Render's free web services sleep after 15 minutes and take 30–60s to wake, which makes a live saga demo feel broken. If you use it anyway, deploy the repo as **one** web service with start command `node serverless/src/local.js` (monolith mode, background workers in-process) and the same Neon/Upstash/CloudAMQP variables as Vercel.
