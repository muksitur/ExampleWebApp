import { randomUUID } from 'crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'fs/promises';
import path from 'path';
import { isValidRequestId, PdfRequestJob } from './pdf-request.service';

export type PdfJobStatus = 'queued' | 'processing' | 'ready' | 'failed';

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
			|| (record.message !== undefined && typeof record.message !== 'string')
		) {
			throw new Error(`Stored PDF job ${requestId} has an invalid status record`);
		}

		return {
			requestId,
			requestedAt: record.requestedAt,
			updatedAt: record.updatedAt,
			status: record.status,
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
		async removeJob(requestId) {
			await rm(statusPath(requestId), { force: true });
			await rm(pdfPath(requestId), { force: true });
		},
	};
}

export const pdfJobStore = createPdfJobStore();
