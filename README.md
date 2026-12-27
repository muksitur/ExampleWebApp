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
- Optional local Ollama workflow that uses source PDFs and job postings to
  create tailored ATS-style CV and cover-letter drafts without a hosted model.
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
    Worker -.->|optional local inference| Ollama[Ollama model container]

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

The optional application-document flow accepts a text-based CV PDF, a
text-based cover-letter PDF, and either a supported job-board URL or pasted job
description. The worker extracts the source text, asks the local Ollama model
for factual ATS-friendly drafts, and returns separate CV and cover-letter
PDFs. Scanned PDFs are not supported. The prompt instructs the model not to
invent qualifications, but generated documents still require human review.

For Docker Compose, Ollama is an opt-in `local-ai` profile and its port is not
published to the host. Pull the model once; model weights are downloaded from
Ollama's registry, but application documents and prompts remain inside the
local Compose network and are not sent to a hosted AI provider. The input PDFs
are removed after generation. Tailored outputs/status are removed after 24
hours while the PDF worker is running. Job-board URL retrieval contacts only
the allow-listed LinkedIn, Xing, StepStone, and Indeed domains; use pasted
description text when a page requires login or cannot be fetched. Files are
stored on local persistent storage until cleanup; deleting them does not
guarantee secure erasure from the underlying disk or backups.

## Technology stack

| Area | Technologies |
| --- | --- |
| Frontend | React 18, TypeScript, Vite, React Router, Redux, Axios |
| Backend | Node.js 22 container runtime, TypeScript, Express 4 |
| Persistence | MySQL 8, Sequelize, named Docker volumes / Kubernetes PVCs |
| Background processing | RabbitMQ 4.2, `amqplib`, PDFKit, `pdf-parse` |
| Optional local AI | Ollama local runtime and a locally stored model |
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

Ollama is opt-in because local inference can consume substantial RAM and CPU.
Normal app deploys do not start it. To use tailored document generation, start
it explicitly; the first run downloads the Ollama container image (about 3.4
GB in the current setup) and the configured model into persistent Docker
storage. Later starts reuse both and do not make hosted AI requests:

```sh
# Start Ollama and ensure the configured local model is installed.
npm --prefix mcp run client -- call start_local_ollama '{}'

# Stop only Ollama after use; keeps the app, model files, and downloaded image.
npm --prefix mcp run client -- call stop_local_ollama '{}'
```

Docker stores container image layers under its disk-backed data directory, and
Ollama stores model files in the persistent `ollama-data` volume; neither
multi-gigabyte download is copied wholesale into RAM. Ollama does use RAM for
model inference, so generation may be slow or use swap on a machine with
limited available memory. The Compose service unloads the model immediately
after a request and limits inference to two CPU threads to leave more resources
for the rest of the system; this trades generation speed for responsiveness.
On this hardware, a tailored request can take many minutes. The worker allows
up to 45 minutes per local inference request rather than prematurely retrying
a slow generation.

Then open **PDF tools** at `http://localhost:4802`, upload two text-based PDFs,
and provide a supported job URL or paste the description. This local inference
does not consume Copilot credits or use a hosted-model API, though it uses your
computer's CPU/RAM/disk. The default 3B model is chosen for modest local
hardware; generation may be slow on CPU. Ollama must be running with the model
present before submitting. Compose binds the frontend to host loopback only.
These are drafts, not guaranteed ATS results; verify all facts, dates, and
formatting yourself. The direct MCP CLI does not accept or process CV files;
use this page for tailored documents. This optional model service is not
configured in the Minikube manifest; use the Docker Compose app for this feature.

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

## Local MCP operations server and CLI client

The `mcp/` package contains a local Model Context Protocol server and a small
command-line MCP client. The CLI client starts the server over stdio, calls a
tool directly, prints its result, and exits. This path does **not** call an AI
model and does not use Copilot credits. If you connect the MCP server to an AI
host and ask the model to select or call tools, that model interaction may use
credits as usual.

The MCP server does **not** start automatically when the PC starts. Each
`npm --prefix mcp run client -- ...` command starts a temporary stdio server,
uses it for that command, and then shuts it down. You do not need to start
`npm run server` in a separate terminal for normal CLI use. An MCP host such
as VS Code can launch the server when configured to use it.

Neither the Minikube LoadBalancer tunnel nor the application frontend/backend
needs to be running just to start the MCP client/server. The server requires
Node.js and the project CLI tools (`docker`, `kubectl`, and `minikube`) for the
operations that use them. Docker-targeted tools need the Docker daemon; local
API and database tools need the corresponding Compose services running.

Run these commands from the repository root. Install and build once (repeat
the build after changing MCP source code):

```sh
# Install the MCP client/server dependencies from its lockfile.
npm ci --prefix mcp

# Compile the MCP server and client.
npm --prefix mcp run build

# List the available MCP tools; this starts the stdio server automatically.
npm --prefix mcp run client -- list

# Check local Docker Compose containers.
npm --prefix mcp run client -- call get_workload_health '{"target":"docker"}'

# Check Kubernetes workloads and PVCs after starting the example-k8s profile.
npm --prefix mcp run client -- call get_workload_health '{"target":"minikube"}'

# Inspect allow-listed database table row counts without returning records.
npm --prefix mcp run client -- call inspect_database '{"target":"docker"}'

# Read at most 10 selected fields from a table (this can return local data).
npm --prefix mcp run client -- call query_database_rows '{"target":"docker","table":"Todos","limit":10}'

# Call an allow-listed API endpoint through the local Docker backend.
npm --prefix mcp run client -- call api_request '{"target":"docker","action":"health"}'

# Read the last 100 backend log lines from Docker Compose.
npm --prefix mcp run client -- call get_application_logs '{"target":"docker","service":"backend","lines":100}'

# Start the default Docker Compose app services without optional Ollama.
npm --prefix mcp run client -- call start_local_stack '{}'

# Rebuild and start the app only. This does not start local Ollama.
npm --prefix mcp run client -- call deploy_docker_changes '{}'

# For tailored CV generation only: opt in to starting Ollama during deploy.
# Local inference can consume substantial RAM and CPU.
npm --prefix mcp run client -- call deploy_docker_changes '{"withLocalAi":true}'

# Alternatively start or stop Ollama independently without stopping the app.
npm --prefix mcp run client -- call start_local_ollama '{}'
npm --prefix mcp run client -- call stop_local_ollama '{}'

# Stop backend, frontend, and Ollama if running; databases and worker stay up.
npm --prefix mcp run client -- call stop_local_app '{}'

# Stop all Compose services, including optional Ollama; volumes and model remain.
npm --prefix mcp run client -- call stop_local_stack '{}'

# Start Minikube if needed, build/deploy images, and leave the profile running.
npm --prefix mcp run client -- call deploy_minikube_changes '{}'

# Stop the example-k8s Minikube profile without deleting the cluster or its data.
npm --prefix mcp run client -- call stop_minikube '{}'
```

The MCP tools are deliberately constrained to this repository and the fixed
`example-k8s` context/`example` namespace. They do not accept arbitrary shell
commands, SQL, HTTP methods, URLs, namespaces, or Kubernetes contexts.
Database inspection is read-only; sample queries are limited to the `Todos`,
`Stories`, and `Tasks` tables and at most 20 rows. Sample rows can still contain
private project data, so avoid sending them to an AI host unless that is
appropriate.

`start_local_stack` and `deploy_docker_changes` manage the Docker Compose stack;
they do not launch host-native `npm run start` processes. Compose publishes the
frontend only on host loopback at `http://localhost:4802`. The backend listens
on port `4800` inside the Compose network and is not published directly to the
host; the frontend proxies API requests to it. `stop_local_app` stops the
Compose backend, frontend, and optional Ollama service, freeing the frontend's
host port while leaving MySQL, RabbitMQ, the PDF worker, and volumes running.
Prefer `stop_local_ollama` to release model memory while leaving the app up.
`stop_local_stack` stops all Compose services, including Ollama, while retaining
volumes. Neither stop command kills host-native processes started manually in
`1_backend/` or `2_frontend/`; stop those with Ctrl+C in the terminal where
each `npm run start` is running.

`deploy_minikube_changes` starts the `example-k8s` profile if needed, builds
images, updates image tags in `k8s/example-stack.yaml`, and waits for application
rollouts. It streams progress for each stage to the terminal. It leaves Minikube
running. This can take several minutes; the CLI allows up to 75 minutes for the
operation. Let it finish before retrying. When you are done, call
`stop_minikube` to stop the profile without deleting Kubernetes resources or
persistent volumes. The
deploy tool does not start the LoadBalancer tunnel. Run
`minikube tunnel --profile=example-k8s` separately only when you need browser
access to the Minikube LoadBalancer.

Minikube tools that inspect or use Kubernetes require the cluster to be running
and its `example-k8s` context to exist. To start only the existing profile
without deploying application changes, run
`minikube start --profile=example-k8s`; then use the `target:"minikube"`
client examples above. The MCP client currently has no start-only Minikube
tool. `deploy_minikube_changes` also starts the profile, but it additionally builds
and deploys application images and edits the manifest, so use it only when you
intend to deploy. Use `stop_minikube` after deployment if you want to power the
profile off; this does not remove its data.

If configuring another MCP-capable host, point its stdio server entry at
`mcp/build/server.js` with the repository root as its working directory. Keep
host configuration local if it contains machine-specific paths. Do not put
secrets in MCP configuration or commit credentials; the server relies on your
existing local Docker/Kubernetes authentication and ignored environment files.

## API overview

All application endpoints use the `/example/v1` prefix.

| Resource | Routes |
| --- | --- |
| Health | `GET /healthz` |
| Todos | `POST /todo`, `GET /todo/read-all`, `GET /todo/{uuidTodo}`, `PUT /todo/{uuidTodo}`, `DELETE /todo/{uuidTodo}` |
| Stories | `POST /story`, `GET /story/read-all`, `GET /story/{uuidStory}`, `DELETE /story/{uuidStory}` |
| Tasks | `POST /task`, `GET /task/read-all`, `GET /task/{uuidTask}`, `DELETE /task/{uuidTask}` |
| PDF jobs | `POST /pdf-requests`, `POST /pdf-requests/tailored` (multipart upload), `GET /pdf-requests/{requestId}`, `GET /pdf-requests/{requestId}/download`, `GET /pdf-requests/{requestId}/download/{cv\|cover-letter}` |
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
- **Storage lifecycle:** dummy PDFs remain until manually removed. Tailored
  source PDFs are removed after generation, and tailored output/status files
  expire after 24 hours while the worker is running.
- **Learning environment:** Minikube and the included single-node database are
  for local development/demo use, not high availability.

For production, add appropriate authentication/authorization, TLS, backups and
restore drills, secret encryption/management, resource sizing, storage
retention/cleanup, and a managed database and broker. Review dependency audit
findings and update dependencies as part of release maintenance.

## License

The backend package declares the ISC license. Review the project and
dependency licenses before redistributing binaries or source.
