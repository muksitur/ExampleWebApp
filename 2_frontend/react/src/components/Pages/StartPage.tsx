import { Link } from "react-router-dom";
import DigitalClock from "../Tools/DigitalClock";

const pages = [
	{
		title: "About",
		description: "Learn about this application",
		icon: "ⓘ",
		path: "/about",
	},
	{
		title: "Todos",
		description: "Keep track of everyday work",
		icon: "✓",
		path: "/todos",
	},
	{
		title: "Stories",
		description: "Organize work into tasks",
		icon: "▤",
		path: "/stories",
	},
];

export default function StartPage() {
	return (
		<section className="page">
			<header className="hero hero-row">
				<div>
					<p className="eyebrow">YOUR WORKSPACE</p>
					<h1>A little more focus, every day.</h1>
					<p>Choose a space to get started with your work.</p>
				</div>
				<DigitalClock />
			</header>
			<div className="page-card-grid">
				{pages.map((page) => (
					<Link className="page-card" key={page.path} to={page.path}>
						<span className="page-card-icon" aria-hidden="true">
							{page.icon}
						</span>
						<h2>{page.title}</h2>
						<p>{page.description}</p>
						<span className="card-arrow" aria-hidden="true">
							→
						</span>
					</Link>
				))}
			</div>
		</section>
	);
}
