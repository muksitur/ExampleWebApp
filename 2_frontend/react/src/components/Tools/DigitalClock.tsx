import { useEffect, useState } from "react";

function getTime() {
	return new Date().toLocaleString(undefined, {
		day: "2-digit",
		month: "2-digit",
		year: "numeric",
		hour: "2-digit",
		minute: "2-digit",
		second: "2-digit",
	});
}

export default function DigitalClock() {
	const [time, setTime] = useState(getTime);

	useEffect(() => {
		const interval = window.setInterval(() => setTime(getTime()), 1000);
		return () => window.clearInterval(interval);
	}, []);

	return <time className="digital-clock">{time}</time>;
}
