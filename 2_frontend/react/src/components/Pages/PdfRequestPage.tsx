import { useState, type FormEvent } from "react";
import {
	createPdfRequest,
	downloadPdfRequest,
	getApiErrorMessage,
	getPdfRequestStatus,
} from "../../store/store";

const POLL_INTERVAL_MS = 1_500;
const MAX_WAIT_MS = 2 * 60 * 1_000;

function wait(milliseconds: number) {
	return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function triggerPdfDownload(file: Blob) {
	const downloadUrl = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = downloadUrl;
	link.download = "dummy-10mb.pdf";
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1_000);
}

export default function PdfRequestPage() {
	const [busy, setBusy] = useState(false);
	const [requestId, setRequestId] = useState<string | null>(null);
	const [status, setStatus] = useState<{
		kind: "pending" | "success" | "error";
		message: string;
	} | null>(null);

	async function waitForPdf(id: string) {
		const deadline = Date.now() + MAX_WAIT_MS;
		try {
			while (Date.now() < deadline) {
				const response = await getPdfRequestStatus(id);

				if (response.status === "failed") {
					throw new Error(response.message ?? "PDF generation failed.");
				}

				if (response.status === "ready") {
					const pdf = await downloadPdfRequest(id);
					triggerPdfDownload(pdf);
					setStatus({
						kind: "success",
						message: "Your PDF is ready and downloading.",
					});
					return;
				}

				setStatus({
					kind: "pending",
					message: `PDF job ${id} is ${response.status}. Waiting for RabbitMQ...`,
				});
				await wait(POLL_INTERVAL_MS);
			}

			setStatus({
				kind: "pending",
				message: `The PDF is still processing. Request ID: ${id}`,
			});
		} catch (error) {
			setStatus({ kind: "error", message: getApiErrorMessage(error) });
		}
	}

	async function submitRequest(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		setRequestId(null);
		setStatus(null);

		try {
			const response = await createPdfRequest();
			setRequestId(response.requestId);
			setStatus({
				kind: "pending",
				message: `Request ${response.requestId} queued. Waiting for the PDF...`,
			});
			await waitForPdf(response.requestId);
		} catch (error) {
			setStatus({ kind: "error", message: getApiErrorMessage(error) });
		} finally {
			setBusy(false);
		}
	}

	async function checkAgain() {
		if (!requestId) {
			return;
		}
		setBusy(true);
		await waitForPdf(requestId);
		setBusy(false);
	}

	return (
		<section className="page">
			<header className="page-heading">
				<p className="eyebrow">RABBITMQ BACKGROUND JOB</p>
				<h1>Generate a dummy PDF</h1>
				<p>RabbitMQ will queue a 10 MB PDF job. The file downloads automatically when it is ready.</p>
			</header>
			<form className="content-card pdf-request-form" onSubmit={submitRequest}>
				<p className="field-hint">
					The generated PDF is exactly 10 MB (10,000,000 bytes).
				</p>
				<button className="button button-primary" type="submit" disabled={busy}>
					{busy ? "Working..." : "Generate and download PDF"}
				</button>
				{requestId && status?.kind !== "success" && (
					<button className="button" type="button" onClick={checkAgain} disabled={busy}>
						Check for PDF
					</button>
				)}
				{status && (
					<p
						className={`pdf-request-status ${status.kind === "error" ? "error" : ""}`}
						role={status.kind === "error" ? "alert" : "status"}
					>
						{status.message}
					</p>
				)}
			</form>
		</section>
	);
}
