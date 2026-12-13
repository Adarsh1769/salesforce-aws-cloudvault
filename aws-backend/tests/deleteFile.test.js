import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from '../src/handlers/deleteFile.js';
import { MockDeleteCommand, MockGetCommand, createMockDeps } from './mockDeps.js';

function setEnv() {
  process.env.BUCKET_NAME = 'test-cloudvault-bucket';
  process.env.TABLE_NAME = 'test-cloudvault-table';
  process.env.ALLOWED_ORIGIN = '*';
}

test('DELETE /files/{fileId} deletes S3 object and DynamoDB metadata item', async () => {
  setEnv();
  const fileId = '550e8400-e29b-41d4-a716-446655440000';
  const deps = createMockDeps({
    onDdbSend: async (cmd) => {
      if (cmd instanceof MockGetCommand) {
        return {
          Item: {
            fileId,
            recordId: '0015g00000XYZ12ABC',
            fileName: 'Old_Proposal.pdf',
            s3Key: `records/0015g00000XYZ12ABC/${fileId}-Old_Proposal.pdf`
          }
        };
      }
      if (cmd instanceof MockDeleteCommand) {
        return {};
      }
      return {};
    }
  });
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'DELETE',
    pathParameters: { fileId }
  });

  assert.equal(response.statusCode, 200);
  const body = JSON.parse(response.body);
  assert.equal(body.deleted, true);
  assert.equal(body.fileId, fileId);
  assert.equal(deps.s3Calls.length, 1);
  assert.equal(deps.s3Calls[0].input.Key, `records/0015g00000XYZ12ABC/${fileId}-Old_Proposal.pdf`);
  assert.equal(deps.ddbCalls.length, 2);
});

test('DELETE /files/{fileId} returns 404 when metadata record is missing', async () => {
  setEnv();
  const fileId = '550e8400-e29b-41d4-a716-446655440001';
  const deps = createMockDeps({
    onDdbSend: async () => ({})
  });
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'DELETE',
    pathParameters: { fileId }
  });

  assert.equal(response.statusCode, 404);
  const body = JSON.parse(response.body);
  assert.equal(body.error.code, 'FILE_NOT_FOUND');
  assert.equal(deps.s3Calls.length, 0);
});

test('DELETE /files/{fileId} returns 400 when fileId is not a valid UUID', async () => {
  setEnv();
  const deps = createMockDeps();
  const handler = createHandler(deps);

  const response = await handler({
    httpMethod: 'DELETE',
    pathParameters: { fileId: 'not-valid' }
  });

  assert.equal(response.statusCode, 400);
  const body = JSON.parse(response.body);
  assert.equal(body.error.code, 'INVALID_FILE_ID');
});
