/**
 * Lazily initializes and caches AWS SDK v3 clients across Lambda invocations
 * while allowing full dependency injection in unit tests.
 */

let cachedClients = null;

export async function getAwsClients() {
  if (cachedClients) {
    return cachedClients;
  }

  const [s3Mod, ddbMod, ddbDocMod, presignerMod] = await Promise.all([
    import('@aws-sdk/client-s3'),
    import('@aws-sdk/client-dynamodb'),
    import('@aws-sdk/lib-dynamodb'),
    import('@aws-sdk/s3-request-presigner')
  ]);

  const s3Client = new s3Mod.S3Client({});
  const ddbClient = new ddbMod.DynamoDBClient({});
  const docClient = ddbDocMod.DynamoDBDocumentClient.from(ddbClient, {
    marshallOptions: { removeUndefinedValues: true }
  });

  cachedClients = {
    s3Client,
    docClient,
    getSignedUrl: presignerMod.getSignedUrl,
    PutObjectCommand: s3Mod.PutObjectCommand,
    GetObjectCommand: s3Mod.GetObjectCommand,
    DeleteObjectCommand: s3Mod.DeleteObjectCommand,
    PutCommand: ddbDocMod.PutCommand,
    QueryCommand: ddbDocMod.QueryCommand,
    GetCommand: ddbDocMod.GetCommand,
    DeleteCommand: ddbDocMod.DeleteCommand
  };

  return cachedClients;
}

export function resetCachedClients() {
  cachedClients = null;
}
