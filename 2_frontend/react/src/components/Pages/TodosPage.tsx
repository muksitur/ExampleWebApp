import { useEffect, useState } from "react";
import { createTodo, loadTodos } from "../../store/store";
import DialogBox from "../Tools/DialogBox";
import DigitalClock from "../Tools/DigitalClock";
import EntityDataTable from "../Tools/EntityDataTable";

export default function TodosPage() {
	const [showCreateDialog, setShowCreateDialog] = useState(false);

	useEffect(() => {
		void loadTodos();
	}, []);

	return (
		<section className="page">
			<header className="page-heading page-heading-row">
				<div>
					<p className="eyebrow">YOUR LIST</p>
					<h1>Todos</h1>
					<p>Capture the small things and keep them moving.</p>
				</div>
				<div className="heading-actions">
					<DigitalClock />
					<button
						className="button button-primary"
						onClick={() => setShowCreateDialog(true)}
					>
						<span aria-hidden="true">＋</span> New todo
					</button>
				</div>
			</header>
			<EntityDataTable type="todo" />
			{showCreateDialog && (
				<DialogBox
					mode="createTodo"
					title="Add new todo"
					onClose={() => setShowCreateDialog(false)}
					onSubmit={(values) => {
						if (values && "description" in values) {
							void createTodo(values);
						}
						setShowCreateDialog(false);
					}}
					submitLabel="Add todo"
				/>
			)}
		</section>
	);
}
