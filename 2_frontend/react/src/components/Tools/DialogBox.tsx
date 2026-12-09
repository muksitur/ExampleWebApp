import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Story, Task, Todo } from "../../store/store";

export type DialogMode =
	| "createTodo"
	| "updateTodo"
	| "deleteTodo"
	| "createStory"
	| "deleteStory"
	| "viewStory";

type TodoValues = { name: string; description: string };
type StoryValues = {
	name: string;
	tasks: { name: string; estimate: number }[];
};

interface DialogBoxProps {
	mode: DialogMode;
	title: string;
	item?: Todo | Story;
	tasks?: Task[];
	onClose: () => void;
	onSubmit?: (values: TodoValues | StoryValues | undefined) => void;
	submitLabel?: string;
	children?: ReactNode;
}

export default function DialogBox({
	mode,
	title,
	item,
	tasks = [],
	onClose,
	onSubmit,
	submitLabel = "Confirm",
}: DialogBoxProps) {
	const [name, setName] = useState("");
	const [description, setDescription] = useState("");
	const [taskNames, setTaskNames] = useState([""]);
	const [taskEstimates, setTaskEstimates] = useState(["1"]);

	useEffect(() => {
		if (mode === "updateTodo" && item && "Description" in item) {
			setName(item.Name);
			setDescription(item.Description ?? "");
		} else {
			setName("");
			setDescription("");
		}
	}, [mode, item]);

	const submit = (event: FormEvent<HTMLFormElement>) => {
		event.preventDefault();
		if (mode === "createTodo" || mode === "updateTodo") {
			onSubmit?.({ name: name.trim(), description: description.trim() });
		} else if (mode === "createStory") {
			onSubmit?.({
				name: name.trim() || "Demo story",
				tasks: taskNames.map((taskName, index) => ({
					name: taskName.trim() || "Demo task",
					estimate: Math.max(1, Number(taskEstimates[index]) || 1),
				})),
			});
		} else {
			onSubmit?.(undefined);
		}
	};

	return (
		<div className="dialog-backdrop" onMouseDown={(event) => {
			if (event.target === event.currentTarget) onClose();
		}}>
			<section
				className="dialog"
				role="dialog"
				aria-modal="true"
				aria-labelledby="dialog-title"
			>
				<form onSubmit={submit}>
					<header className="dialog-header">
						<h2 id="dialog-title">{title}</h2>
						<button
							type="button"
							className="icon-button"
							onClick={onClose}
							aria-label="Close dialog"
						>
							×
						</button>
					</header>
					<div className="dialog-content">
						{(mode === "createTodo" || mode === "updateTodo") && (
							<>
								<label>
									Name
									<input
										autoFocus
										required
										value={name}
										onChange={(event) => setName(event.target.value)}
									/>
								</label>
								<label>
									Description
									<textarea
										rows={3}
										value={description}
										onChange={(event) => setDescription(event.target.value)}
									/>
								</label>
							</>
						)}
						{mode === "createStory" && (
							<>
								<label>
									Story name
									<input
										autoFocus
										value={name}
										onChange={(event) => setName(event.target.value)}
									/>
								</label>
								<div className="dialog-subheading">
									<strong>Tasks</strong>
									<button
										type="button"
										className="button button-secondary button-small"
										onClick={() => {
											setTaskNames([...taskNames, ""]);
											setTaskEstimates([...taskEstimates, "1"]);
										}}
									>
										Add task
									</button>
								</div>
								{taskNames.map((taskName, index) => (
									<div className="task-input-row" key={index}>
										<input
											aria-label={`Task ${index + 1} name`}
											placeholder="Task name"
											value={taskName}
											onChange={(event) => {
												const next = [...taskNames];
												next[index] = event.target.value;
												setTaskNames(next);
											}}
										/>
										<input
											aria-label={`Task ${index + 1} estimate`}
											type="number"
											min="1"
											placeholder="Seconds"
											value={taskEstimates[index]}
											onChange={(event) => {
												const next = [...taskEstimates];
												next[index] = event.target.value;
												setTaskEstimates(next);
											}}
										/>
										{taskNames.length > 1 && (
											<button
												type="button"
												className="icon-button"
												aria-label={`Remove task ${index + 1}`}
												onClick={() => {
													setTaskNames(taskNames.filter((_, i) => i !== index));
													setTaskEstimates(taskEstimates.filter((_, i) => i !== index));
												}}
											>
												×
											</button>
										)}
									</div>
								))}
								<p className="field-hint">Blank task fields use a demo task, with a minimum estimate of one second.</p>
							</>
						)}
						{(mode === "deleteTodo" || mode === "deleteStory") && (
							<p>
								Are you sure you want to remove{" "}
								<strong>{item?.Name}</strong>?
							</p>
						)}
						{mode === "viewStory" && (
							<div className="nested-table-wrap">
								<table className="data-table compact">
									<thead>
										<tr><th>Task name</th><th>Estimate</th><th>Status</th></tr>
									</thead>
									<tbody>
										{tasks.map((task) => (
											<tr key={task.UUID}>
												<td>{task.Name}</td><td>{task.Estimate}s</td><td><StatusBadge status={task.Status} /></td>
											</tr>
										))}
										{tasks.length === 0 && <tr><td colSpan={3} className="empty-cell">No tasks found.</td></tr>}
									</tbody>
								</table>
							</div>
						)}
					</div>
					<footer className="dialog-actions">
						<button type="button" className="button button-secondary" onClick={onClose}>
							{mode === "viewStory" ? "Close" : "Cancel"}
						</button>
						{mode !== "viewStory" && (
							<button
								type="submit"
								className={`button ${mode.startsWith("delete") ? "button-danger" : "button-primary"}`}
							>
								{submitLabel}
							</button>
						)}
					</footer>
				</form>
			</section>
		</div>
	);
}

function StatusBadge({ status }: { status: string }) {
	return <span className={`status-badge ${status.toLowerCase()}`}>{status}</span>;
}
