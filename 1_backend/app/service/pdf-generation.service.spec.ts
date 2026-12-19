import { expect } from 'chai';
import { createDummyPdf, DUMMY_PDF_SIZE_BYTES } from './pdf-generation.service';

describe('Dummy PDF generation', function () {
	it('produces a valid-looking PDF with the exact requested byte size', async function () {
		const pdf = await createDummyPdf('test-request-id');

		expect(pdf.length).to.equal(DUMMY_PDF_SIZE_BYTES);
		expect(pdf.subarray(0, 5).toString('ascii')).to.equal('%PDF-');
		expect(pdf.includes(Buffer.from('%%EOF'))).to.equal(true);
	});
});
