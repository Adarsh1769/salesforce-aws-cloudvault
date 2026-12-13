import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handlers/uploadUrl.js';
import { createMockDeps } from './mockDeps.js';

function setEnv() {
  process.env.BUCKET_NAME = 'test-cloudvault-bucket';
  process.env.TABLE_NAME = 'test-cloudvault-table';
  process.env.PRESIGNED_EXPIRY_SECONDS = '300';
  process.env.MAX_FILE_SIZE_BYTES = '52428800';
  process.env.ALLOWED_ORIGIN = '*';
}

test('POST /upload-url returns 201 with pre-signed PUT URL and writes DynamoDB metadata', async () => {
  setEnv();
  const deps = createMockDeps();
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({
      recordId: '0015g00000XYZ12ABC',
      fileName: 'Master Services Agreement.pdf',
      contentType: 'application/pdf',
      fileSize: 1048576,
      uploadedBy: 'Adarsh Patil'
    })
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.headers['Access-Control-Allow-Origin'], '*');

  const body = JSON.parse(response.body);
  assert.ok(body.fileId);
  assert.match(body.s3Key, /^records\/0015g00000XYZ12ABC\/.*Master_Services_Agreement\.pdf$/);
  assert.match(body.uploadUrl, /X-Amz-Expires=300/);
  assert.equal(body.metadata.recordId, '0015g00000XYZ12ABC');
  assert.equal(body.metadata.size, 1048576);
  assert.equal(body.metadata.uploadedBy, 'Adarsh Patil');

  assert.equal(deps.signedCalls.length, 1);
  assert.equal(deps.signedCalls[0].cmd.input.ServerSideEncryption, 'AES256');
  assert.equal(deps.ddbCalls.length, 1);
  assert.equal(deps.ddbCalls[0].input.TableName, 'test-cloudvault-table');
});

test('POST /upload-url returns 400 on invalid Salesforce Record ID', async () => {
  setEnv();
  const deps = createMockDeps();
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({
      recordId: 'invalid-id',
      fileName: 'contract.pdf',
      contentType: 'application/pdf',
      fileSize: 512
    })
  });

  assert.equal(response.statusCode, 400);
  const body = JSON.parse(response.body);
  assert.equal(body.error.code, 'VALIDATION_ERROR');
  assert.equal(deps.ddbCalls.length, 0);
});

test('POST /upload-url returns 500 when DynamoDB fails', async () => {
  setEnv();
  const deps = createMockDeps({
    onDdbSend: async () => {
      throw new Error('DynamoDB throttling');
    }
  });
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'POST',
    body: JSON.stringify({
      recordId: '0015g00000XYZ12ABC',
      fileName: 'contract.pdf',
      contentType: 'application/pdf',
      fileSize: 512
    })
  });

  assert.equal(response.statusCode, 500);
  const body = JSON.parse(response.body);
  assert.equal(body.error.code, 'INTERNAL_ERROR');
});
