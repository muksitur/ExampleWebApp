import { randomUUID } from 'crypto';
import { mkdir, readdir, readFile, rename, rm, writeFile } from 'fs/promises';
import path from 'path';
import { isValidRequestId, PdfRequestJob } from './pdf-request.service';

export type PdfJobStatus = 'queued' | 'processing' | 'ready' | 'failed';
export type TailoredDocumentKind = 'cv' | 'cover-letter';

export interface TailoredJobInputRecord {
	jobUrl?: string;
	jobDescription?: string;
}

export interface PdfJobRecord extends PdfRequestJob {
	status: PdfJobStatus;
	updatedAt: string;
	message?: string;
}

export interface PdfJobStore {
	createQueued(job: PdfRequestJob): Promise<void>;
	setStatus(job: PdfRequestJob, status: PdfJobStatus, message?: string): Promise<void>;
	getJob(requestId: string): Promise<PdfJobRecord | undefined>;
	writePdf(requestId: string, pdf: Buffer): Promise<void>;
	getPdf(requestId: string): Promise<Buffer>;
	writeTailoredInputs(requestId: string, cv: Buffer, coverLetter: Buffer, input: TailoredJobInputRecord): Promise<void>;
	getTailoredInputs(requestId: string): Promise<{ cv: Buffer; coverLetter: Buffer; input: TailoredJobInputRecord }>;
	removeTailoredInputs(requestId: string): Promise<void>;
	writeTailoredPdf(requestId: string, document: TailoredDocumentKind, pdf: Buffer): Promise<void>;
	getTailoredPdf(requestId: string, document: TailoredDocumentKind): Promise<Buffer>;
	cleanupExpiredTailoredJobs(maxAgeMs: number, now?: number): Promise<number>;
	removeJob(requestId: string): Promise<void>;
}

function isPdfJobStatus(value: unknown): value is PdfJobStatus {
	return value === 'queued' || value === 'processing' || value === 'ready' || value === 'failed';
}

function isNotFoundError(error: unknown) {
	return typeof error === 'object'
		&& error !== null
		&& Reflect.get(error, 'code') === 'ENOENT';
}

export function createPdfJobStore(
	directory = process.env.PDF_STORAGE_DIR || path.join(process.cwd(), 'pdf-jobs')
): PdfJobStore {
	const statusPath = (requestId: string) => {
		if (!isValidRequestId(requestId)) {
			throw new Error('Invalid PDF request ID');
		}
		return path.join(directory, `${requestId}.json`);
	};
	const pdfPath = (requestId: string) => {
		if (!isValidRequestId(requestId)) {
			throw new Error('Invalid PDF request ID');
		}
		return path.join(directory, `${requestId}.pdf`);
	};
	const tailoredInputPath = (requestId: string) => {
		if (!isValidRequestId(requestId)) {
			throw new Error('Invalid PDF request ID');
		}
		return path.join(directory, `${requestId}.input.json`);
	};
	const sourcePdfPath = (requestId: string, document: TailoredDocumentKind) => {
		if (!isValidRequestId(requestId)) {
			throw new Error('Invalid PDF request ID');
		}
		return path.join(directory, `${requestId}.source-${document}.pdf`);
	};
	const tailoredPdfPath = (requestId: string, document: TailoredDocumentKind) => {
		if (!isValidRequestId(requestId)) {
			throw new Error('Invalid PDF request ID');
		}
		return path.join(directory, `${requestId}.${document}.pdf`);
	};

	async function writeAtomically(targetPath: string, content: string | Buffer) {
		await mkdir(directory, { recursive: true });
		const temporaryPath = `${targetPath}.${process.pid}.${randomUUID()}.tmp`;
		try {
			await writeFile(temporaryPath, content, { flag: 'wx', mode: 0o600 });
			await rename(temporaryPath, targetPath);
		} catch (error) {
			await rm(temporaryPath, { force: true }).catch((cleanupError) => {
				console.error('[PDF] Failed to remove a temporary storage file', cleanupError);
			});
			throw error;
		}
	}

	async function getJob(requestId: string): Promise<PdfJobRecord | undefined> {
		let content: string;
		try {
			content = await readFile(statusPath(requestId), 'utf8');
		} catch (error) {
			if (isNotFoundError(error)) {
				return undefined;
			}
			throw error;
		}

		const parsed: unknown = JSON.parse(content);
		if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
			throw new Error(`Stored PDF job ${requestId} has an invalid status record`);
		}

		const record = parsed as Record<string, unknown>;
		if (
			record.requestId !== requestId
			|| typeof record.requestedAt !== 'string'
			|| typeof record.updatedAt !== 'string'
			|| !isPdfJobStatus(record.status)
			|| (record.kind !== undefined && record.kind !== 'dummy' && record.kind !== 'tailored')
			|| (record.message !== undefined && typeof record.message !== 'string')
		) {
			throw new Error(`Stored PDF job ${requestId} has an invalid status record`);
		}

		return {
			requestId,
			requestedAt: record.requestedAt,
			updatedAt: record.updatedAt,
			status: record.status,
			...(record.kind === 'dummy' || record.kind === 'tailored' ? { kind: record.kind } : {}),
			...(typeof record.message === 'string' ? { message: record.message } : {}),
		};
	}

	async function setStatus(job: PdfRequestJob, status: PdfJobStatus, message?: string) {
		const existing = await getJob(job.requestId);
		const record: PdfJobRecord = {
			...job,
			requestedAt: existing?.requestedAt ?? job.requestedAt,
			status,
			updatedAt: new Date().toISOString(),
			...(message ? { message } : {}),
		};
		await writeAtomically(statusPath(job.requestId), JSON.stringify(record));
	}

	return {
		createQueued: (job) => setStatus(job, 'queued'),
		setStatus,
		getJob,
		writePdf: (requestId, pdf) => writeAtomically(pdfPath(requestId), pdf),
		getPdf: (requestId) => readFile(pdfPath(requestId)),
		async writeTailoredInputs(requestId, cv, coverLetter, input) {
			await Promise.all([
				writeAtomically(sourcePdfPath(requestId, 'cv'), cv),
				writeAtomically(sourcePdfPath(requestId, 'cover-letter'), coverLetter),
				writeAtomically(tailoredInputPath(requestId), JSON.stringify(input)),
			]);
		},
		async getTailoredInputs(requestId) {
			const [cv, coverLetter, content] = await Promise.all([
				readFile(sourcePdfPath(requestId, 'cv')),
				readFile(sourcePdfPath(requestId, 'cover-letter')),
				readFile(tailoredInputPath(requestId), 'utf8'),
			]);
			const parsed: unknown = JSON.parse(content);
			if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
				throw new Error(`Stored tailoring inputs for ${requestId} are invalid`);
			}
			const record = parsed as Record<string, unknown>;
			if (
				(record.jobUrl !== undefined && typeof record.jobUrl !== 'string')
				|| (record.jobDescription !== undefined && typeof record.jobDescription !== 'string')
			) {
				throw new Error(`Stored tailoring inputs for ${requestId} are invalid`);
			}
			return {
				cv,
				coverLetter,
				input: {
					...(typeof record.jobUrl === 'string' ? { jobUrl: record.jobUrl } : {}),
					...(typeof record.jobDescription === 'string' ? { jobDescription: record.jobDescription } : {}),
				},
			};
		},
		async removeTailoredInputs(requestId) {
			await Promise.all([
				rm(tailoredInputPath(requestId), { force: true }),
				rm(sourcePdfPath(requestId, 'cv'), { force: true }),
				rm(sourcePdfPath(requestId, 'cover-letter'), { force: true }),
			]);
		},
		writeTailoredPdf: (requestId, document, pdf) => writeAtomically(tailoredPdfPath(requestId, document), pdf),
		getTailoredPdf: (requestId, document) => readFile(tailoredPdfPath(requestId, document)),
		async cleanupExpiredTailoredJobs(maxAgeMs, now = Date.now()) {
			const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
				if (isNotFoundError(error)) {
					return [];
				}
				throw error;
			});
			let removed = 0;
			for (const entry of entries) {
				if (!entry.isFile() || !/^[0-9a-f-]{36}\.json$/i.test(entry.name)) {
					continue;
				}
				const requestId = entry.name.slice(0, -5);
				const job = await getJob(requestId);
				if (job?.kind !== 'tailored') {
					continue;
				}
				const requestedAt = Date.parse(job.requestedAt);
				if (Number.isFinite(requestedAt) && now - requestedAt >= maxAgeMs) {
					await this.removeJob(requestId);
					removed += 1;
				}
			}
			return removed;
		},
		async removeJob(requestId) {
			await Promise.all([
				rm(statusPath(requestId), { force: true }),
				rm(pdfPath(requestId), { force: true }),
				rm(tailoredInputPath(requestId), { force: true }),
				rm(sourcePdfPath(requestId, 'cv'), { force: true }),
				rm(sourcePdfPath(requestId, 'cover-letter'), { force: true }),
				rm(tailoredPdfPath(requestId, 'cv'), { force: true }),
				rm(tailoredPdfPath(requestId, 'cover-letter'), { force: true }),
			]);
		},
	};
}

export const pdfJobStore = createPdfJobStore();
