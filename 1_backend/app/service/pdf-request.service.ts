import { ChannelModel, ConfirmChannel, Options, connect } from 'amqplib';

export const PDF_REQUEST_QUEUE = 'pdf-requests';
export const PDF_RETRY_QUEUE = 'pdf-requests.retry';
export const PDF_FAILED_QUEUE = 'pdf-requests.failed';
const RETRY_DELAY_MS = 30_000;
const requestIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface PdfRequestJob {
	requestId: string;
	requestedAt: string;
	kind?: 'dummy' | 'tailored';
}

export function isValidRequestId(requestId: string) {
	return requestIdPattern.test(requestId);
}

let rabbitConnection: Promise<ChannelModel> | undefined;

function getRabbitMqOptions() {
	const hostname = process.env.RABBITMQ_HOST || 'localhost';
	const port = Number(process.env.RABBITMQ_PORT || 5672);
	const username = process.env.RABBITMQ_USER;
	const password = process.env.RABBITMQ_PASSWORD;

	if (!username || !password) {
		throw new Error('RABBITMQ_USER and RABBITMQ_PASSWORD must be configured');
	}
	if (!Number.isInteger(port) || port < 1 || port > 65535) {
		throw new Error('RABBITMQ_PORT must be a valid TCP port');
	}

	return {
		protocol: 'amqp',
		hostname,
		port,
		username,
		password,
		vhost: '/',
		heartbeat: 30,
	};
}

async function getRabbitConnection() {
	if (!rabbitConnection) {
		const attempt = connect(getRabbitMqOptions());
		rabbitConnection = attempt;
		try {
			const connection = await attempt;
			connection.on('error', (error) => {
				console.error('[PDF] RabbitMQ connection error', error);
			});
			connection.on('close', () => {
				if (rabbitConnection === attempt) {
					rabbitConnection = undefined;
				}
			});
			return connection;
		} catch (error) {
			if (rabbitConnection === attempt) {
				rabbitConnection = undefined;
			}
			throw error;
		}
	}

	return rabbitConnection;
}

export async function connectToRabbitMq() {
	return getRabbitConnection();
}

export async function assertPdfQueues(channel: ConfirmChannel) {
	await channel.assertQueue(PDF_FAILED_QUEUE, { durable: true });
	await channel.assertQueue(PDF_RETRY_QUEUE, {
		durable: true,
		arguments: {
			'x-message-ttl': RETRY_DELAY_MS,
			'x-dead-letter-exchange': '',
			'x-dead-letter-routing-key': PDF_REQUEST_QUEUE,
		},
	});
	await channel.assertQueue(PDF_REQUEST_QUEUE, {
		durable: true,
		arguments: {
			'x-dead-letter-exchange': '',
			'x-dead-letter-routing-key': PDF_FAILED_QUEUE,
		},
	});
}

export function publishConfirmed(
	channel: ConfirmChannel,
	queue: string,
	content: Buffer,
	options: Options.Publish
) {
	return new Promise<void>((resolve, reject) => {
		channel.sendToQueue(queue, content, options, (error) => {
			if (error) {
				reject(error);
				return;
			}
			resolve();
		});
	});
}

export async function enqueuePdfRequest(job: PdfRequestJob) {
	const connection = await getRabbitConnection();
	const channel = await connection.createConfirmChannel();
	try {
		await assertPdfQueues(channel);
		await publishConfirmed(
			channel,
			PDF_REQUEST_QUEUE,
			Buffer.from(JSON.stringify(job)),
			{
				contentType: 'application/json',
				messageId: job.requestId,
				persistent: true,
			}
		);
	} finally {
		await channel.close().catch((error) => {
			console.error('[PDF] Failed to close the RabbitMQ publisher channel', error);
		});
	}
}
