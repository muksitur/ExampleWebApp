import axios from "axios";
import type { AxiosResponse } from "axios";
import { createStore } from "redux";
import type { Dispatch } from "redux";

const baseUrl = "/example/v1";

export interface Todo {
	UUID: string;
	Name: string;
	Description?: string;
}

export interface Story {
	UUID: string;
	Name: string;
	Status: string;
}

export interface Task {
	UUID: string;
	StoryUUID: string;
	Name: string;
	Estimate: number;
	Status: string;
}

export type PdfJobStatus = "queued" | "processing" | "ready" | "failed";

export interface PdfRequestResponse {
	requestId: string;
	status: PdfJobStatus;
	message: string;
	kind?: "dummy" | "tailored";
}

export interface PdfStatusResponse {
	requestId: string;
	status: PdfJobStatus;
	kind?: "dummy" | "tailored";
	message?: string;
}

export interface AppState {
	todos: Todo[];
	stories: Story[];
	tasks: Task[];
	toast: { message: string; kind: "success" | "error" } | null;
}

type AppAction =
	| { type: "todos/loaded"; payload: Todo[] }
	| { type: "stories/loaded"; payload: Story[] }
	| { type: "tasks/loaded"; payload: Task[] }
	| { type: "toast/show"; payload: AppState["toast"] }
	| { type: "toast/clear" };

const initialState: AppState = {
	todos: [],
	stories: [],
	tasks: [],
	toast: null,
};

function reducer(state = initialState, action: AppAction): AppState {
	switch (action.type) {
		case "todos/loaded":
			return { ...state, todos: action.payload };
		case "stories/loaded":
			return { ...state, stories: action.payload };
		case "tasks/loaded":
			return { ...state, tasks: action.payload };
		case "toast/show":
			return { ...state, toast: action.payload };
		case "toast/clear":
			return { ...state, toast: null };
		default:
			return state;
	}
}

export const store = createStore(reducer);
export type RootState = ReturnType<typeof store.getState>;
type AppDispatch = Dispatch<AppAction>;

type CrudResource = "todo" | "story" | "task";
type CrudOperation = "create" | "read" | "update" | "delete";
type ListResponse<T> = { data: T[] };
type EntityResponse<T> = { message: string; object: T };

export function getApiErrorMessage(error: unknown): string {
	if (axios.isAxiosError(error)) {
		return error.response?.data?.message ?? error.message;
	}
	return error instanceof Error ? error.message : "An unexpected error occurred";
}

export async function createPdfRequest(): Promise<PdfRequestResponse> {
	const response = await axios.post<PdfRequestResponse>(`${baseUrl}/pdf-requests`);
	return response.data;
}

export async function createTailoredPdfRequest(
	formData: FormData
): Promise<PdfRequestResponse> {
	const response = await axios.post<PdfRequestResponse>(
		`${baseUrl}/pdf-requests/tailored`,
		formData
	);
	return response.data;
}

export async function getPdfRequestStatus(requestId: string): Promise<PdfStatusResponse> {
	const response = await axios.get<PdfStatusResponse>(
		`${baseUrl}/pdf-requests/${encodeURIComponent(requestId)}`
	);
	return response.data;
}

export async function downloadPdfRequest(requestId: string): Promise<Blob> {
	const response = await axios.get<Blob>(
		`${baseUrl}/pdf-requests/${encodeURIComponent(requestId)}/download`,
		{ responseType: "blob" }
	);
	return response.data;
}

export async function downloadTailoredPdfRequest(
	requestId: string,
	document: "cv" | "cover-letter"
): Promise<Blob> {
	const response = await axios.get<Blob>(
		`${baseUrl}/pdf-requests/${encodeURIComponent(
			requestId
		)}/download/${document}`,
		{ responseType: "blob" }
	);
	return response.data;
}

function responseMessage(data: unknown): string | undefined {
	if (data && typeof data === "object") {
		const message = Reflect.get(data, "message");
		if (typeof message === "string") {
			return message;
		}
	}
	return undefined;
}

function forwardFrontendCrudLog(
	resource: CrudResource,
	operation: CrudOperation,
	outcome: "succeeded" | "failed",
	status: number | undefined,
	detail?: string
): void {
	try {
		const safeDetail = (detail ?? "")
			.slice(0, 256)
			.replace(/[^A-Za-z0-9_.-]/g, "_");
		const query = new URLSearchParams({
			resource,
			operation,
			outcome,
			status: status === undefined ? "unknown" : String(status),
			detail: safeDetail,
		});
		if (!navigator.sendBeacon(`/frontend-crud-log?${query}`)) {
			console.error("[CRUD] frontend log could not be queued for collection", {
				resource,
				operation,
				outcome,
				status,
			});
		}
	} catch (error) {
		console.error("[CRUD] frontend log could not be forwarded for collection", error);
	}
}

async function logCrudRequest<T>(
	resource: CrudResource,
	operation: CrudOperation,
	request: () => Promise<AxiosResponse<T>>
): Promise<AxiosResponse<T>> {
	try {
		const response = await request();
		const message = `[CRUD] ${resource} ${operation}`;
		const responseText = responseMessage(response.data);
		if (response.status < 400) {
			console.log(`${message} succeeded`, {
				status: response.status,
				message: responseText,
			});
			forwardFrontendCrudLog(resource, operation, "succeeded", response.status, responseText);
		} else {
			console.error(`${message} failed`, {
				status: response.status,
				message: responseText,
			});
			forwardFrontendCrudLog(resource, operation, "failed", response.status, responseText);
		}
		return response;
	} catch (error) {
		const status = axios.isAxiosError(error) ? error.response?.status : undefined;
		const messageText = getApiErrorMessage(error);
		console.error(`[CRUD] ${resource} ${operation} failed`, {
			status,
			message: messageText,
		});
		forwardFrontendCrudLog(resource, operation, "failed", status, messageText);
		throw error;
	}
}

async function reportResult(
	dispatch: AppDispatch,
	operation: () => Promise<string | void>
) {
	try {
		const message = await operation();
		if (message) {
			dispatch({
				type: "toast/show",
				payload: { message, kind: "success" },
			});
		}
	} catch (error) {
		dispatch({
			type: "toast/show",
			payload: { message: getApiErrorMessage(error), kind: "error" },
		});
	}
}

export function loadTodos(dispatch: AppDispatch = store.dispatch) {
	return reportResult(dispatch, async () => {
		const response = await logCrudRequest<ListResponse<Todo>>("todo", "read", () =>
			axios.get(`${baseUrl}/todo/read-all`)
		);
		dispatch({ type: "todos/loaded", payload: response.data.data });
	});
}

export function loadStoriesAndTasks(dispatch: AppDispatch = store.dispatch) {
	return reportResult(dispatch, async () => {
		const [stories, tasks] = await Promise.all([
			logCrudRequest<ListResponse<Story>>("story", "read", () =>
				axios.get(`${baseUrl}/story/read-all`)
			),
			logCrudRequest<ListResponse<Task>>("task", "read", () =>
				axios.get(`${baseUrl}/task/read-all`)
			),
		]);
		dispatch({ type: "stories/loaded", payload: stories.data.data });
		dispatch({ type: "tasks/loaded", payload: tasks.data.data });
	});
}

export function createTodo(values: { name: string; description: string }) {
	return reportResult(store.dispatch, async () => {
		const payload: { Name: string; Description?: string } = {
			Name: values.name,
		};
		if (values.description) payload.Description = values.description;
		const response = await logCrudRequest<EntityResponse<Todo>>("todo", "create", () =>
			axios.post(`${baseUrl}/todo`, payload)
		);
		const todos = await logCrudRequest<ListResponse<Todo>>("todo", "read", () =>
			axios.get(`${baseUrl}/todo/read-all`)
		);
		store.dispatch({ type: "todos/loaded", payload: todos.data.data });
		return response.data.message;
	});
}

export function updateTodo(
	uuid: string,
	values: { name: string; description: string }
) {
	return reportResult(store.dispatch, async () => {
		const payload: { Name: string; Description?: string } = {
			Name: values.name,
		};
		if (values.description) payload.Description = values.description;
		const response = await logCrudRequest<EntityResponse<Todo>>("todo", "update", () =>
			axios.put(`${baseUrl}/todo/${uuid}`, payload)
		);
		const todos = await logCrudRequest<ListResponse<Todo>>("todo", "read", () =>
			axios.get(`${baseUrl}/todo/read-all`)
		);
		store.dispatch({ type: "todos/loaded", payload: todos.data.data });
		return response.data.message;
	});
}

export function deleteTodo(uuid: string) {
	return reportResult(store.dispatch, async () => {
		const response = await logCrudRequest<EntityResponse<Todo>>("todo", "delete", () =>
			axios.delete(`${baseUrl}/todo/${uuid}`)
		);
		const todos = await logCrudRequest<ListResponse<Todo>>("todo", "read", () =>
			axios.get(`${baseUrl}/todo/read-all`)
		);
		store.dispatch({ type: "todos/loaded", payload: todos.data.data });
		return response.data.message;
	});
}

export function createStoryWithTasks(values: {
	name: string;
	tasks: { name: string; estimate: number }[];
}) {
	return reportResult(store.dispatch, async () => {
		const story = await logCrudRequest<EntityResponse<Story>>("story", "create", () =>
			axios.post(`${baseUrl}/story`, { Name: values.name })
		);
		for (const task of values.tasks) {
			await logCrudRequest<EntityResponse<Task>>("task", "create", () =>
				axios.post(`${baseUrl}/task`, {
					Name: task.name,
					Estimate: task.estimate,
					StoryUUID: story.data.object.UUID,
				})
			);
		}
		const [stories, tasks] = await Promise.all([
			logCrudRequest<ListResponse<Story>>("story", "read", () =>
				axios.get(`${baseUrl}/story/read-all`)
			),
			logCrudRequest<ListResponse<Task>>("task", "read", () =>
				axios.get(`${baseUrl}/task/read-all`)
			),
		]);
		store.dispatch({ type: "stories/loaded", payload: stories.data.data });
		store.dispatch({ type: "tasks/loaded", payload: tasks.data.data });
		return story.data.message;
	});
}

export function deleteStory(uuid: string) {
	return reportResult(store.dispatch, async () => {
		const relatedTasks = store
			.getState()
			.tasks.filter((task) => task.StoryUUID === uuid);
		const response = await logCrudRequest<EntityResponse<Story>>("story", "delete", () =>
			axios.delete(`${baseUrl}/story/${uuid}`)
		);
		for (const task of relatedTasks) {
			await logCrudRequest<EntityResponse<Task>>("task", "delete", () =>
				axios.delete(`${baseUrl}/task/${task.UUID}`)
			);
		}
		const [stories, tasks] = await Promise.all([
			logCrudRequest<ListResponse<Story>>("story", "read", () =>
				axios.get(`${baseUrl}/story/read-all`)
			),
			logCrudRequest<ListResponse<Task>>("task", "read", () =>
				axios.get(`${baseUrl}/task/read-all`)
			),
		]);
		store.dispatch({ type: "stories/loaded", payload: stories.data.data });
		store.dispatch({ type: "tasks/loaded", payload: tasks.data.data });
		return response.data.message;
	});
}
