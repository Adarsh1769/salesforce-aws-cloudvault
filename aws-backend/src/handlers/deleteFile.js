import { getAwsClients } from '../lib/clients.js';
import { errorResponse, jsonResponse } from '../lib/response.js';
import { isValidFileId } from '../lib/validation.js';

/**
 * Factory for DELETE /files/{fileId} Lambda handler.
 * Removes the object from Amazon S3 and deletes its metadata record from DynamoDB.
 */
export function createHandler(injectedDeps = null) {
  return async function deleteFileHandler(event) {
    if (event?.httpMethod === 'OPTIONS') {
      return jsonResponse(200, { ok: true });
    }

    const bucketName = process.env.BUCKET_NAME;
    const tableName = process.env.TABLE_NAME;

    if (!bucketName || !tableName) {
      return errorResponse(500, 'CONFIGURATION_ERROR', 'Storage or metadata target is not configured.');
    }

    const fileId = event?.pathParameters?.fileId?.trim();
    if (!isValidFileId(fileId)) {
      return errorResponse(400, 'INVALID_FILE_ID', 'Path parameter fileId must be a valid UUID.');
    }

    try {
      const deps = injectedDeps || (await getAwsClients());

      const existing = await deps.docClient.send(
        new deps.GetCommand({
          TableName: tableName,
          Key: { fileId }
        })
      );

      if (!existing?.Item) {
        return errorResponse(404, 'FILE_NOT_FOUND', `No metadata record found for fileId ${fileId}.`);
      }

      const { s3Key, recordId, fileName } = existing.Item;

      await deps.s3Client.send(
        new deps.DeleteObjectCommand({
          Bucket: bucketName,
          Key: s3Key
        })
      );

      await deps.docClient.send(
        new deps.DeleteCommand({
          TableName: tableName,
          Key: { fileId }
        })
      );

      return jsonResponse(200, {
        deleted: true,
        fileId,
        recordId,
        fileName,
        s3Key
      });
    } catch (err) {
      console.error('deleteFileHandler error:', err);
      return errorResponse(500, 'INTERNAL_ERROR', 'Failed to delete file from S3 and DynamoDB.');
    }
  };
}

export const handler = createHandler();
