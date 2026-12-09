import axios from "axios";
import { createStore, type Dispatch } from "redux";

const baseUrl = "http://localhost:4800/example/v1";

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

function errorMessage(error: unknown): string {
	if (axios.isAxiosError(error)) {
		return error.response?.data?.message ?? error.message;
	}
	return error instanceof Error ? error.message : "An unexpected error occurred";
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
			payload: { message: errorMessage(error), kind: "error" },
		});
	}
}

export function loadTodos(dispatch: AppDispatch = store.dispatch) {
	return reportResult(dispatch, async () => {
		const response = await axios.get(`${baseUrl}/todo/read-all`);
		dispatch({ type: "todos/loaded", payload: response.data.data });
	});
}

export function loadStoriesAndTasks(dispatch: AppDispatch = store.dispatch) {
	return reportResult(dispatch, async () => {
		const [stories, tasks] = await Promise.all([
			axios.get(`${baseUrl}/story/read-all`),
			axios.get(`${baseUrl}/task/read-all`),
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
		const response = await axios.post(`${baseUrl}/todo`, payload);
		const todos = await axios.get(`${baseUrl}/todo/read-all`);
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
		const response = await axios.put(`${baseUrl}/todo/${uuid}`, payload);
		const todos = await axios.get(`${baseUrl}/todo/read-all`);
		store.dispatch({ type: "todos/loaded", payload: todos.data.data });
		return response.data.message;
	});
}

export function deleteTodo(uuid: string) {
	return reportResult(store.dispatch, async () => {
		const response = await axios.delete(`${baseUrl}/todo/${uuid}`);
		const todos = await axios.get(`${baseUrl}/todo/read-all`);
		store.dispatch({ type: "todos/loaded", payload: todos.data.data });
		return response.data.message;
	});
}

export function createStoryWithTasks(values: {
	name: string;
	tasks: { name: string; estimate: number }[];
}) {
	return reportResult(store.dispatch, async () => {
		const story = await axios.post(`${baseUrl}/story`, { Name: values.name });
		for (const task of values.tasks) {
			await axios.post(`${baseUrl}/task`, {
				Name: task.name,
				Estimate: task.estimate,
				StoryUUID: story.data.object.UUID,
			});
		}
		const [stories, tasks] = await Promise.all([
			axios.get(`${baseUrl}/story/read-all`),
			axios.get(`${baseUrl}/task/read-all`),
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
		const response = await axios.delete(`${baseUrl}/story/${uuid}`);
		for (const task of relatedTasks) {
			await axios.delete(`${baseUrl}/task/${task.UUID}`);
		}
		const [stories, tasks] = await Promise.all([
			axios.get(`${baseUrl}/story/read-all`),
			axios.get(`${baseUrl}/task/read-all`),
		]);
		store.dispatch({ type: "stories/loaded", payload: stories.data.data });
		store.dispatch({ type: "tasks/loaded", payload: tasks.data.data });
		return response.data.message;
	});
}
