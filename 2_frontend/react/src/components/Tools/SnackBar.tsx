import { useEffect } from "react";
import { useDispatch, useSelector } from "react-redux";
import type { RootState } from "../../store/store";

export default function SnackBar() {
	const toast = useSelector((state: RootState) => state.toast);
	const dispatch = useDispatch();

	useEffect(() => {
		if (!toast) return;
		const timeout = window.setTimeout(
			() => dispatch({ type: "toast/clear" }),
			4000
		);
		return () => window.clearTimeout(timeout);
	}, [toast, dispatch]);

	if (!toast) return null;

	return (
		<div className={`snackbar ${toast.kind}`} role="status">
			<span>{toast.message}</span>
			<button
				aria-label="Dismiss notification"
				onClick={() => dispatch({ type: "toast/clear" })}
			>
				×
			</button>
		</div>
	);
}
