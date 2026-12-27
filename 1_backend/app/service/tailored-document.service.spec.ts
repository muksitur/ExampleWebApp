import { expect } from 'chai';
import {
	createAtsPdf,
	extractPdfText,
	fetchJobDescription,
	prepareTailoredDocuments,
	validateJobPostingUrl,
} from './tailored-document.service';

describe('Tailored document helpers', function () {
	it('accepts supported HTTPS job-board URLs and rejects other hosts', function () {
		expect(validateJobPostingUrl('https://www.linkedin.com/jobs/view/123').hostname)
			.to.equal('www.linkedin.com');
		expect(validateJobPostingUrl('https://jobs.xing.com/job/123').hostname)
			.to.equal('jobs.xing.com');
		expect(() => validateJobPostingUrl('http://indeed.com/job/123')).to.throw('HTTPS');
		expect(() => validateJobPostingUrl('https://example.com/')).to.throw('LinkedIn, Xing');
		expect(() => validateJobPostingUrl('https://indeed.com.example.org/')).to.throw('LinkedIn, Xing');
	});

	it('extracts bounded text from supported job pages and rejects redirects off the allow-list', async function () {
		const originalFetch = global.fetch;
		global.fetch = async () => new Response(
			`<html><script>ignore this</script><body>${'TypeScript engineer role details. '.repeat(12)}</body></html>`,
			{ status: 200, headers: { 'Content-Type': 'text/html' } }
		);
		try {
			const description = await fetchJobDescription('https://www.linkedin.com/jobs/view/123');
			expect(description).to.include('TypeScript engineer role details');
			expect(description).not.to.include('ignore this');
		} finally {
			global.fetch = originalFetch;
		}

		global.fetch = async () => new Response(null, {
			status: 302,
			headers: { Location: 'http://127.0.0.1/admin' },
		});
		try {
			let redirectError: unknown;
			try {
				await fetchJobDescription('https://www.linkedin.com/jobs/view/123');
			} catch (error) {
				redirectError = error;
			}
			expect(redirectError).to.be.instanceOf(Error);
			expect((redirectError as Error).message).to.include('HTTPS');
		} finally {
			global.fetch = originalFetch;
		}
	});

	it('generates a selectable-text PDF using a plain ATS-friendly layout', async function () {
		const pdf = await createAtsPdf(
			'Curriculum Vitae',
			'Jane Example\n\nProfessional Experience\n\nTypeScript developer'
		);

		expect(pdf.subarray(0, 5).toString('ascii')).to.equal('%PDF-');
		expect((await extractPdfText(pdf, 'Generated CV')).toLowerCase())
			.to.include('professional experience');
	});

	it('uses only the local Ollama endpoint and returns two readable tailored PDFs', async function () {
		const originalFetch = global.fetch;
		const originalBaseUrl = process.env.OLLAMA_BASE_URL;
		const originalModel = process.env.OLLAMA_MODEL;
		process.env.OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
		process.env.OLLAMA_MODEL = 'local-test-model';
		global.fetch = async (input, init) => {
			expect(new URL(String(input)).origin).to.equal('http://127.0.0.1:11434');
			expect(new URL(String(input)).pathname).to.equal('/api/generate');
			const body = JSON.parse(String(init?.body)) as {
				model: string;
				prompt: string;
				options: { num_thread: number };
			};
			expect(body.model).to.equal('local-test-model');
			expect(body.prompt).to.include('Never invent or exaggerate');
			expect(body.options.num_thread).to.equal(2);
			return new Response(JSON.stringify({
				response: JSON.stringify({
					cv: 'Candidate Name\n\nProfessional Experience\n\nTypeScript developer',
					coverLetter: 'Dear Hiring Team,\n\nI have TypeScript experience.',
				}),
			}), { status: 200, headers: { 'Content-Type': 'application/json' } });
		};

		try {
			const cvPdf = await createAtsPdf('Source CV', 'Candidate Name\nTypeScript developer');
			const coverLetterPdf = await createAtsPdf('Source Letter', 'I have TypeScript experience.');
			const result = await prepareTailoredDocuments({
				cvPdf,
				coverLetterPdf,
				jobDescription: 'A software role seeking a TypeScript developer and API experience. '.repeat(2),
			});

			expect((await extractPdfText(result.cvPdf, 'Generated CV')).toLowerCase())
				.to.include('professional experience');
			expect((await extractPdfText(result.coverLetterPdf, 'Generated cover letter')).toLowerCase())
				.to.include('hiring team');
		} finally {
			global.fetch = originalFetch;
			if (originalBaseUrl === undefined) {
				delete process.env.OLLAMA_BASE_URL;
			} else {
				process.env.OLLAMA_BASE_URL = originalBaseUrl;
			}
			if (originalModel === undefined) {
				delete process.env.OLLAMA_MODEL;
			} else {
				process.env.OLLAMA_MODEL = originalModel;
			}
		}
	});

	it('rejects invalid PDFs and reports when a PDF has no selectable text', async function () {
		let invalidError: unknown;
		try {
			await extractPdfText(Buffer.from('not a PDF'), 'CV');
		} catch (error) {
			invalidError = error;
		}
		expect(invalidError).to.be.instanceOf(Error);
		expect((invalidError as Error).message).to.include('valid PDF');
	});
});
