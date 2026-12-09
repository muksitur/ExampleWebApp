import { useState } from "react";
import { useSelector } from "react-redux";
import {
	deleteStory,
	deleteTodo,
	updateTodo,
	type RootState,
	type Story,
	type Todo,
} from "../../store/store";
import DialogBox, { type DialogMode } from "./DialogBox";

interface EntityDataTableProps {
	type: "todo" | "story";
}

export default function EntityDataTable({ type }: EntityDataTableProps) {
	const todos = useSelector((state: RootState) => state.todos);
	const stories = useSelector((state: RootState) => state.stories);
	const tasks = useSelector((state: RootState) => state.tasks);
	const [dialog, setDialog] = useState<{
		mode: DialogMode;
		item: Todo | Story;
	} | null>(null);

	const rows = type === "todo" ? todos : stories;

	return (
		<>
			<div className="table-card">
				<table className="data-table">
					<thead>
						<tr>
							<th>Name</th>
							{type === "todo" ? <th>Description</th> : <th>Status</th>}
							<th className="actions-heading">Actions</th>
						</tr>
					</thead>
					<tbody>
						{rows.map((row) => (
							<tr key={row.UUID}>
								<td className="name-cell">{row.Name}</td>
								<td>
									{type === "todo" ? (
										(row as Todo).Description || <span className="muted">—</span>
									) : (
										<StatusBadge status={(row as Story).Status} />
									)}
								</td>
								<td className="row-actions">
									{type === "todo" ? (
										<>
											<button
												className="text-button"
												onClick={() => setDialog({ mode: "updateTodo", item: row })}
											>
												Edit
											</button>
											<button
												className="text-button danger-text"
												onClick={() => setDialog({ mode: "deleteTodo", item: row })}
											>
												Remove
											</button>
										</>
									) : (
										<>
											<button
												className="text-button"
												onClick={() => setDialog({ mode: "viewStory", item: row })}
											>
												View tasks
											</button>
											<button
												className="text-button danger-text"
												onClick={() => setDialog({ mode: "deleteStory", item: row })}
											>
												Remove
											</button>
										</>
									)}
								</td>
							</tr>
						))}
						{rows.length === 0 && (
							<tr>
								<td colSpan={3} className="empty-cell">
									{type === "todo"
										? "No todos yet. Add one to get started."
										: "No stories yet. Create a story to begin tracking work."}
								</td>
							</tr>
						)}
					</tbody>
				</table>
				<div className="table-footer">
					Showing {rows.length} {type === "todo" ? "todos" : "stories"}
				</div>
			</div>
			{dialog && (
				<DialogBox
					mode={dialog.mode}
					title={dialogTitle(dialog.mode, dialog.item.Name)}
					item={dialog.item}
					tasks={
						dialog.mode === "viewStory"
							? tasks.filter(
									(task) => task.StoryUUID === (dialog.item as Story).UUID
								)
							: undefined
					}
					onClose={() => setDialog(null)}
					onSubmit={(values) => {
						if (
							dialog.mode === "updateTodo" &&
							values &&
							"description" in values
						) {
							void updateTodo((dialog.item as Todo).UUID, values);
						} else if (dialog.mode === "deleteTodo") {
							void deleteTodo((dialog.item as Todo).UUID);
						} else if (dialog.mode === "deleteStory") {
							void deleteStory((dialog.item as Story).UUID);
						}
						setDialog(null);
					}}
					submitLabel={dialog.mode === "updateTodo" ? "Save changes" : "Remove"}
				/>
			)}
		</>
	);
}

function dialogTitle(mode: DialogMode, name: string) {
	switch (mode) {
		case "updateTodo":
			return `Update todo: ${name}`;
		case "deleteTodo":
			return `Remove todo: ${name}`;
		case "deleteStory":
			return `Remove story: ${name}`;
		case "viewStory":
			return `Tasks for ${name}`;
		default:
			return "";
	}
}

function StatusBadge({ status }: { status: string }) {
	return <span className={`status-badge ${status.toLowerCase()}`}>{status}</span>;
}
