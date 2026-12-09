import { NavLink } from "react-router-dom";

const links = [
	{ title: "Home", icon: "⌂", path: "/" },
	{ title: "About", icon: "ⓘ", path: "/about" },
	{ title: "Todos", icon: "✓", path: "/todos" },
	{ title: "Stories", icon: "▤", path: "/stories" },
];

export default function SideNavigation() {
	return (
		<aside className="sidebar">
			<div className="brand">
				<div className="brand-mark">E</div>
				<div>
					<strong>Example</strong>
					<span>Workspace</span>
				</div>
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
