import { mkdtemp, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import { expect } from 'chai';
import { createPdfJobStore, PdfJobStore } from './pdf-job-storage.service';
import { PdfRequestJob } from './pdf-request.service';

describe('PDF job storage', function () {
	let directory: string;
	let store: PdfJobStore;

	beforeEach(async function () {
		directory = await mkdtemp(path.join(os.tmpdir(), 'example-pdf-storage-'));
		store = createPdfJobStore(directory);
	});

	afterEach(async function () {
		await rm(directory, { recursive: true, force: true });
	});

	it('persists job state and PDF bytes across store instances', async function () {
		const job: PdfRequestJob = {
			requestId: '4f591316-9a0f-4de0-b5c8-46078f9e3ce9',
			requestedAt: new Date().toISOString(),
		};
		const pdf = Buffer.from('%PDF-1.7\n%%EOF');

		await store.createQueued(job);
		await store.setStatus(job, 'processing');
		await store.writePdf(job.requestId, pdf);
		await store.setStatus(job, 'ready');

		const restartedStore = createPdfJobStore(directory);
		const savedJob = await restartedStore.getJob(job.requestId);
		expect(savedJob?.status).to.equal('ready');
		expect(await restartedStore.getPdf(job.requestId)).to.deep.equal(pdf);
	});

	it('returns no record for an unknown valid request ID', async function () {
		const job = await store.getJob('4f591316-9a0f-4de0-b5c8-46078f9e3ce9');
		expect(job).to.equal(undefined);
	});

	it('rejects request IDs that could escape the storage directory', async function () {
		let error: unknown;
		try {
			await store.getJob('../outside');
		} catch (caughtError) {
			error = caughtError;
		}

		expect(error).to.be.instanceOf(Error);
		if (!(error instanceof Error)) {
			throw new Error('Expected invalid request ID to fail with an Error');
		}
		expect(error.message).to.equal('Invalid PDF request ID');
	});
});
