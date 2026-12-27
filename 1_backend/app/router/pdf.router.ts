import asyncHandler from 'express-async-handler';
import express from 'express';
import multer, { MulterError } from 'multer';
import { v4 as uuidv4 } from 'uuid';
import {
	enqueuePdfRequest,
	isValidRequestId,
	PdfRequestJob,
} from '../service/pdf-request.service';
import { PdfJobStore, pdfJobStore } from '../service/pdf-job-storage.service';
import { validateJobPostingUrl } from '../service/tailored-document.service';

type EnqueueRequest = (job: PdfRequestJob) => Promise<void>;

export function createPdfRouter(
	enqueueRequest: EnqueueRequest = enqueuePdfRequest,
	jobStore: PdfJobStore = pdfJobStore
) {
	const router = express.Router();
	const uploadTailoringFiles = multer({
		storage: multer.memoryStorage(),
		limits: { fileSize: 10 * 1024 * 1024, files: 2, fields: 2, fieldSize: 25_000 },
	}).fields([
		{ name: 'cv', maxCount: 1 },
		{ name: 'coverLetter', maxCount: 1 },
	]);

	function parseTailoringUpload(req: express.Request) {
		const files = req.files as Record<string, Express.Multer.File[]> | undefined;
		const cv = files?.cv?.[0];
		const coverLetter = files?.coverLetter?.[0];
		if (!cv || !coverLetter) {
			throw new Error('Upload both a CV PDF and a cover letter PDF.');
		}
		if (cv.mimetype !== 'application/pdf' || coverLetter.mimetype !== 'application/pdf') {
			throw new Error('Both uploaded documents must be PDF files.');
		}
		if (
			cv.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
			|| coverLetter.buffer.subarray(0, 5).toString('ascii') !== '%PDF-'
		) {
			throw new Error('Both uploaded documents must contain valid PDF files.');
		}

		const jobUrl = typeof req.body.jobUrl === 'string' ? req.body.jobUrl.trim() : '';
		const jobDescription = typeof req.body.jobDescription === 'string'
			? req.body.jobDescription.trim()
			: '';
		if (jobUrl) {
			validateJobPostingUrl(jobUrl);
		}
		if (!jobUrl && jobDescription.length < 100) {
			throw new Error('Enter a supported job-posting URL or paste at least 100 characters of job description.');
		}
		if (jobDescription.length > 25_000) {
			throw new Error('The pasted job description must be no more than 25,000 characters.');
		}
		return {
			cv,
			coverLetter,
			jobUrl,
			jobDescription,
		};
	}

	function handleTailoringUpload(
		req: express.Request,
		res: express.Response,
		next: express.NextFunction
	) {
		uploadTailoringFiles(req, res, (error: unknown) => {
			if (error instanceof MulterError) {
				const status = error.code === 'LIMIT_FILE_SIZE' ? 413 : 400;
				res.status(status).send({
					message: error.code === 'LIMIT_FILE_SIZE'
						? 'Each PDF must be 10 MB or smaller.'
						: 'The upload must contain one CV PDF, one cover letter PDF, and valid job details.',
				});
				return;
			}
			if (error) {
				next(error);
				return;
			}
			next();
		});
	}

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

	router.post('/tailored', handleTailoringUpload, asyncHandler(async (req, res) => {
		let input: ReturnType<typeof parseTailoringUpload>;
		try {
			input = parseTailoringUpload(req);
		} catch (error) {
			res.status(400).send({
				message: error instanceof Error ? error.message : 'The submitted documents are invalid.',
			});
			return;
		}

		const job: PdfRequestJob = {
			requestId: uuidv4(),
			requestedAt: new Date().toISOString(),
			kind: 'tailored',
		};
		try {
			await jobStore.createQueued(job);
			await jobStore.writeTailoredInputs(
				job.requestId,
				input.cv.buffer,
				input.coverLetter.buffer,
				{
					...(input.jobUrl ? { jobUrl: input.jobUrl } : {}),
					...(input.jobDescription ? { jobDescription: input.jobDescription } : {}),
				}
			);
			await enqueueRequest(job);
		} catch (error) {
			console.error(`[PDF] Failed to queue tailored document job ${job.requestId}`, error);
			try {
				await jobStore.removeJob(job.requestId);
			} catch (cleanupError) {
				console.error(`[PDF] Failed to clean up tailored job ${job.requestId}`, cleanupError);
			}
			res.status(503).send({
				message: 'The tailored-document job could not be saved or queued. Please try again later.',
			});
			return;
		}

		res.status(202).send({
			requestId: job.requestId,
			status: 'queued',
			kind: 'tailored',
			message: 'Your CV and cover letter were queued for local-model tailoring.',
		});
	}));

	/**
	 * @swagger
	 * /example/v1/pdf-requests/tailored:
	 *   post:
	 *     operationId: requestTailoredApplicationPdfs
	 *     tags:
	 *       - pdf
	 *     summary: Queue local-model tailoring for a CV and cover letter.
	 *     requestBody:
	 *       required: true
	 *       content:
	 *         multipart/form-data:
	 *           schema:
	 *             type: object
	 *             required: [cv, coverLetter]
	 *             properties:
	 *               cv:
	 *                 type: string
	 *                 format: binary
	 *               coverLetter:
	 *                 type: string
	 *                 format: binary
	 *               jobUrl:
	 *                 type: string
	 *                 format: uri
	 *               jobDescription:
	 *                 type: string
	 *     responses:
	 *       202:
	 *         description: Tailoring job accepted by RabbitMQ.
	 *       400:
	 *         description: Invalid upload or unsupported job-posting URL.
	 *       503:
	 *         description: Job could not be queued or persisted.
	 */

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
			...(job.kind ? { kind: job.kind } : {}),
			...(job.message ? { message: job.message } : {}),
		});
	}));

	/**
	 * @swagger
	 * /example/v1/pdf-requests/{requestId}/download/{document}:
	 *   get:
	 *     operationId: downloadTailoredApplicationPdf
	 *     tags:
	 *       - pdf
	 *     summary: Download a generated tailored CV or cover-letter PDF.
	 *     parameters:
	 *       - name: requestId
	 *         in: path
	 *         required: true
	 *         schema:
	 *           type: string
	 *           format: uuid
	 *       - name: document
	 *         in: path
	 *         required: true
	 *         schema:
	 *           type: string
	 *           enum: [cv, cover-letter]
	 *     responses:
	 *       200:
	 *         description: Generated ATS-friendly PDF draft.
	 *       404:
	 *         description: Job or file not found or expired.
	 *       409:
	 *         description: Document is not ready yet.
	 */
	router.get('/:requestId/download/:document', asyncHandler(async (req, res) => {
		const { requestId, document } = req.params;
		if (!isValidRequestId(requestId)) {
			res.status(400).send({ message: 'A valid request ID is required' });
			return;
		}
		if (document !== 'cv' && document !== 'cover-letter') {
			res.status(404).send({ message: 'Tailored document not found' });
			return;
		}
		const job = await jobStore.getJob(requestId);
		if (!job || job.kind !== 'tailored') {
			res.status(404).send({ message: 'Tailored document request not found' });
			return;
		}
		if (job.status !== 'ready') {
			res.status(409).send({
				message: 'The tailored document is not ready to download',
				status: job.status,
			});
			return;
		}

		try {
			const pdf = await jobStore.getTailoredPdf(requestId, document);
			const filename = document === 'cv' ? 'tailored-cv.pdf' : 'tailored-cover-letter.pdf';
			res
				.status(200)
				.type('application/pdf')
				.set('Cache-Control', 'no-store')
				.set('Content-Disposition', `attachment; filename="${filename}"`)
				.send(pdf);
		} catch (error) {
			console.error(`[PDF] Tailored ${document} for job ${requestId} is unavailable`, error);
			if (
				typeof error === 'object'
				&& error !== null
				&& Reflect.get(error, 'code') === 'ENOENT'
			) {
				res.status(404).send({ message: 'The tailored PDF is no longer available. Submit the documents again.' });
				return;
			}
			res.status(500).send({ message: 'The tailored PDF could not be read.' });
		}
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
