import { getAwsClients } from '../lib/clients.js';
import { errorResponse, jsonResponse } from '../lib/response.js';
import { isValidSalesforceId } from '../lib/validation.js';

/**
 * Factory for GET /files/{recordId} Lambda handler.
 * Queries DynamoDB GSI (RecordIdIndex) and generates fresh S3 Pre-Signed GET URLs.
 */
export function createHandler(injectedDeps = null) {
  return async function getFilesHandler(event) {
    if (event?.httpMethod === 'OPTIONS') {
      return jsonResponse(200, { ok: true });
    }

    const bucketName = process.env.BUCKET_NAME;
    const tableName = process.env.TABLE_NAME;
    const expirySeconds = Number(process.env.PRESIGNED_EXPIRY_SECONDS || 300);

    if (!bucketName || !tableName) {
      return errorResponse(500, 'CONFIGURATION_ERROR', 'Storage or metadata target is not configured.');
    }

    const recordId = event?.pathParameters?.recordId?.trim();
    if (!isValidSalesforceId(recordId)) {
      return errorResponse(
        400,
        'INVALID_RECORD_ID',
        'Path parameter recordId must be a valid 15- or 18-character Salesforce Record ID.'
      );
    }

    const forceDownload = event?.queryStringParameters?.download === 'true';

    try {
      const deps = injectedDeps || (await getAwsClients());

      const queryResult = await deps.docClient.send(
        new deps.QueryCommand({
          TableName: tableName,
          IndexName: 'RecordIdIndex',
          KeyConditionExpression: 'recordId = :rid',
          ExpressionAttributeValues: {
            ':rid': recordId
          },
          ScanIndexForward: false
        })
      );

      const items = queryResult?.Items || [];

      const files = await Promise.all(
        items.map(async (item) => {
          const dispositionType = forceDownload ? 'attachment' : 'inline';
          const safeHeaderFileName = String(item.fileName || 'document').replace(/["\\]/g, '_');

          const getObjectCmd = new deps.GetObjectCommand({
            Bucket: bucketName,
            Key: item.s3Key,
            ResponseContentDisposition: `${dispositionType}; filename="${safeHeaderFileName}"`
          });

          const downloadUrl = await deps.getSignedUrl(deps.s3Client, getObjectCmd, {
            expiresIn: expirySeconds
          });

          return {
            fileId: item.fileId,
            recordId: item.recordId,
            fileName: item.fileName,
            s3Key: item.s3Key,
            contentType: item.contentType,
            size: item.size,
            uploadedBy: item.uploadedBy,
            timestamp: item.timestamp,
            downloadUrl,
            expiresIn: expirySeconds
          };
        })
      );

      return jsonResponse(200, {
        recordId,
        count: files.length,
        files
      });
    } catch (err) {
      console.error('getFilesHandler error:', err);
      return errorResponse(500, 'INTERNAL_ERROR', 'Failed to retrieve files for Salesforce record.');
    }
  };
}

export const handler = createHandler();
