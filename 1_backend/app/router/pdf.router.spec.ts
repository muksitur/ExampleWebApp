import { mkdtemp, readdir, rm } from 'fs/promises';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import { expect } from 'chai';
import { createPdfRouter } from './pdf.router';
import { PdfRequestJob } from '../service/pdf-request.service';
import { createPdfJobStore, PdfJobStore } from '../service/pdf-job-storage.service';

const requestId = 'c5b62ca5-7aad-49f7-86e7-e5b39fba3db1';

describe('PDF request API', function () {
	let directory: string;
	let jobStore: PdfJobStore;

	beforeEach(async function () {
		directory = await mkdtemp(path.join(os.tmpdir(), 'example-pdf-api-'));
		jobStore = createPdfJobStore(directory);
	});

	afterEach(async function () {
		await rm(directory, { recursive: true, force: true });
	});

	function createTestApp(enqueue: (job: PdfRequestJob) => Promise<void>) {
		return express().use(express.json(), createPdfRouter(enqueue, jobStore));
	}

	it('queues a request with an empty body', async function () {
		const queued: PdfRequestJob[] = [];
		const response = await request(createTestApp(async (job) => {
			queued.push(job);
		}))
			.post('/')
			.expect(202);

		expect(response.body.requestId).to.match(
			/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
		);
		expect(response.body.status).to.equal('queued');
		expect(response.body.message).to.include('download automatically');
		expect(queued).to.have.length(1);
		expect(queued[0]).to.have.keys(['requestId', 'requestedAt']);

		const job = await jobStore.getJob(response.body.requestId);
		expect(job?.status).to.equal('queued');
	});

	it('reports job status and downloads a ready PDF', async function () {
		const job: PdfRequestJob = {
			requestId,
			requestedAt: new Date().toISOString(),
		};
		const pdf = Buffer.from('%PDF-1.7\n%%EOF');
		await jobStore.createQueued(job);
		await jobStore.writePdf(requestId, pdf);
		await jobStore.setStatus(job, 'ready');

		await request(createTestApp(async () => undefined))
			.get(`/${requestId}`)
			.expect(200)
			.expect(({ body }) => {
				expect(body).to.deep.equal({ requestId, status: 'ready' });
			});

		const download = await request(createTestApp(async () => undefined))
			.get(`/${requestId}/download`)
			.expect(200)
			.expect('Content-Type', /application\/pdf/)
			.expect('Content-Disposition', /attachment; filename="dummy-10mb\.pdf"/);

		expect(download.body).to.deep.equal(pdf);
	});

	it('does not allow downloading a PDF before the worker marks it ready', async function () {
		await jobStore.createQueued({
			requestId,
			requestedAt: new Date().toISOString(),
		});

		const response = await request(createTestApp(async () => undefined))
			.get(`/${requestId}/download`)
			.expect(409);

		expect(response.body.status).to.equal('queued');
	});

	it('rejects invalid IDs and returns not found for unknown jobs', async function () {
		const app = createTestApp(async () => undefined);
		await request(app).get('/not-a-uuid').expect(400);
		await request(app).get(`/${requestId}`).expect(404);
	});

	it('removes the queued record if RabbitMQ rejects the request', async function () {
		const response = await request(createTestApp(async () => {
			throw new Error('broker unavailable');
		}))
			.post('/')
			.expect(503);

		expect(response.body.message).to.include('could not be queued');
		const jobs = await readdir(directory);
		expect(jobs).to.deep.equal([]);
	});
});
