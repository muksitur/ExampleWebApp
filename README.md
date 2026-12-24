# ExampleWebApp

A small, containerized work-planning application and deployment project. The
application organizes work as **stories**, **tasks**, and **todos**, exposes a
versioned REST API, and demonstrates asynchronous PDF generation with
RabbitMQ. Docker Compose supports local container-based use; Kubernetes
manifests deploy the application and its monitoring stack to Minikube.

> **Project status:** this is a learning and portfolio project, not a
> production-hardened service. See [Operational considerations](#operational-considerations).

## Highlights

- React UI for todos, stories, tasks, and PDF requests.
- Express and TypeScript API backed by MySQL and Sequelize.
- RabbitMQ-backed background worker that generates a downloadable PDF of
  exactly 10,000,000 bytes.
- Docker multi-stage builds and Docker Compose services for the frontend, API,
  worker, MySQL, and RabbitMQ.
- Kubernetes resources for application deployments, stateful services,
  health probes, secrets, and persistent volumes.
- Grafana dashboard with Prometheus Kubernetes metrics and Loki logs. The
  dashboard includes separate backend and frontend CRUD log panels.
- OpenAPI/Swagger documentation generated from API routes.

## Architecture

```mermaid
flowchart LR
    Browser[Browser / React UI] -->|HTTP| Nginx[Frontend container: Nginx]
    Nginx -->|/example/* proxy| API[Express API]
    API -->|CRUD data| MySQL[(MySQL)]
    API -->|durable PDF job| RabbitMQ[(RabbitMQ)]
    RabbitMQ --> Worker[PDF worker]
    Worker -->|status + PDF files| PDFStore[(Shared persistent storage)]
    API -->|status + download| PDFStore
    Browser -->|poll status, download PDF| Nginx

    subgraph Monitoring
        Prometheus[Prometheus + kube-state-metrics]
        Alloy[Grafana Alloy]
        Loki[(Loki)]
        Grafana[Grafana]
        Prometheus --> Grafana
        Alloy --> Loki --> Grafana
    end
```

In Kubernetes, Nginx is exposed through a `LoadBalancer` Service. It forwards
API paths to the internal backend Service; MySQL and RabbitMQ are not exposed
through the frontend Service. The API and PDF worker use a shared persistent
volume for generated PDF files and job status records.

### PDF request lifecycle

1. The user submits the **Generate and download PDF** action in the UI.
2. The API creates a UUID job record with `queued` status, publishes a
   persistent message to RabbitMQ, and returns `202 Accepted`.
3. The worker consumes the message, records `processing`, generates a PDF,
   pads it to exactly 10,000,000 bytes, saves it, and records `ready`.
4. The UI polls the API for status and downloads the PDF when it becomes
   ready.
5. Failed processing is retried up to three times with a delay. Jobs that
   exhaust retries are marked failed and moved to a dead-letter queue.

The PDF is downloaded by the browser; this workflow does not email it.

## Technology stack

| Area | Technologies |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, React Router, Redux, Axios |
| Backend | Node.js 22 container runtime, TypeScript, Express 4 |
| Persistence | MySQL 8, Sequelize, named Docker volumes / Kubernetes PVCs |
| Background processing | RabbitMQ 4.2, `amqplib`, PDFKit |
| API description | OpenAPI 3 / Swagger UI |
| Containers | Docker multi-stage builds, Docker Compose |
| Orchestration | Kubernetes on Minikube |
| Observability | Grafana, Prometheus, kube-state-metrics, Grafana Alloy, Loki |
| Tests and quality | Mocha, Chai, Supertest, TypeScript compiler, ESLint |

The frontend package also contains an older Vue application. The current
containerized UI is the React app under `2_frontend/react`, built with Vite.

## Repository layout

```text
.
├── 1_backend/
│   └── app/
│       ├── model/       # Sequelize models
│       ├── router/      # Express route definitions and API tests
│       ├── service/     # CRUD, RabbitMQ, PDF generation and storage logic
│       └── tools/       # Validation, access control and background jobs
├── 2_frontend/
│   ├── react/           # Active React application
│   ├── nginx/           # Reverse-proxy configuration
│   └── Dockerfile
├── k8s/
│   ├── example-stack.yaml
│   └── monitoring-stack.yaml
├── docker-compose.yml
└── DOCKER-KUBERNETES.md # Detailed setup, deployment and operations guide
```

## Run the application

### Docker Compose (recommended quick start)

Requirements: Docker Engine/Desktop and Docker Compose. Compose needs
`DB_PASSWORD`, `MYSQL_ROOT_PASSWORD`, `RABBITMQ_USER`, and
`RABBITMQ_PASSWORD` in the root `.env` file. Keep credentials private; `.env`
files are ignored by Git. Follow the [Docker and Minikube guide](./DOCKER-KUBERNETES.md#2-run-locally-with-docker-compose-optional)
for secure initial credential setup.

From the repository root, after configuring `.env`:

```sh
# Build the images and start the application and its dependencies.
docker compose up -d --build

# Check service health.
docker compose ps

# Follow application logs.
docker compose logs -f example-backend example-pdf-worker
```

Open [http://localhost:4802](http://localhost:4802). The frontend proxies API
requests to the backend. The API health endpoint is
`http://localhost:4802/example/v1/healthz`; interactive Swagger UI is at
`http://localhost:4802/example/v1/swagger`.

To stop the Compose services while retaining named volumes:

```sh
# Stop and remove containers and the Compose network; named volumes remain.
docker compose down
```

Do not add `-v` if you want to preserve local database, RabbitMQ, and PDF job
data.

### Minikube / Kubernetes

Requirements: Docker, `kubectl`, Minikube, and the Kubernetes Secrets described
in the deployment guide. The cluster uses the `example-k8s` profile. The guide
covers initial setup, credentials, deployment, persistent storage, and
re-deploying code changes:
[DOCKER-KUBERNETES.md](./DOCKER-KUBERNETES.md).

Useful commands from the repository root:

```sh
# Start the existing Minikube cluster; this does not recreate its PVCs.
minikube start --profile=example-k8s

# Apply the application stack after its required Secrets exist.
kubectl --context=example-k8s apply -f k8s/example-stack.yaml

# Check application workloads and persistent claims.
kubectl --context=example-k8s -n example get pods,services,pvc
```

To make the Minikube LoadBalancer reachable from the host, start this command
in a separate terminal and leave it running:

```sh
# Route host traffic to Minikube LoadBalancer Services.
minikube tunnel --profile=example-k8s
```

Then open the `EXTERNAL-IP` of the `example-frontend` Service in your browser.
The address may change; retrieve the current value with:

```sh
# Display the current frontend LoadBalancer address.
kubectl --context=example-k8s -n example get service example-frontend
```

The tunnel is only needed for browser/network access to the LoadBalancer; it is
not needed to build images or apply Kubernetes manifests.

### Deploy code changes

The detailed, commented commands for building new backend and frontend image
tags, updating Docker Compose and Kubernetes, loading images into Minikube,
waiting for rollouts, and running the tunnel are in
[Redeploy backend or frontend code changes](./DOCKER-KUBERNETES.md#redeploy-backend-or-frontend-code-changes).

## API overview

All application endpoints use the `/example/v1` prefix.

| Resource | Routes |
| --- | --- |
| Health | `GET /healthz` |
| Todos | `POST /todo`, `GET /todo/read-all`, `GET /todo/{uuidTodo}`, `PUT /todo/{uuidTodo}`, `DELETE /todo/{uuidTodo}` |
| Stories | `POST /story`, `GET /story/read-all`, `GET /story/{uuidStory}`, `DELETE /story/{uuidStory}` |
| Tasks | `POST /task`, `GET /task/read-all`, `GET /task/{uuidTask}`, `DELETE /task/{uuidTask}` |
| PDF jobs | `POST /pdf-requests`, `GET /pdf-requests/{requestId}`, `GET /pdf-requests/{requestId}/download` |
| API documentation | `GET /swagger`, `GET /swagger.json`, `GET /swagger.yaml` |

The API documentation is also served as Swagger UI at `/example/v1/swagger`.
Route-level request and response schemas are described in the backend code.

## Observability

The optional Kubernetes monitoring stack is defined in
[`k8s/monitoring-stack.yaml`](./k8s/monitoring-stack.yaml):

- **Prometheus** scrapes Kubernetes/container metrics; **kube-state-metrics**
  reports Kubernetes object state.
- **Grafana Alloy** collects logs from the application backend and frontend
  pods and sends them to **Loki**.
- **Grafana** provides the `Example Kubernetes` dashboard, including workload
  readiness, pod restarts, CPU/memory, and distinct backend/frontend CRUD log
  panels.

The frontend sends browser-side CRUD outcomes to its Nginx container log. API
CRUD operations are logged by the backend. Loki retention is configured for
seven days; Prometheus, Loki, and Grafana use persistent claims in the example
cluster.

For installation, dashboard access, and Grafana credentials, see the
[monitoring section of the deployment guide](./DOCKER-KUBERNETES.md#grafana-kubernetes-dashboard).

## Development and tests

Requirements: Node.js 20 or newer for backend development, plus Node/npm for
the frontend. Container images use Node.js 22.

```sh
# Install backend dependencies.
cd 1_backend && npm ci

# Compile backend TypeScript.
npm run build

# Run the backend app-level tests.
npm run test-only

# Return to the repository root and install frontend dependencies.
cd ../2_frontend && npm ci

# Build the active React frontend.
npm run build:react

# Type-check frontend TypeScript.
npx tsc --noEmit -p tsconfig.json
```

The backend `test-only` script runs specs under `app/` with
`NODE_ENV=test`. Database-backed tests may require a configured test database;
check the test setup before running the full suite.

## Design and operational considerations

- **Asynchronous work:** PDF creation is separated from the HTTP request path;
  RabbitMQ queues durable work and the API reports job status independently.
- **Shared durable files:** the API and worker mount the same volume so that a
  worker's output is downloadable through the API and survives pod restarts.
- **Health checks:** the backend health endpoint checks database connectivity;
  Compose and Kubernetes use health/readiness probes to coordinate services.
- **Credentials:** secrets are supplied through ignored local environment
  files or Kubernetes Secrets, not committed to manifests. Kubernetes Secret
  values are base64-encoded by default, not encrypted solely by encoding.
- **Single-replica backend:** the API remains at one replica in the sample
  deployment because the application starts in-process story/task background
  work. Scaling it without redesigning that work could run duplicate jobs.
- **Storage lifecycle:** generated PDFs and status files are retained; there is
  no automatic cleanup policy. Repeated jobs consume disk space.
- **Learning environment:** Minikube and the included single-node database are
  for local development/demo use, not high availability.

For production, add appropriate authentication/authorization, TLS, backups and
restore drills, secret encryption/management, resource sizing, storage
retention/cleanup, and a managed database and broker. Review dependency audit
findings and update dependencies as part of release maintenance.

## License

The backend package declares the ISC license. Review the project and
dependency licenses before redistributing binaries or source.
