/**
 * Input validation and sanitization helpers for CloudVault API requests.
 */

const SALESFORCE_ID_REGEX = /^[a-zA-Z0-9]{15}(?:[a-zA-Z0-9]{3})?$/;
const FILE_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const CONTENT_TYPE_REGEX = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i;

const DEFAULT_MAX_FILE_SIZE = 52428800; // 50 MB

export function parseJsonBody(rawBody) {
  if (!rawBody) {
    return { ok: false, error: 'Request body is required.' };
  }
  if (typeof rawBody === 'object') {
    return { ok: true, data: rawBody };
  }
  try {
    const parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'Request body must be a JSON object.' };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, error: 'Malformed JSON in request body.' };
  }
}

export function isValidSalesforceId(recordId) {
  return typeof recordId === 'string' && SALESFORCE_ID_REGEX.test(recordId.trim());
}

export function isValidFileId(fileId) {
  return typeof fileId === 'string' && FILE_ID_REGEX.test(fileId.trim());
}

/**
 * Strips directory traversal, control characters, and unsafe path characters
 * while preserving readable filenames and extensions.
 */
export function sanitizeFileName(fileName) {
  if (typeof fileName !== 'string') {
    return '';
  }
  const baseName = fileName.split(/[\\/]/).pop() || '';
  const cleaned = baseName
    .replace(/[\x00-\x1f\x7f]/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/_{2,}/g, '_')
    .replace(/^\.+/, '')
    .trim();

  return cleaned.slice(0, 180);
}

export function validateUploadRequest(payload, maxFileSizeBytes = DEFAULT_MAX_FILE_SIZE) {
  const errors = [];

  const recordId = typeof payload.recordId === 'string' ? payload.recordId.trim() : '';
  if (!isValidSalesforceId(recordId)) {
    errors.push('recordId must be a valid 15- or 18-character Salesforce Record ID.');
  }

  const safeFileName = sanitizeFileName(payload.fileName);
  if (!safeFileName) {
    errors.push('fileName is required and must contain valid characters.');
  }

  const contentType =
    typeof payload.contentType === 'string' && payload.contentType.trim()
      ? payload.contentType.trim()
      : 'application/octet-stream';

  if (!CONTENT_TYPE_REGEX.test(contentType)) {
    errors.push('contentType must be a valid MIME type (e.g., application/pdf).');
  }

  const rawSize = payload.fileSize ?? payload.size;
  const fileSize = Number(rawSize);
  if (!Number.isFinite(fileSize) || fileSize <= 0 || !Number.isInteger(fileSize)) {
    errors.push('fileSize must be a positive integer representing bytes.');
  } else if (fileSize > maxFileSizeBytes) {
    errors.push(`fileSize exceeds maximum allowed limit of ${maxFileSizeBytes} bytes.`);
  }

  const uploadedBy =
    typeof payload.uploadedBy === 'string' && payload.uploadedBy.trim()
      ? payload.uploadedBy.trim().slice(0, 120)
      : 'Salesforce User';

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  return {
    valid: true,
    value: {
      recordId,
      originalFileName: payload.fileName.trim(),
      safeFileName,
      contentType,
      fileSize,
      uploadedBy
    }
  };
}
