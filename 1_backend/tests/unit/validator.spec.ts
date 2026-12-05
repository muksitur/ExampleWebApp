import { expect } from 'chai';
import { describe, it } from 'mocha';
import {
	validateReqBody,
	validateReqBodyEachAttribute,
	validateUuid
} from '../../app/tools/validator';

function createResponse() {
	return {
		statusCode: 200,
		body: undefined as { message: string } | undefined,
		status(code: number) {
			this.statusCode = code;
			return this;
		},
		send(body: { message: string }) {
			this.body = body;
			return this;
		}
	};
}

describe('request validators', () => {
	it('accepts a request body with the expected attributes', () => {
		const body = { Name: 'Walk', Description: 'Take a walk' };

		expect(validateReqBody(['Name', 'Description'], body, createResponse())).to.equal(body);
	});

	it('rejects request bodies with unexpected or missing attributes', () => {
		const response = createResponse();

		validateReqBody(['Name'], { Name: 'Walk', Extra: true }, response);

		expect(response.statusCode).to.equal(400);
		expect(response.body?.message).to.include('Name');
	});

	it('accepts a subset of optional request attributes', () => {
		const body = { Name: 'Walk' };

		expect(validateReqBodyEachAttribute(['Name', 'Description'], body, createResponse())).to.equal(body);
	});

	it('rejects unrecognized optional request attributes', () => {
		const response = createResponse();

		validateReqBodyEachAttribute(['Name', 'Description'], { Extra: true }, response);

		expect(response.statusCode).to.equal(400);
	});

	it('accepts valid UUIDs and rejects malformed ones', () => {
		const uuid = '7724b120-ef8b-49e6-9c39-e5a1dd2c0153';
		const response = createResponse();

		expect(validateUuid(uuid, response)).to.equal(uuid);
		expect(validateUuid('not-a-uuid', response)).to.equal(response);
		expect(response.statusCode).to.equal(400);
		expect(response.body?.message).to.equal('UUID is not valid');
	});
});
