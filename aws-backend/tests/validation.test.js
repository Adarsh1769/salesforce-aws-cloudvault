import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isValidFileId,
  isValidSalesforceId,
  parseJsonBody,
  sanitizeFileName,
  validateUploadRequest
} from '../src/lib/validation.js';

test('isValidSalesforceId accepts 15 and 18 char Salesforce IDs and rejects invalid ones', () => {
  assert.equal(isValidSalesforceId('0015g00000XYZ12'), true);
  assert.equal(isValidSalesforceId('0015g00000XYZ12ABC'), true);
  assert.equal(isValidSalesforceId('0015g00000XYZ1'), false);
  assert.equal(isValidSalesforceId('0015g00000XYZ12!@#'), false);
  assert.equal(isValidSalesforceId(''), false);
  assert.equal(isValidSalesforceId(null), false);
});

test('isValidFileId validates UUID v4 strings', () => {
  assert.equal(isValidFileId('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isValidFileId('not-a-uuid'), false);
});

test('sanitizeFileName removes path traversal and unsafe characters', () => {
  assert.equal(sanitizeFileName('../../etc/passwd'), 'passwd');
  assert.equal(sanitizeFileName('Q4 Financial Report (Final)!.pdf'), 'Q4_Financial_Report_Final_.pdf');
  assert.equal(sanitizeFileName('...hidden.txt'), 'hidden.txt');
  assert.equal(sanitizeFileName(''), '');
});

test('parseJsonBody parses valid JSON objects and rejects arrays or invalid JSON', () => {
  assert.deepEqual(parseJsonBody('{"a":1}'), { ok: true, data: { a: 1 } });
  assert.equal(parseJsonBody('[1,2]').ok, false);
  assert.equal(parseJsonBody('{bad').ok, false);
  assert.equal(parseJsonBody('').ok, false);
});

test('validateUploadRequest enforces required fields and file size cap', () => {
  const valid = validateUploadRequest(
    {
      recordId: '0015g00000XYZ12ABC',
      fileName: 'Architecture Deck.pdf',
      contentType: 'application/pdf',
      fileSize: 2048,
      uploadedBy: 'Adarsh Patil'
    },
    10000
  );
  assert.equal(valid.valid, true);
  assert.equal(valid.value.safeFileName, 'Architecture_Deck.pdf');

  const tooLarge = validateUploadRequest(
    {
      recordId: '0015g00000XYZ12ABC',
      fileName: 'huge.zip',
      contentType: 'application/zip',
      fileSize: 99999
    },
    10000
  );
  assert.equal(tooLarge.valid, false);
  assert.match(tooLarge.errors[0], /exceeds maximum allowed limit/);
});
