import asyncHandler from 'express-async-handler';
import express from 'express';
import { v4 as uuidv4 } from 'uuid';
import {
	enqueuePdfRequest,
	isValidRequestId,
	PdfRequestJob,
} from '../service/pdf-request.service';
import { PdfJobStore, pdfJobStore } from '../service/pdf-job-storage.service';

type EnqueueRequest = (job: PdfRequestJob) => Promise<void>;

export function createPdfRouter(
	enqueueRequest: EnqueueRequest = enqueuePdfRequest,
	jobStore: PdfJobStore = pdfJobStore
) {
	const router = express.Router();

	/**
	 * @swagger
	 * /example/v1/pdf-requests:
	 *   post:
	 *     operationId: requestDummyPdf
	 *     tags:
	 *       - pdf
	 *     summary: Queue a 10 MB dummy PDF for generation.
	 *     responses:
	 *       202:
	 *         description: Job accepted by RabbitMQ.
	 *       503:
	 *         description: Job could not be queued or persisted.
	 */
	router.post('/', asyncHandler(async (_req, res) => {
		const job: PdfRequestJob = {
			requestId: uuidv4(),
			requestedAt: new Date().toISOString(),
		};

		try {
			await jobStore.createQueued(job);
		} catch (error) {
			console.error(`[PDF] Failed to create job record ${job.requestId}`, error);
			res.status(503).send({
				message: 'The PDF job could not be saved. Please try again later.',
			});
			return;
		}

		try {
			await enqueueRequest(job);
		} catch (error) {
			console.error(`[PDF] Failed to queue request ${job.requestId}`, error);
			try {
				await jobStore.removeJob(job.requestId);
			} catch (cleanupError) {
				console.error(`[PDF] Failed to remove unqueued job ${job.requestId}`, cleanupError);
			}
			res.status(503).send({
				message: 'The PDF job could not be queued. Please try again later.',
			});
			return;
		}

		console.log(`[PDF] Request ${job.requestId} forwarded to RabbitMQ`);
		res.status(202).send({
			requestId: job.requestId,
			status: 'queued',
			message: 'PDF generation queued. It will download automatically when ready.',
		});
	}));

	/**
	 * @swagger
	 * /example/v1/pdf-requests/{requestId}:
	 *   get:
	 *     operationId: getPdfRequestStatus
	 *     tags:
	 *       - pdf
	 *     summary: Get the status of a PDF generation job.
	 *     parameters:
	 *       - name: requestId
	 *         in: path
	 *         required: true
	 *         schema:
	 *           type: string
	 *           format: uuid
	 *     responses:
	 *       200:
	 *         description: Current job status.
	 *       404:
	 *         description: Job not found.
	 */
	router.get('/:requestId', asyncHandler(async (req, res) => {
		const { requestId } = req.params;
		if (!isValidRequestId(requestId)) {
			res.status(400).send({ message: 'A valid request ID is required' });
			return;
		}

		const job = await jobStore.getJob(requestId);
		if (!job) {
			res.status(404).send({ message: 'PDF request not found' });
			return;
		}

		res.status(200).send({
			requestId: job.requestId,
			status: job.status,
			...(job.message ? { message: job.message } : {}),
		});
	}));

	/**
	 * @swagger
	 * /example/v1/pdf-requests/{requestId}/download:
	 *   get:
	 *     operationId: downloadGeneratedPdf
	 *     tags:
	 *       - pdf
	 *     summary: Download a generated 10 MB dummy PDF.
	 *     parameters:
	 *       - name: requestId
	 *         in: path
	 *         required: true
	 *         schema:
	 *           type: string
	 *           format: uuid
	 *     responses:
	 *       200:
	 *         description: Generated PDF.
	 *         content:
	 *           application/pdf:
	 *             schema:
	 *               type: string
	 *               format: binary
	 *       404:
	 *         description: Job not found.
	 *       409:
	 *         description: PDF is not ready yet.
	 */
	router.get('/:requestId/download', asyncHandler(async (req, res) => {
		const { requestId } = req.params;
		if (!isValidRequestId(requestId)) {
			res.status(400).send({ message: 'A valid request ID is required' });
			return;
		}

		const job = await jobStore.getJob(requestId);
		if (!job) {
			res.status(404).send({ message: 'PDF request not found' });
			return;
		}
		if (job.status !== 'ready') {
			res.status(409).send({
				message: 'The PDF is not ready to download',
				status: job.status,
			});
			return;
		}

		let pdf: Buffer;
		try {
			pdf = await jobStore.getPdf(requestId);
		} catch (error) {
			console.error(`[PDF] Ready job ${requestId} has no readable PDF`, error);
			res.status(500).send({ message: 'The generated PDF could not be read' });
			return;
		}

		res
			.status(200)
			.type('application/pdf')
			.set('Content-Disposition', 'attachment; filename="dummy-10mb.pdf"')
			.send(pdf);
	}));

	return router;
}

export default createPdfRouter();
