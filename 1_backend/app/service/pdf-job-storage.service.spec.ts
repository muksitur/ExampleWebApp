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

	it('stores tailored source files and separate generated PDFs', async function () {
		const cv = Buffer.from('%PDF-1.7\nsource cv');
		const coverLetter = Buffer.from('%PDF-1.7\nsource letter');
		const generatedCv = Buffer.from('%PDF-1.7\ntailored cv');
		const generatedLetter = Buffer.from('%PDF-1.7\ntailored letter');
		await store.createQueued({
			requestId: '4f591316-9a0f-4de0-b5c8-46078f9e3ce9',
			requestedAt: new Date().toISOString(),
			kind: 'tailored',
		});
		await store.writeTailoredInputs(
			'4f591316-9a0f-4de0-b5c8-46078f9e3ce9',
			cv,
			coverLetter,
			{ jobDescription: 'A role description' }
		);
		await store.writeTailoredPdf('4f591316-9a0f-4de0-b5c8-46078f9e3ce9', 'cv', generatedCv);
		await store.writeTailoredPdf('4f591316-9a0f-4de0-b5c8-46078f9e3ce9', 'cover-letter', generatedLetter);

		expect(await store.getTailoredInputs('4f591316-9a0f-4de0-b5c8-46078f9e3ce9')).to.deep.equal({
			cv,
			coverLetter,
			input: { jobDescription: 'A role description' },
		});
		expect(await store.getTailoredPdf('4f591316-9a0f-4de0-b5c8-46078f9e3ce9', 'cv')).to.deep.equal(generatedCv);
		expect(await store.getTailoredPdf('4f591316-9a0f-4de0-b5c8-46078f9e3ce9', 'cover-letter'))
			.to.deep.equal(generatedLetter);
	});

	it('cleans up only tailored jobs older than the retention period', async function () {
		const now = Date.now();
		const expiredId = '4f591316-9a0f-4de0-b5c8-46078f9e3ce9';
		const recentId = '5f591316-9a0f-4de0-b5c8-46078f9ce3e9';
		const dummyId = '6f591316-9a0f-4de0-b5c8-46078f9ce3e9';
		await store.createQueued({
			requestId: expiredId,
			requestedAt: new Date(now - 25 * 60 * 60 * 1_000).toISOString(),
			kind: 'tailored',
		});
		await store.createQueued({
			requestId: recentId,
			requestedAt: new Date(now - 60 * 60 * 1_000).toISOString(),
			kind: 'tailored',
		});
		await store.createQueued({
			requestId: dummyId,
			requestedAt: new Date(now - 25 * 60 * 60 * 1_000).toISOString(),
			kind: 'dummy',
		});

		expect(await store.cleanupExpiredTailoredJobs(24 * 60 * 60 * 1_000, now)).to.equal(1);
		expect(await store.getJob(expiredId)).to.equal(undefined);
		expect((await store.getJob(recentId))?.kind).to.equal('tailored');
		expect((await store.getJob(dummyId))?.kind).to.equal('dummy');
	});
});
