import { useState } from "react";
import type { FormEvent } from "react";
import {
	createPdfRequest,
	createTailoredPdfRequest,
	downloadPdfRequest,
	downloadTailoredPdfRequest,
	getApiErrorMessage,
	getPdfRequestStatus,
} from "../../store/store";

const POLL_INTERVAL_MS = 2_000;
const MAX_WAIT_MS = 60 * 60 * 1_000;

type RequestKind = "dummy" | "tailored";

function wait(milliseconds: number) {
	return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}

function triggerPdfDownload(file: Blob, filename: string) {
	const downloadUrl = URL.createObjectURL(file);
	const link = document.createElement("a");
	link.href = downloadUrl;
	link.download = filename;
	document.body.appendChild(link);
	link.click();
	link.remove();
	window.setTimeout(() => URL.revokeObjectURL(downloadUrl), 1_000);
}

export default function PdfRequestPage() {
	const [busy, setBusy] = useState(false);
	const [requestId, setRequestId] = useState<string | null>(null);
	const [requestKind, setRequestKind] = useState<RequestKind>("dummy");
	const [status, setStatus] = useState<{
		kind: "pending" | "success" | "error";
		message: string;
	} | null>(null);

	async function waitForPdf(id: string, kind: RequestKind) {
		const deadline = Date.now() + MAX_WAIT_MS;
		try {
			while (Date.now() < deadline) {
				const response = await getPdfRequestStatus(id);

				if (response.status === "failed") {
					throw new Error(response.message ?? "PDF generation failed.");
				}

				if (response.status === "ready") {
					if (kind === "tailored") {
						const [cv, coverLetter] = await Promise.all([
							downloadTailoredPdfRequest(id, "cv"),
							downloadTailoredPdfRequest(id, "cover-letter"),
						]);
						triggerPdfDownload(cv, "tailored-cv.pdf");
						triggerPdfDownload(coverLetter, "tailored-cover-letter.pdf");
						setStatus({
							kind: "success",
							message:
								"Both tailored PDFs are ready. Review every detail before using them.",
						});
					} else {
						const pdf = await downloadPdfRequest(id);
						triggerPdfDownload(pdf, "dummy-10mb.pdf");
						setStatus({
							kind: "success",
							message: "Your PDF is ready and downloading.",
						});
					}
					return;
				}

				setStatus({
					kind: "pending",
					message: `Request ${id} is ${response.status}. Waiting for the background job...`,
				});
				await wait(POLL_INTERVAL_MS);
			}

			setStatus({
				kind: "pending",
				message: `The job is still processing. Request ID: ${id}. Use Check for result to continue waiting.`,
			});
		} catch (error) {
			setStatus({ kind: "error", message: getApiErrorMessage(error) });
		}
	}

	function beginRequest(kind: RequestKind) {
		setRequestKind(kind);
		setRequestId(null);
		setStatus(null);
	}

	async function submitDummyRequest(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		beginRequest("dummy");
		try {
			const response = await createPdfRequest();
			setRequestId(response.requestId);
			await waitForPdf(response.requestId, "dummy");
		} catch (error) {
			setStatus({ kind: "error", message: getApiErrorMessage(error) });
		} finally {
			setBusy(false);
		}
	}

	async function submitTailoredRequest(event: FormEvent<HTMLFormElement>) {
		event.preventDefault();
		setBusy(true);
		beginRequest("tailored");
		try {
			const form = event.currentTarget;
			const formData = new FormData(form);
			const jobUrl = String(formData.get("jobUrl") ?? "").trim();
			const jobDescription = String(
				formData.get("jobDescription") ?? ""
			).trim();
			if (!jobUrl && jobDescription.length < 100) {
				throw new Error(
					"Enter a supported job-posting URL or paste at least 100 characters of job description."
				);
			}
			const response = await createTailoredPdfRequest(formData);
			setRequestId(response.requestId);
			await waitForPdf(response.requestId, "tailored");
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
		await waitForPdf(requestId, requestKind);
		setBusy(false);
	}

	function renderStatus() {
		return (
			<>
				{requestId && status?.kind !== "success" && (
					<button
						className="button"
						type="button"
						onClick={checkAgain}
						disabled={busy}
					>
						Check for result
					</button>
				)}
				{status && (
					<p
						className={`pdf-request-status ${
							status.kind === "error" ? "error" : ""
						}`}
						role={status.kind === "error" ? "alert" : "status"}
					>
						{status.message}
					</p>
				)}
			</>
		);
	}

	return (
		<section className="page">
			<header className="page-heading">
				<p className="eyebrow">RABBITMQ BACKGROUND JOBS</p>
				<h1>PDF tools</h1>
				<p>
					Generate a sample PDF or create job-specific CV and cover-letter
					drafts using a local model.
				</p>
			</header>

			<section className="content-card">
				<h2>Tailor application documents</h2>
				<p>
					Upload text-based CV and cover-letter PDFs, then provide a job-posting
					URL or paste the job description. A local Ollama model creates two
					ATS-friendly drafts; no hosted AI service is used.
				</p>
				<p className="field-hint">
					Each PDF must be 10 MB or smaller. Scanned/image-only PDFs are not
					supported. Review all generated claims before using the documents.
					Temporary inputs and outputs are removed after 24 hours.
				</p>
				<form className="pdf-request-form" onSubmit={submitTailoredRequest}>
					<label>
						CV PDF
						<input
							name="cv"
							type="file"
							accept="application/pdf,.pdf"
							required
							disabled={busy}
						/>
					</label>
					<label>
						Cover letter PDF
						<input
							name="coverLetter"
							type="file"
							accept="application/pdf,.pdf"
							required
							disabled={busy}
						/>
					</label>
					<label>
						Job posting URL (LinkedIn, Xing, StepStone, or Indeed)
						<input
							name="jobUrl"
							type="url"
							placeholder="https://..."
							disabled={busy}
						/>
					</label>
					<label>
						Or paste the job description
						<textarea
							name="jobDescription"
							rows={7}
							minLength={100}
							maxLength={25_000}
							placeholder="Paste at least 100 characters. Pasted text is preferred when the job board requires a login."
							disabled={busy}
						/>
					</label>
					<p className="field-hint">
						Job-board pages may block automated access. If that happens, paste
						the job description above.
					</p>
					<button
						className="button button-primary"
						type="submit"
						disabled={busy}
					>
						{busy && requestKind === "tailored"
							? "Preparing documents..."
							: "Create tailored CV and cover letter"}
					</button>
					{requestKind === "tailored" && renderStatus()}
				</form>
			</section>

			<section className="content-card">
				<h2>Generate a sample PDF</h2>
				<p>
					The RabbitMQ worker creates a 10 MB test PDF. This does not use a
					model.
				</p>
				<form className="pdf-request-form" onSubmit={submitDummyRequest}>
					<button
						className="button button-primary"
						type="submit"
						disabled={busy}
					>
						{busy && requestKind === "dummy"
							? "Generating..."
							: "Generate and download sample PDF"}
					</button>
					{requestKind === "dummy" && renderStatus()}
				</form>
			</section>
		</section>
	);
}
