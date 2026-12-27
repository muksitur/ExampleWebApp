# Docker and Minikube workflow

This setup runs the React frontend, Express API, and MySQL database as separate
services, plus a persistent RabbitMQ broker and a PDF worker. The worker
generates the requested PDF, stores it on shared persistent storage, and the
frontend downloads it through the API. Minikube runs three frontend replicas
behind a LoadBalancer, one API replica, one MySQL pod, one RabbitMQ pod, and one
PDF worker (seven application pods total).

## 1. Install the local tools

Install Docker Engine/Desktop, `kubectl`, and Minikube using the official
instructions for your operating system:

- [Docker Engine for Ubuntu](https://docs.docker.com/engine/install/ubuntu/)
- [kubectl installation](https://kubernetes.io/docs/tasks/tools/install-kubectl-linux/)
- [Minikube installation](https://minikube.sigs.k8s.io/docs/start/)

On Linux, Minikube can use Docker as its driver. After installation, check:

```sh
docker --version
docker compose version
kubectl version --client
minikube version
```

Docker must be running. Use `sudo -A docker ...` if your Linux user does not yet
have permission to access the Docker daemon. Adding a user to the `docker`
group grants root-equivalent privileges; review that security implication
before doing so.

The backend now reads its MySQL password from `DB_PASSWORD`. For local
non-containerized backend development, put this value in `1_backend/.env` (the
root `.gitignore` excludes `.env` files) before starting the API.

## 2. Run locally with Docker Compose (optional)

From the repository root, create a local environment file and enter two
different database passwords and a separate RabbitMQ password when prompted.
Keep `.env` private; it is ignored by Git.

```sh
umask 077
read -rsp "Application database password: " DB_PASSWORD; printf '\n'
read -rsp "MySQL root password: " MYSQL_ROOT_PASSWORD; printf '\n'
read -rsp "RabbitMQ password: " RABBITMQ_PASSWORD; printf '\n'
printf 'DB_PASSWORD=%s\nMYSQL_ROOT_PASSWORD=%s\nRABBITMQ_USER=pdfworker\nRABBITMQ_PASSWORD=%s\n' \
  "$DB_PASSWORD" "$MYSQL_ROOT_PASSWORD" "$RABBITMQ_PASSWORD" > .env
unset DB_PASSWORD MYSQL_ROOT_PASSWORD RABBITMQ_PASSWORD
docker compose up --build
```

Visit <http://localhost:4802>. The frontend proxies API calls to the backend,
and Docker Compose waits for MySQL and the API health checks before starting
dependent services.

The PDF request page queues jobs in RabbitMQ. The worker is started with the
rest of the stack, generates the PDF, and saves it to the shared `pdf-job-data`
volume. The frontend polls the API and downloads the PDF when the worker marks
the job ready. Failed jobs are retried three times, then moved to the durable
`pdf-requests.failed` queue. RabbitMQ's database is stored in the named
`rabbitmq-data` volume.

Useful Compose commands:

```sh
docker compose ps
docker compose logs -f
docker compose logs -f example-backend
docker compose restart example-backend
docker compose down
```

`docker compose down` keeps the named database and RabbitMQ volumes. To
permanently erase local database and queued-job data, use
`docker compose down -v`.

## 3. Create Docker Hub repositories and publish images

Create public repositories named `example-backend` and `example-frontend` in
the Docker Hub account/organization `muksitur`. Authenticate locally; Docker
prompts for a password or access token, which must not be committed or pasted
into source files:

```sh
docker login --username muksitur
docker build -t muksitur/example-backend:1.0.3 -f 1_backend/Dockerfile 1_backend
docker build -t muksitur/example-frontend:0.1.9 -f 2_frontend/Dockerfile 2_frontend
docker push muksitur/example-backend:1.0.3
docker push muksitur/example-frontend:0.1.9
```

The Kubernetes manifests use those same image names and tags. If you publish
another version, update the image tag in `k8s/example-stack.yaml` before
applying it.

To test Minikube before publishing, skip `docker login` and `docker push`, and
load the locally built images into Minikube after starting the cluster:

```sh
minikube image load --profile=example-k8s muksitur/example-backend:1.0.3
minikube image load --profile=example-k8s muksitur/example-frontend:0.1.9
```

The manifests use `IfNotPresent`, so Kubernetes uses those loaded images. A
different machine must pull the public images from Docker Hub.

## 4. Start Minikube and create the database secret

This Ubuntu 20.04 host runs kernel 5.4. The current Minikube base image
includes a `runc` version incompatible with that kernel, so use the compatible
base image and the separate `example-k8s` profile:

```sh
minikube start --profile=example-k8s --driver=docker \
  --container-runtime=containerd \
  --base-image=gcr.io/k8s-minikube/kicbase:v0.0.50 \
  --kubernetes-version=v1.37.0 --cpus=2 --memory=2200 --preload=false
kubectl --context=example-k8s get nodes
```

The application and its database are in the `example-k8s` profile, not the
separate `minikube` profile. Always specify `--profile=example-k8s` for
Minikube lifecycle commands, or select it as the default profile with
`minikube profile example-k8s`. After starting it, confirm
`kubectl config current-context` is `example-k8s`; otherwise add
`--context=example-k8s` to Kubernetes commands.

If Kubernetes binary downloads fail from inside the Minikube node with an
IPv6 connection error, disable IPv6 in that node and retry the same start
command:

```sh
docker exec --user root example-k8s sysctl \
  -w net.ipv6.conf.all.disable_ipv6=1 \
  -w net.ipv6.conf.default.disable_ipv6=1
minikube start --profile=example-k8s
```

Create the namespace and a Kubernetes Secret using passwords entered without
echoing them. Do not put credentials in the YAML manifest or source control:

```sh
kubectl --context=example-k8s create namespace example
read -rsp "Application database password: " DB_PASSWORD; printf '\n'
read -rsp "MySQL root password: " MYSQL_ROOT_PASSWORD; printf '\n'
kubectl --context=example-k8s -n example create secret generic example-db \
  --from-literal=DB_PASSWORD="$DB_PASSWORD" \
  --from-literal=MYSQL_ROOT_PASSWORD="$MYSQL_ROOT_PASSWORD"
unset DB_PASSWORD MYSQL_ROOT_PASSWORD
```

Create the RabbitMQ credential file locally. It is Git-ignored; keep it private
and back it up securely because the RabbitMQ password must continue to match
its persistent data directory:

```sh
mkdir -p rabbitmq
if [ ! -s rabbitmq/.env ]; then
  (umask 077; printf 'RABBITMQ_USER=pdfworker\nRABBITMQ_PASSWORD=%s\n' \
    "$(openssl rand -hex 24)" > rabbitmq/.env)
fi
kubectl --context=example-k8s -n example create secret generic rabbitmq-auth \
  --from-env-file=rabbitmq/.env --dry-run=client -o yaml | kubectl --context=example-k8s apply -f -
```

For the first deployment, use a new Minikube cluster or ensure the
`example-db` secret has the same passwords used when the MySQL data volume was
initialized. Changing the Secret does not change credentials inside an
already-initialized MySQL data directory.

## 5. Deploy and open the LoadBalancer

```sh
kubectl --context=example-k8s apply -f k8s/example-stack.yaml
kubectl --context=example-k8s -n example get pods -w
kubectl --context=example-k8s -n example rollout status statefulset/mysql --timeout=5m
kubectl --context=example-k8s -n example rollout status statefulset/rabbitmq --timeout=5m
kubectl --context=example-k8s -n example rollout status deployment/example-backend --timeout=5m
kubectl --context=example-k8s -n example rollout status deployment/example-pdf-worker --timeout=5m
kubectl --context=example-k8s -n example rollout status deployment/example-frontend --timeout=5m
kubectl --context=example-k8s -n example get deployments,services,pvc
```

On Linux, keep this running in a separate terminal to make Minikube's
LoadBalancer IP reachable:

```sh
minikube tunnel --profile=example-k8s
```

Run Minikube as your normal Linux user. The tunnel may prompt for permission
to add the host route; do not run the whole command with `sudo` or from a root
shell, since that uses a different Minikube home and can leave root-owned files
in your profile.

Then find the frontend address:

```sh
kubectl --context=example-k8s -n example get service example-frontend
minikube service --profile=example-k8s example-frontend -n example --url
```

Open the `EXTERNAL-IP` from the Service (or the URL printed by Minikube) in a
browser. The LoadBalancer sends traffic to the three frontend pods; Nginx
forwards `/example/` API requests to the internal backend Service. MySQL is
not exposed outside the cluster.

For this `example-k8s` profile, the current application LoadBalancer URL is
[http://10.106.47.6/](http://10.106.47.6/). Open it while the profile is
running and `minikube tunnel --profile=example-k8s` is active. If the address
changes, check the `EXTERNAL-IP` of the `example-frontend` Service above.

## 6. Observe, update, and clean up

### Redeploy backend or frontend code changes

Run these commands from the repository root in the **same terminal**. They
create a unique image tag for this deployment, update both manifests, rebuild
and restart the Docker Compose services, then load the images and roll out the
Kubernetes deployments. This avoids reusing an old image with Kubernetes'
`IfNotPresent` policy. Docker Compose keeps its named volumes; do not use
`docker compose down -v`.

```sh
# Ensure the existing Minikube profile is running; this preserves its data.
minikube start --profile=example-k8s

# Generate one unique tag and retain it in this terminal for the commands below.
DEPLOY_TAG="$(date -u +%Y%m%d%H%M%S)"

# Update backend and frontend image tags in both deployment manifests.
sed -i -E "s#(muksitur/example-backend:)[^[:space:]]+#\\1${DEPLOY_TAG}#g; s#(muksitur/example-frontend:)[^[:space:]]+#\\1${DEPLOY_TAG}#g" docker-compose.yml k8s/example-stack.yaml

# Build changed images and run the Docker Compose services.
docker compose up -d --build

# Check that the Docker services are running and healthy.
docker compose ps

# Copy the newly built backend image into the Minikube container runtime.
minikube image load --profile=example-k8s "muksitur/example-backend:${DEPLOY_TAG}"

# Copy the newly built frontend image into the Minikube container runtime.
minikube image load --profile=example-k8s "muksitur/example-frontend:${DEPLOY_TAG}"

# Apply the updated image tags and configuration to the existing cluster.
kubectl --context=example-k8s apply -f k8s/example-stack.yaml

# Wait for the backend deployment to become ready.
kubectl --context=example-k8s -n example rollout status deployment/example-backend --timeout=5m

# Wait for the PDF worker deployment to become ready.
kubectl --context=example-k8s -n example rollout status deployment/example-pdf-worker --timeout=5m

# Wait for the frontend deployment to become ready.
kubectl --context=example-k8s -n example rollout status deployment/example-frontend --timeout=5m

# Show the Minikube frontend LoadBalancer address and deployment state.
kubectl --context=example-k8s -n example get deployments,services,pvc
```

The worker uses the backend image, so both backend and worker update together.
If only one codebase changed, the commands still deploy both images; this keeps
the manifests and running services consistent. No Grafana command is needed
for application code updates.

To make the Minikube LoadBalancer reachable from the host, run this in a
**separate terminal** and leave it running. The tunnel is not required for
building or deploying images:

```sh
# Establish the host route to Minikube LoadBalancer services.
minikube tunnel --profile=example-k8s
```

With the tunnel active, open the `EXTERNAL-IP` shown by
`kubectl get service example-frontend` in a browser. For this profile it is
usually [http://10.106.47.6/](http://10.106.47.6/); verify the current address
because it can change.

### Grafana Kubernetes dashboard

The monitoring stack deploys Prometheus, kube-state-metrics, and Grafana in a
separate `monitoring` namespace. Its **Example Kubernetes** dashboard shows
frontend/backend/MySQL readiness, pod restarts, CPU, memory, and separate
`1_backend` and `2_frontend` CRUD log panels. Alloy collects logs from only the
backend and frontend pods; Loki retains them for seven days. The frontend
reports its browser-side CRUD outcomes to its own Nginx pod log, so both
services' CRUD messages appear in Grafana and remain available with `kubectl
logs`.

The **PDF Request** page queues a job without requiring user input. The backend
returns HTTP 202 after RabbitMQ confirms the durable job. The worker
generates an exactly 10,000,000-byte PDF and writes it to the `pdf-job-data`
persistent volume. The frontend polls the status API and downloads the file
when ready. Job status and generated PDFs survive pod restarts and routine
deployments; they are retained until manually removed.

The separate CV/cover-letter tailoring option is currently configured for
Docker Compose only. It uses the optional local Ollama Compose profile; no
Ollama workload or model endpoint is configured in this Minikube manifest.
This keeps the Kubernetes deployment from unexpectedly downloading or running
a multi-gigabyte model.

Create the Grafana admin Secret once before applying the monitoring stack. This
creates a local-only random password and does not display it:

```sh
mkdir -p monitoring
if [ ! -s monitoring/.env ]; then
  (umask 077; printf 'GF_SECURITY_ADMIN_PASSWORD=%s\n' "$(openssl rand -hex 24)" > monitoring/.env)
fi
kubectl --context=example-k8s create namespace monitoring --dry-run=client -o yaml | kubectl apply -f -
kubectl --context=example-k8s -n monitoring create secret generic grafana-admin \
  --from-env-file=monitoring/.env --dry-run=client -o yaml | kubectl --context=example-k8s apply -f -
```

Grafana sign-in credentials are:

- **Username:** `admin`
- **Password:** the `GF_SECURITY_ADMIN_PASSWORD` value in the local,
  Git-ignored `monitoring/.env` file at the repository root.

The cluster also stores a copy in the Kubernetes Secret `grafana-admin` in the
`monitoring` namespace. Keep `monitoring/.env` private and back it up securely;
routine deployments should reuse it rather than generate a new password.

Apply the stack and wait for its workloads:

```sh
kubectl --context=example-k8s apply -f k8s/monitoring-stack.yaml
kubectl --context=example-k8s -n monitoring rollout status deployment/prometheus
kubectl --context=example-k8s -n monitoring rollout status deployment/grafana
kubectl --context=example-k8s -n monitoring rollout status deployment/loki
kubectl --context=example-k8s -n monitoring rollout status deployment/alloy
```

After `minikube tunnel --profile=example-k8s` is running, open the application
at [http://10.106.47.6/](http://10.106.47.6/) and click the orange Grafana
icon in the `2_frontend` sidebar header. Its tooltip says **Grafana dashboard**;
the dashboard opens in a new tab at `/grafana/d/example-kubernetes/example-kubernetes`.
Sign in as `admin` with the password in the ignored `monitoring/.env` file.

If you need to open Grafana without the frontend LoadBalancer, use a local-only
port-forward from a terminal on this computer:

```sh
kubectl --context=example-k8s -n monitoring port-forward service/grafana 3000:3000
```

While that command remains running, open
<http://localhost:3000/d/example-kubernetes/example-kubernetes> in this
computer's browser. The first log panel shows `[CRUD]` entries from
`1_backend`; the second shows `[CRUD]` entries from `2_frontend`. The
port-forward is local to this computer; press Ctrl+C in its terminal when
finished. Prometheus, Loki, and Grafana data are stored on persistent volume
claims. Routine manifest updates and pod rollouts preserve existing claims;
avoid deleting PVCs or the Minikube profile if you need to retain their data.

The stack requires this Secret and the `monitoring/.env` file on first
installation. The manifest does not include credentials. `monitoring/.env` is
ignored by Git; back it up securely if you want to retain the Grafana password.

```sh
kubectl --context=example-k8s -n example get pods -o wide
kubectl --context=example-k8s -n example describe pod <pod-name>
kubectl --context=example-k8s -n example logs deployment/example-backend
kubectl --context=example-k8s -n example logs deployment/example-pdf-worker
kubectl --context=example-k8s -n example logs statefulset/rabbitmq
kubectl --context=example-k8s -n example logs statefulset/mysql
kubectl --context=example-k8s -n example get events --sort-by=.lastTimestamp
```

Stop the cluster but keep its data:

```sh
minikube stop --profile=example-k8s
minikube start --profile=example-k8s
kubectl --context=example-k8s -n example get pvc mysql-data-mysql-0
kubectl --context=example-k8s -n example get pvc rabbitmq-data-rabbitmq-0
kubectl --context=example-k8s -n example get pvc pdf-job-data
```

Persistence was verified by stopping and restarting `example-k8s`: the MySQL
claim remained bound and the existing database tables/data were still present.
RabbitMQ stores durable PDF jobs on its own persistent claim; the `pdf-job-data`
claim retains generated PDFs and their status records.
The application data belongs to this profile, so if it appears missing, first
check that commands target `example-k8s` rather than the separate `minikube`
profile. Stopping the profile preserves its data; deleting the namespace or
Minikube profile does not.

Remove this stack and its persistent application data (this permanently deletes
the database, queued jobs, and generated PDFs):

```sh
kubectl --context=example-k8s delete namespace example
```

## Add another service

Keep each independently deployable service in its own container. For a new
service, add a Dockerfile, build and publish its own image, then add a
Kubernetes Deployment and internal ClusterIP Service in
`k8s/example-stack.yaml`. Add its environment/configuration through ConfigMaps
or Secrets rather than baking credentials into the image. If the browser must
call it, either route a path to its Service in
`2_frontend/nginx/default.conf.template` and rebuild the frontend image, or
intentionally expose it with an ingress or LoadBalancer. Add health probes,
resource requests, and persistent storage only where that service needs them.
Add the corresponding service to
`docker-compose.yml` for convenient local testing.

Prefer one primary application service per container; the frontend, API, and
database are deliberately separate here. Kubernetes scales the stateless
frontend replicas independently. The API remains at one replica because this
application starts in-process task/story timers; multiple API replicas could
run duplicate background work. MySQL is a single local-learning instance, not
a highly-available production database.

## Important security and operational notes

- Public Docker Hub images expose application code, never passwords. Use
  private repositories if the code itself must not be public.
- Kubernetes Secrets are base64-encoded by default, not encrypted just by
  encoding. Restrict cluster access and use a production secret manager and
  encryption-at-rest for real deployments.
- Minikube and the included single-node database are for local learning. A
  production cluster needs an appropriately managed database, TLS, backups,
  monitoring, access controls, and an ingress/load-balancer solution.
