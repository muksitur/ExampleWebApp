import { useEffect, useMemo, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { createStoryWithTasks, loadStoriesAndTasks } from "../../store/store";
import type { RootState } from "../../store/store";
import DialogBox from "../Tools/DialogBox";
import DigitalClock from "../Tools/DigitalClock";
import EntityDataTable from "../Tools/EntityDataTable";

export default function StoriesPage() {
	const [showCreateDialog, setShowCreateDialog] = useState(false);
	const previousCounts = useRef({ open: 0, closed: 0 });
	const [createdPerSecond, setCreatedPerSecond] = useState(0);
	const [closedPerSecond, setClosedPerSecond] = useState(0);
	const [counts, setCounts] = useState({ open: 0, closed: 0 });
	const stories = useSelector((state: RootState) => state.stories);
	const currentCounts = useMemo(
		() => ({
			open: stories.filter((story) => story.Status === "Open").length,
			closed: stories.filter((story) => story.Status === "Close").length,
		}),
		[stories]
	);

	useEffect(() => {
		void loadStoriesAndTasks();
		const interval = window.setInterval(() => {
			void loadStoriesAndTasks();
		}, 1000);
		return () => window.clearInterval(interval);
	}, []);

	useEffect(() => {
		setCreatedPerSecond(
			Math.max(0, currentCounts.open - previousCounts.current.open)
		);
		setClosedPerSecond(
			Math.max(0, currentCounts.closed - previousCounts.current.closed)
		);
		previousCounts.current = currentCounts;
		setCounts(currentCounts);
	}, [currentCounts]);

	return (
		<section className="page">
			<header className="page-heading page-heading-row">
				<div>
					<p className="eyebrow">TEAM PROGRESS</p>
					<h1>Stories</h1>
					<p>Follow work from the first task to done.</p>
				</div>
				<div className="heading-actions">
					<DigitalClock />
					<button
						className="button button-primary"
						onClick={() => setShowCreateDialog(true)}
					>
						<span aria-hidden="true">＋</span> New story
					</button>
				</div>
			</header>
			<div className="stats-grid">
				<StatCard label="Stories created / sec" value={createdPerSecond} />
				<StatCard label="Stories closed / sec" value={closedPerSecond} />
				<StatCard label="Closed stories" value={counts.closed} />
				<StatCard label="Open stories" value={counts.open} />
			</div>
			<EntityDataTable type="story" />
			{showCreateDialog && (
				<DialogBox
					mode="createStory"
					title="Add new story"
					onClose={() => setShowCreateDialog(false)}
					onSubmit={(values) => {
						if (values && "tasks" in values) {
							void createStoryWithTasks(values);
						}
						setShowCreateDialog(false);
					}}
					submitLabel="Create story"
				/>
			)}
		</section>
	);
}

function StatCard({ label, value }: { label: string; value: number }) {
	return (
		<div className="stat-card">
			<span>{label}</span>
			<strong>{value}</strong>
		</div>
	);
}
