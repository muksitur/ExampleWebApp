import { NavLink } from "react-router-dom";

const links = [
	{ title: "Home", icon: "⌂", path: "/" },
	{ title: "About", icon: "ⓘ", path: "/about" },
	{ title: "Todos", icon: "✓", path: "/todos" },
	{ title: "Stories", icon: "▤", path: "/stories" },
	{ title: "PDF Request", icon: "↓", path: "/pdf-request" },
];

export default function SideNavigation() {
	return (
		<aside className="sidebar">
			<div className="brand">
				<div className="brand-mark">E</div>
				<div className="brand-copy">
					<strong>Example</strong>
					<span>Workspace</span>
				</div>
				<a
					className="grafana-button"
					href="/grafana/d/example-kubernetes/example-kubernetes"
					target="_blank"
					rel="noopener noreferrer"
					title="Grafana dashboard"
					aria-label="Grafana dashboard"
				>
					<svg viewBox="0 0 24 24" aria-hidden="true">
						<path d="M12 3.75a8.25 8.25 0 1 0 8.25 8.25H12z" />
						<path d="M14.25 3.75V9.75h6a8.25 8.25 0 0 0-6-6z" />
					</svg>
				</a>
			</div>
			<nav aria-label="Main navigation">
				{links.map((link) => (
					<NavLink
						key={link.path}
						to={link.path}
						end={link.path === "/"}
						className={({ isActive }) =>
							`nav-link${isActive ? " active" : ""}`
						}
					>
						<span className="nav-icon" aria-hidden="true">
							{link.icon}
						</span>
						{link.title}
					</NavLink>
				))}
			</nav>
			<div className="sidebar-footer">Plan your work, one step at a time.</div>
		</aside>
	);
}
