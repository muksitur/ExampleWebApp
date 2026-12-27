import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const execFileAsync = promisify(execFile);
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const RUNTIME_DIR = path.join(PROJECT_ROOT, ".mcp-runtime");
const KUBE_CONTEXT = "example-k8s";
const KUBE_NAMESPACE = "example";
const MANIFEST_PATH = path.join(PROJECT_ROOT, "k8s/example-stack.yaml");
const API_ACTIONS = [
	"health",
	"list_todos",
	"list_stories",
	"list_tasks",
	"queue_pdf",
	"pdf_status",
] as const;
const DB_TABLES = ["Todos", "Stories", "Tasks"] as const;
const LOG_TARGETS = ["docker", "minikube"] as const;
const LOG_SERVICES = ["backend", "frontend", "worker", "mysql", "rabbitmq"] as const;
const SAFE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const TABLE_COUNT_QUERY =
	"SELECT COUNT(*) FROM Test.Todos UNION ALL " +
	"SELECT COUNT(*) FROM Test.Stories UNION ALL " +
	"SELECT COUNT(*) FROM Test.Tasks";
const DATABASE_SAMPLE_QUERIES = {
	Todos: (limit: number) =>
		`SELECT JSON_ARRAYAGG(JSON_OBJECT('UUID', UUID, 'Name', Name)) ` +
		`FROM (SELECT UUID, Name FROM Test.Todos LIMIT ${limit}) AS sample_rows`,
	Stories: (limit: number) =>
		`SELECT JSON_ARRAYAGG(JSON_OBJECT('UUID', UUID, 'Name', Name, 'Status', Status)) ` +
		`FROM (SELECT UUID, Name, Status FROM Test.Stories LIMIT ${limit}) AS sample_rows`,
	Tasks: (limit: number) =>
		`SELECT JSON_ARRAYAGG(JSON_OBJECT('UUID', UUID, 'StoryUUID', StoryUUID, ` +
		`'Name', Name, 'Estimate', Estimate, 'Status', Status)) ` +
		`FROM (SELECT UUID, StoryUUID, Name, Estimate, Status FROM Test.Tasks LIMIT ${limit}) AS sample_rows`,
} as const;
let minikubeDeploymentRunning = false;

type LogTarget = typeof LOG_TARGETS[number];
type LogService = typeof LOG_SERVICES[number];
type ApiAction = typeof API_ACTIONS[number];

function commandError(error: unknown): string {
	if (error && typeof error === "object") {
		const item = error as { stderr?: unknown; message?: unknown };
		if (typeof item.stderr === "string" && item.stderr.trim()) {
			return item.stderr.trim().slice(-4000);
		}
		if (typeof item.message === "string") {
			return item.message;
		}
	}
	return "The local operation failed.";
}

function quoteShellArgument(value: string) {
	return `'${value.replace(/'/g, "'\\''")}'`;
}

async function run(
	command: string,
	args: string[],
	timeout = 120_000
): Promise<string> {
	try {
		const { stdout, stderr } = await execFileAsync(command, args, {
			cwd: PROJECT_ROOT,
			timeout,
			maxBuffer: 2 * 1024 * 1024,
			env: process.env,
		});
		return [stdout, stderr].filter(Boolean).join("\n").trim();
	} catch (error) {
		throw new Error(`${command} failed: ${commandError(error)}`);
	}
}

function result(value: unknown) {
	const text = typeof value === "string" ? value : JSON.stringify(value, null, 2);
	return { content: [{ type: "text" as const, text: text || "Done." }] };
}

function failure(error: unknown) {
	const message = error instanceof Error ? error.message : "The operation failed.";
	return {
		isError: true,
		content: [{ type: "text" as const, text: message }],
	};
}

async function updateKubernetesImageTags(tag: string) {
	const original = await readFile(MANIFEST_PATH, "utf8");
	const backendMatches = original.match(/muksitur\/example-backend:[^\s'"]+/g) ?? [];
	const frontendMatches = original.match(/muksitur\/example-frontend:[^\s'"]+/g) ?? [];
	if (backendMatches.length !== 2 || frontendMatches.length !== 1) {
		throw new Error("Kubernetes manifest image references changed; refusing to rewrite it automatically.");
	}

	const updated = original
		.replace(/muksitur\/example-backend:[^\s'"]+/g, `muksitur/example-backend:${tag}`)
		.replace(/muksitur\/example-frontend:[^\s'"]+/g, `muksitur/example-frontend:${tag}`);
	const temporaryPath = `${MANIFEST_PATH}.${process.pid}.${Date.now()}.tmp`;
	await writeFile(temporaryPath, updated, { mode: 0o600 });
	await rename(temporaryPath, MANIFEST_PATH);
}

async function deployMinikube() {
	if (minikubeDeploymentRunning) {
		throw new Error("A Minikube deployment is already running in this MCP server.");
	}
	minikubeDeploymentRunning = true;
	try {
		const tag = `mcp-${Date.now()}`;
		await run("minikube", ["start", "--profile=example-k8s"], 600_000);
		await run("docker", [
			"build",
			"-t", `muksitur/example-backend:${tag}`,
			"-f", "1_backend/Dockerfile",
			"1_backend",
		], 600_000);
		await run("docker", [
			"build",
			"-t", `muksitur/example-frontend:${tag}`,
			"-f", "2_frontend/Dockerfile",
			"2_frontend",
		], 600_000);
		await run("minikube", [
			"image", "load", "--profile=example-k8s", `muksitur/example-backend:${tag}`,
		], 600_000);
		await run("minikube", [
			"image", "load", "--profile=example-k8s", `muksitur/example-frontend:${tag}`,
		], 600_000);
		await updateKubernetesImageTags(tag);
		await run("kubectl", [
			"--context=example-k8s", "apply", "-f", "k8s/example-stack.yaml",
		], 120_000);

		const rollouts = [
			"deployment/example-backend",
			"deployment/example-pdf-worker",
			"deployment/example-frontend",
		];
		const rolloutOutput: string[] = [];
		for (const resource of rollouts) {
			rolloutOutput.push(await run("kubectl", [
				"--context=example-k8s", "-n", "example", "rollout", "status",
				resource, "--timeout=5m",
			], 330_000));
		}
		return { tag, output: rolloutOutput.filter(Boolean) };
	} finally {
		minikubeDeploymentRunning = false;
	}
}

async function withMinikubeApi<T>(request: (baseUrl: string) => Promise<T>): Promise<T> {
	const port = 14880;
	const forward = spawn("kubectl", [
		"--context=example-k8s", "-n", KUBE_NAMESPACE, "port-forward",
		"--address", "127.0.0.1", "service/example-backend", `${port}:4800`,
	], {
		cwd: PROJECT_ROOT,
		stdio: "ignore",
	});

	try {
		let ready = false;
		for (let attempt = 0; attempt < 30; attempt += 1) {
			if (forward.exitCode !== null) {
				throw new Error("Kubernetes API port-forward exited before becoming ready.");
			}
			try {
				const response = await fetch(`http://127.0.0.1:${port}/example/v1/healthz`);
				if (response.ok || response.status === 503) {
					ready = true;
					break;
				}
			} catch {
				await delay(250);
			}
		}
		if (!ready) {
			throw new Error("Could not establish a local port-forward to the Minikube API.");
		}
		return await request(`http://127.0.0.1:${port}`);
	} finally {
		if (forward.exitCode === null) {
			forward.kill("SIGTERM");
			await Promise.race([
				new Promise<void>((resolve) => forward.once("exit", () => resolve())),
				delay(2_000),
			]);
			if (forward.exitCode === null) {
				forward.kill("SIGKILL");
			}
		}
	}
}

async function requestApi(
	target: LogTarget,
	action: ApiAction,
	requestId?: string
) {
	const endpoints: Record<Exclude<ApiAction, "pdf_status">, { method: string; path: string }> = {
		health: { method: "GET", path: "/example/v1/healthz" },
		list_todos: { method: "GET", path: "/example/v1/todo/read-all" },
		list_stories: { method: "GET", path: "/example/v1/story/read-all" },
		list_tasks: { method: "GET", path: "/example/v1/task/read-all" },
		queue_pdf: { method: "POST", path: "/example/v1/pdf-requests" },
	};
	if (action === "pdf_status" && (!requestId || !SAFE_ID.test(requestId))) {
		throw new Error("A valid requestId UUID is required for pdf_status.");
	}
	const endpoint = action === "pdf_status"
		? { method: "GET", path: `/example/v1/pdf-requests/${requestId}` }
		: endpoints[action];
	const perform = async (baseUrl: string) => {
		const response = await fetch(`${baseUrl}${endpoint.path}`, {
			method: endpoint.method,
			headers: { Accept: "application/json" },
			signal: AbortSignal.timeout(15_000),
		});
		const body = await response.text();
		if (body.length > 100_000) {
			throw new Error("API response exceeded the 100 KB output limit.");
		}
		let data: unknown = body;
		try {
			data = body ? JSON.parse(body) : null;
		} catch {
			// Preserve non-JSON API responses as text for the caller.
		}
		if (!response.ok) {
			throw new Error(`API returned HTTP ${response.status}: ${typeof data === "string" ? data : JSON.stringify(data)}`);
		}
		return { status: response.status, data };
	};

	if (target === "minikube") {
		return withMinikubeApi(perform);
	}
	const script =
		"const r=await fetch('http://127.0.0.1:4800'+process.env.MCP_API_PATH," +
		"{method:process.env.MCP_API_METHOD,headers:{Accept:'application/json'}," +
		"signal:AbortSignal.timeout(15000)});const body=await r.text();" +
		"if(body.length>100000)throw Error('API response exceeded the 100 KB output limit.');" +
		"let data;try{data=body?JSON.parse(body):null}catch{data=body}" +
		"process.stdout.write(JSON.stringify({status:r.status,data}));";
	const output = await run("docker", [
		"compose", "exec", "-T",
		"-e", `MCP_API_PATH=${endpoint.path}`,
		"-e", `MCP_API_METHOD=${endpoint.method}`,
		"example-backend", "node", "-e", script,
	]);
	const response = JSON.parse(output) as { status: number; data: unknown };
	if (response.status < 200 || response.status >= 300) {
		throw new Error(`API returned HTTP ${response.status}: ${JSON.stringify(response.data)}`);
	}
	return response;
}

async function inspectDatabase(target: LogTarget) {
	const query = `MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -Nse '${TABLE_COUNT_QUERY}'`;
	const output = target === "docker"
		? await run("docker", [
			"compose", "exec", "-T", "mysql", "sh", "-c", query,
		])
		: await run("kubectl", [
			"--context=example-k8s", "-n", KUBE_NAMESPACE, "exec", "mysql-0", "--",
			"sh", "-c", query,
		]);
	return {
		target,
		database: "Test",
		operation: "read-only table row counts",
		tables: output.split(/\r?\n/).filter(Boolean).map((count, index) => {
			return { table: DB_TABLES[index], rows: Number(count) };
		}),
	};
}

async function queryDatabaseRows(target: LogTarget, table: keyof typeof DATABASE_SAMPLE_QUERIES, limit: number) {
	const query = DATABASE_SAMPLE_QUERIES[table](limit);
	const output = target === "docker"
		? await run("docker", [
			"compose", "exec", "-T", "mysql", "sh", "-c",
			`MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -Nse ${quoteShellArgument(query)}`,
		])
		: await run("kubectl", [
			"--context=example-k8s", "-n", KUBE_NAMESPACE, "exec", "mysql-0", "--",
			"sh", "-c", `MYSQL_PWD="$MYSQL_ROOT_PASSWORD" mysql -uroot -Nse ${quoteShellArgument(query)}`,
		]);
	const rows = output.trim() && output.trim() !== "NULL" ? JSON.parse(output.trim()) : [];
	return {
		target,
		database: "Test",
		table,
		limit,
		note: "Selected fields only; Description values are not returned.",
		rows,
	};
}

async function getApplicationLogs(target: LogTarget, service: LogService, lines: number) {
	const count = String(lines);
	if (target === "docker") {
		const serviceNames: Record<LogService, string> = {
			backend: "example-backend",
			frontend: "example-frontend",
			worker: "example-pdf-worker",
			mysql: "mysql",
			rabbitmq: "rabbitmq",
		};
		return run("docker", [
			"compose", "logs", "--no-color", `--tail=${count}`, serviceNames[service],
		]);
	}

	const resources: Record<LogService, string> = {
		backend: "deployment/example-backend",
		frontend: "deployment/example-frontend",
		worker: "deployment/example-pdf-worker",
		mysql: "pod/mysql-0",
		rabbitmq: "statefulset/rabbitmq",
	};
	return run("kubectl", [
		"--context=example-k8s", "-n", KUBE_NAMESPACE, "logs",
		resources[service], `--tail=${count}`,
	]);
}

async function getWorkloadHealth(target: LogTarget) {
	if (target === "docker") {
		return run("docker", ["compose", "ps", "--all"]);
	}
	return run("kubectl", [
		"--context=example-k8s", "-n", KUBE_NAMESPACE, "get",
		"pods,deployments,statefulsets,services,pvc", "-o", "wide",
	]);
}

async function main() {
	await mkdir(RUNTIME_DIR, { recursive: true, mode: 0o700 });
	const server = new McpServer({
		name: "examplewebapp-local-ops",
		version: "0.1.0",
	});

	server.registerTool("start_local_stack", {
		description: "Start the full Docker Compose stack, including the backend, frontend, worker, MySQL, and RabbitMQ. Publishes the frontend at localhost:4802; backend port 4800 is internal to Docker. Preserves named volumes.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await run("docker", ["compose", "up", "-d"], 300_000));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("stop_local_stack", {
		description: "Stop this repository's Docker Compose services without deleting containers, volumes, or data.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await run("docker", ["compose", "stop"], 180_000));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("stop_local_app", {
		description: "Stop only the Docker Compose backend and frontend services. This frees the frontend's localhost:4802 port and leaves MySQL, RabbitMQ, the PDF worker, and volumes running. Does not stop host-native npm processes.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await run("docker", [
				"compose", "stop", "example-backend", "example-frontend",
			], 180_000));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("deploy_docker_changes", {
		description: "Build and start the full Docker Compose stack. Publishes the frontend at localhost:4802; backend port 4800 is internal to Docker. Does not remove volumes.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await run("docker", ["compose", "up", "-d", "--build"], 900_000));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("deploy_minikube_changes", {
		description: "Starts the fixed example-k8s Minikube profile if stopped and leaves it running; builds fresh tagged images and deploys to the example namespace. This edits k8s/example-stack.yaml image tags. Does not start the LoadBalancer tunnel or delete persistent claims.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await deployMinikube());
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("stop_minikube", {
		description: "Stop the fixed example-k8s Minikube profile without deleting the cluster, Kubernetes resources, or persistent volumes. Does not stop Docker Compose services or manage a separate Minikube tunnel process.",
		inputSchema: {},
	}, async () => {
		try {
			return result(await run("minikube", [
				"stop", "--profile=example-k8s",
			], 300_000));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("inspect_database", {
		description: "Read-only inspection of the local Docker or fixed example-k8s MySQL database. Returns row counts for the allow-listed Todos, Stories, and Tasks tables; does not accept SQL or return record contents.",
		inputSchema: { target: z.enum(LOG_TARGETS) },
	}, async ({ target }) => {
		try {
			return result(await inspectDatabase(target));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("query_database_rows", {
		description: "Run a bounded read-only sample query against one allow-listed table. Returns at most 20 selected rows and may include local project data; do not expose sensitive records to an AI host.",
		inputSchema: {
			target: z.enum(LOG_TARGETS),
			table: z.enum(DB_TABLES),
			limit: z.number().int().min(1).max(20).default(10),
		},
	}, async ({ target, table, limit }) => {
		try {
			return result(await queryDatabaseRows(target, table, limit));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("api_request", {
		description: "Call an allow-listed application health, list, PDF queue, or PDF status endpoint. Targets are the local Docker backend or the fixed Minikube backend via temporary localhost port-forward; no arbitrary URL or HTTP method is accepted. List responses may contain project data.",
		inputSchema: {
			target: z.enum(LOG_TARGETS),
			action: z.enum(API_ACTIONS),
			requestId: z.string().optional(),
		},
	}, async ({ target, action, requestId }) => {
		try {
			return result(await requestApi(target, action, requestId));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("get_application_logs", {
		description: "Read a bounded tail of logs for an allow-listed application service from local Docker Compose or the fixed example Minikube namespace.",
		inputSchema: {
			target: z.enum(LOG_TARGETS),
			service: z.enum(LOG_SERVICES),
			lines: z.number().int().min(1).max(300).default(100),
		},
	}, async ({ target, service, lines }) => {
		try {
			return result(await getApplicationLogs(target, service, lines));
		} catch (error) {
			return failure(error);
		}
	});

	server.registerTool("get_workload_health", {
		description: "Check Docker Compose container state or Kubernetes pod/deployment/statefulset/service/PVC state for this project.",
		inputSchema: { target: z.enum(LOG_TARGETS) },
	}, async ({ target }) => {
		try {
			return result(await getWorkloadHealth(target));
		} catch (error) {
			return failure(error);
		}
	});

	const transport = new StdioServerTransport();
	await server.connect(transport);
}

void main().catch((error: unknown) => {
	process.stderr.write(`MCP server failed to start: ${commandError(error)}\n`);
	process.exitCode = 1;
});
