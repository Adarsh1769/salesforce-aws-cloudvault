import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handlers/getFiles.js';
import { createMockDeps } from './mockDeps.js';

function setEnv() {
  process.env.BUCKET_NAME = 'test-cloudvault-bucket';
  process.env.TABLE_NAME = 'test-cloudvault-table';
  process.env.PRESIGNED_EXPIRY_SECONDS = '300';
  process.env.ALLOWED_ORIGIN = '*';
}

test('GET /files/{recordId} returns files with fresh Pre-Signed GET URLs', async () => {
  setEnv();
  const deps = createMockDeps({
    onDdbSend: async () => ({
      Items: [
        {
          fileId: '550e8400-e29b-41d4-a716-446655440000',
          recordId: '0015g00000XYZ12ABC',
          fileName: 'SLA_2026.pdf',
          s3Key: 'records/0015g00000XYZ12ABC/550e8400-SLA_2026.pdf',
          contentType: 'application/pdf',
          size: 450120,
          uploadedBy: 'Adarsh Patil',
          timestamp: '2026-12-01T10:00:00.000Z'
        }
      ]
    })
  });
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'GET',
    pathParameters: { recordId: '0015g00000XYZ12ABC' }
  });

  assert.equal(response.statusCode, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.recordId, '0015g00000XYZ12ABC');
  assert.equal(body.count, 1);
  assert.equal(body.files[0].fileName, 'SLA_2026.pdf');
  assert.match(body.files[0].downloadUrl, /X-Amz-Expires=300/);
  assert.equal(deps.ddbCalls[0].input.IndexName, 'RecordIdIndex');
  assert.equal(deps.signedCalls[0].cmd.input.ResponseContentDisposition, 'inline; filename="SLA_2026.pdf"');
});

test('GET /files/{recordId}?download=true sets attachment Content-Disposition', async () => {
  setEnv();
  const deps = createMockDeps({
    onDdbSend: async () => ({
      Items: [
        {
          fileId: '550e8400-e29b-41d4-a716-446655440000',
          recordId: '0015g00000XYZ12ABC',
          fileName: 'Export.csv',
          s3Key: 'records/0015g00000XYZ12ABC/550e8400-Export.csv',
          contentType: 'text/csv',
          size: 1200,
          uploadedBy: 'Adarsh Patil',
          timestamp: '2026-12-01T10:00:00.000Z'
        }
      ]
    })
  });
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'GET',
    pathParameters: { recordId: '0015g00000XYZ12ABC' },
    queryStringParameters: { download: 'true' }
  });

  assert.equal(response.statusCode, 200);
  assert.equal(deps.signedCalls[0].cmd.input.ResponseContentDisposition, 'attachment; filename="Export.csv"');
});

test('GET /files/{recordId} rejects invalid recordId with 400', async () => {
  setEnv();
  const deps = createMockDeps();
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'GET',
    pathParameters: { recordId: 'bad-id' }
  });

  assert.equal(response.statusCode, 400);
  const body = JSON.parse(response.body);
  assert.equal(body.error.code, 'INVALID_RECORD_ID');
});
