import 'dotenv/config';
import {
	ConfirmChannel,
	ConsumeMessage,
	Options,
} from 'amqplib';
import {
	assertPdfQueues,
	connectToRabbitMq,
	PDF_FAILED_QUEUE,
	PDF_REQUEST_QUEUE,
	PDF_RETRY_QUEUE,
	PdfRequestJob,
	isValidRequestId,
	publishConfirmed,
} from './service/pdf-request.service';
import { createDummyPdf } from './service/pdf-generation.service';
import { pdfJobStore } from './service/pdf-job-storage.service';

const MAX_RETRIES = 3;

function parseJob(content: Buffer): PdfRequestJob {
	const parsed: unknown = JSON.parse(content.toString('utf8'));
	if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
		throw new Error('Invalid PDF request message');
	}

	const job = parsed as Record<string, unknown>;
	if (
		typeof job.requestId !== 'string'
		|| !isValidRequestId(job.requestId)
		|| typeof job.requestedAt !== 'string'
	) {
		throw new Error('Invalid PDF request message');
	}

	return {
		requestId: job.requestId,
		requestedAt: job.requestedAt,
	};
}

async function retryOrFail(channel: ConfirmChannel, message: ConsumeMessage, job: PdfRequestJob) {
	const retryCountValue = Number(message.properties.headers?.['x-retry-count'] ?? 0);
	const retryCount = Number.isInteger(retryCountValue) && retryCountValue >= 0
		? retryCountValue
		: 0;

	if (retryCount >= MAX_RETRIES) {
		console.error(`[PDF] Request ${job.requestId} exhausted retries; moving it to ${PDF_FAILED_QUEUE}`);
		try {
			await pdfJobStore.setStatus(
				job,
				'failed',
				'PDF generation failed after multiple attempts.'
			);
		} catch (error) {
			console.error(`[PDF] Failed to record terminal status for ${job.requestId}`, error);
		}
		channel.nack(message, false, false);
		return;
	}

	const options: Options.Publish = {
		contentType: message.properties.contentType || 'application/json',
		messageId: message.properties.messageId,
		persistent: true,
		headers: {
			...message.properties.headers,
			'x-retry-count': retryCount + 1,
		},
	};

	try {
		await publishConfirmed(channel, PDF_RETRY_QUEUE, message.content, options);
		channel.ack(message);
		console.error(`[PDF] Request ${job.requestId} scheduled for retry ${retryCount + 1}/${MAX_RETRIES}`);
	} catch (error) {
		console.error(`[PDF] Could not schedule retry for request ${job.requestId}`, error);
		channel.nack(message, false, true);
	}
}

async function processMessage(channel: ConfirmChannel, message: ConsumeMessage) {
	let job: PdfRequestJob;
	try {
		job = parseJob(message.content);
	} catch (error) {
		console.error('[PDF] Rejecting invalid RabbitMQ request message', error);
		channel.nack(message, false, false);
		return;
	}

	try {
		await pdfJobStore.setStatus(job, 'processing');
		const pdf = await createDummyPdf(job.requestId);
		await pdfJobStore.writePdf(job.requestId, pdf);
		await pdfJobStore.setStatus(job, 'ready');
		channel.ack(message);
		console.log(`[PDF] Request ${job.requestId} PDF generated and ready for download`);
	} catch (error) {
		console.error(`[PDF] Request ${job.requestId} processing failed`, error);
		await retryOrFail(channel, message, job);
	}
}

async function startWorker() {
	const connection = await connectToRabbitMq();
	connection.on('close', () => console.error('[PDF] RabbitMQ worker connection closed'));

	const channel = await connection.createConfirmChannel();
	channel.on('error', (error) => console.error('[PDF] RabbitMQ worker channel error', error));
	await assertPdfQueues(channel);
	await channel.prefetch(1);
	await channel.consume(PDF_REQUEST_QUEUE, (message) => {
		if (message) {
			void processMessage(channel, message).catch((error) => {
				console.error('[PDF] Unexpected worker failure', error);
				channel.nack(message, false, true);
			});
		}
	});

	console.log('[PDF] RabbitMQ worker is ready');

	const shutdown = async () => {
		console.log('[PDF] Shutting down RabbitMQ worker');
		try {
			await channel.close();
			await connection.close();
		} catch (error) {
			console.error('[PDF] Failed to close RabbitMQ worker cleanly', error);
			process.exitCode = 1;
		}
	};
	process.once('SIGINT', () => void shutdown());
	process.once('SIGTERM', () => void shutdown());
}

void startWorker().catch((error) => {
	console.error('[PDF] RabbitMQ worker failed to start', error);
	process.exit(1);
});
