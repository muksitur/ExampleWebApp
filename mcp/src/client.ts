import path from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const PACKAGE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_ROOT = path.resolve(PACKAGE_DIR, "..");
const SERVER_PATH = path.join(PACKAGE_DIR, "build/server.js");
const TOOL_TIMEOUTS_MS: Record<string, number> = {
	start_local_stack: 6 * 60 * 1000,
	stop_local_stack: 4 * 60 * 1000,
	stop_local_app: 4 * 60 * 1000,
	start_local_ollama: 110 * 60 * 1000,
	stop_local_ollama: 4 * 60 * 1000,
	deploy_docker_changes: 110 * 60 * 1000,
	deploy_minikube_changes: 75 * 60 * 1000,
	stop_minikube: 6 * 60 * 1000,
};

function usage() {
	process.stderr.write(
		"Usage:\n" +
		"  npm run client -- list\n" +
		"  npm run client -- call <tool-name> '<arguments-json>'\n" +
		"Example:\n" +
		"  npm run client -- call get_workload_health '{\"target\":\"minikube\"}'\n"
	);
}

async function main() {
	const [command, toolName, rawArguments] = process.argv.slice(2);
	if (command !== "list" && command !== "call") {
		usage();
		process.exitCode = 2;
		return;
	}

	let argumentsValue: Record<string, unknown> = {};
	if (command === "call" && rawArguments) {
		const parsed: unknown = JSON.parse(rawArguments);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			throw new Error("Tool arguments must be a JSON object.");
		}
		argumentsValue = parsed as Record<string, unknown>;
	}
	if (command === "call" && !toolName) {
		usage();
		process.exitCode = 2;
		return;
	}

	const transport = new StdioClientTransport({
		command: process.execPath,
		args: [SERVER_PATH],
		cwd: PROJECT_ROOT,
		stderr: "inherit",
	});
	const client = new Client({ name: "examplewebapp-local-cli", version: "0.1.0" });

	try {
		await client.connect(transport);
		if (command === "list") {
			const tools = await client.listTools();
			process.stdout.write(`${JSON.stringify(tools.tools, null, 2)}\n`);
			return;
		}
		const timeout = TOOL_TIMEOUTS_MS[toolName!];
		if (timeout) {
			if (toolName === "deploy_docker_changes" || toolName === "deploy_minikube_changes") {
				process.stderr.write(
					`Waiting for ${toolName}; live deployment progress will be shown below.\n`
				);
			} else {
				process.stderr.write(
					`Waiting for ${toolName}; this may take up to ${Math.ceil(timeout / 60_000)} minutes.\n`
				);
			}
		}
		const toolResult = await client.callTool({
			name: toolName!,
			arguments: argumentsValue,
		}, undefined, timeout ? { timeout } : undefined);
		process.stdout.write(`${JSON.stringify(toolResult, null, 2)}\n`);
		if (toolResult.isError) {
			process.exitCode = 1;
		}
	} finally {
		await client.close();
	}
}

void main().catch((error: unknown) => {
	const message = error instanceof Error ? error.message : "MCP client failed.";
	process.stderr.write(`${message}\n`);
	process.exitCode = 1;
});
