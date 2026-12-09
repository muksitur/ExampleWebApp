import DigitalClock from "../Tools/DigitalClock";

export default function AboutPage() {
	return (
		<section className="page">
			<header className="page-heading page-heading-row">
				<div>
					<p className="eyebrow">ABOUT</p>
					<h1>Made with a love of building.</h1>
					<p>A little about the author of this web application.</p>
				</div>
				<DigitalClock />
			</header>
			<article className="content-card about-copy">
				<h2>I (Muksitur Rahman) am the author of this web application.</h2>
				<p>
					I am a well versed fullstack (NodeJS, ExpressJS, VueJS) developer. I
					am experienced in working in agile scrum based sprint (planning,
					refining, reviewing, retro). Here are a few highlights about me.
				</p>
				<ul>
					<li>I can turn ideas into code.</li>
					<li>
						I write complex and structured code that can be easily maintained
						and scaled up.
					</li>
					<li>
						As a senior developer, I can create proof of concept for other
						developers to follow.
					</li>
				</ul>
				<p>
					If you want to move forward with me, I believe I will be equally up
					for the opportunity. As I would always say, I live through code and I
					code through living.
				</p>
			</article>
		</section>
	);
}
