import crypto from 'node:crypto';
import { getAwsClients } from '../lib/clients.js';
import { errorResponse, jsonResponse } from '../lib/response.js';
import { parseJsonBody, validateUploadRequest } from '../lib/validation.js';

/**
 * Factory for POST /upload-url Lambda handler.
 * Generates an S3 Pre-Signed PUT URL and logs metadata in DynamoDB.
 */
export function createHandler(injectedDeps = null) {
  return async function uploadUrlHandler(event) {
    if (event?.httpMethod === 'OPTIONS') {
      return jsonResponse(200, { ok: true });
    }

    const bucketName = process.env.BUCKET_NAME;
    const tableName = process.env.TABLE_NAME;
    const expirySeconds = Number(process.env.PRESIGNED_EXPIRY_SECONDS || 300);
    const maxFileSizeBytes = Number(process.env.MAX_FILE_SIZE_BYTES || 52428800);

    if (!bucketName || !tableName) {
      return errorResponse(500, 'CONFIGURATION_ERROR', 'Storage or metadata target is not configured.');
    }

    const parsedBody = parseJsonBody(event?.body);
    if (!parsedBody.ok) {
      return errorResponse(400, 'INVALID_JSON', parsedBody.error);
    }

    const validation = validateUploadRequest(parsedBody.data, maxFileSizeBytes);
    if (!validation.valid) {
      return errorResponse(400, 'VALIDATION_ERROR', 'Invalid upload request payload.', validation.errors);
    }

    const { recordId, originalFileName, safeFileName, contentType, fileSize, uploadedBy } = validation.value;
    const fileId = crypto.randomUUID();
    const timestamp = new Date().toISOString();
    const s3Key = `records/${recordId}/${fileId}-${safeFileName}`;

    try {
      const deps = injectedDeps || (await getAwsClients());

      const putObjectCmd = new deps.PutObjectCommand({
        Bucket: bucketName,
        Key: s3Key,
        ContentType: contentType,
        ContentLength: fileSize,
        ServerSideEncryption: 'AES256',
        Metadata: {
          'record-id': recordId,
          'file-id': fileId,
          'uploaded-by': uploadedBy
        }
      });

      const uploadUrl = await deps.getSignedUrl(deps.s3Client, putObjectCmd, {
        expiresIn: expirySeconds
      });

      const item = {
        fileId,
        recordId,
        fileName: originalFileName,
        s3Key,
        contentType,
        size: fileSize,
        uploadedBy,
        timestamp,
        status: 'ACTIVE'
      };

      await deps.docClient.send(
        new deps.PutCommand({
          TableName: tableName,
          Item: item,
          ConditionExpression: 'attribute_not_exists(fileId)'
        })
      );

      return jsonResponse(201, {
        fileId,
        s3Key,
        uploadUrl,
        expiresIn: expirySeconds,
        metadata: item
      });
    } catch (err) {
      console.error('uploadUrlHandler error:', err);
      return errorResponse(500, 'INTERNAL_ERROR', 'Failed to generate pre-signed upload URL.');
    }
  };
}

export const handler = createHandler();
