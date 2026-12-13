/**
 * @description Apex controller bridging Salesforce Lightning Web Components with the
 *              CloudVault AWS API Gateway backend via Named Credentials.
 * @author      Adarsh Patil
 */
public with sharing class CloudVaultController {
    private static final String NAMED_CREDENTIAL = 'callout:AWS_CloudVault_API';
    private static final Integer CALLOUT_TIMEOUT_MS = 20000;

    public class UploadUrlResponse {
        @AuraEnabled public String fileId;
        @AuraEnabled public String s3Key;
        @AuraEnabled public String uploadUrl;
        @AuraEnabled public Integer expiresIn;
    }

    public class CloudFileDTO {
        @AuraEnabled public String fileId;
        @AuraEnabled public String recordId;
        @AuraEnabled public String fileName;
        @AuraEnabled public String s3Key;
        @AuraEnabled public String contentType;
        @AuraEnabled public Long size;
        @AuraEnabled public String uploadedBy;
        @AuraEnabled public String timestamp;
        @AuraEnabled public String downloadUrl;
        @AuraEnabled public Integer expiresIn;
    }

    public class DeleteFileResponse {
        @AuraEnabled public Boolean deleted;
        @AuraEnabled public String fileId;
        @AuraEnabled public String recordId;
        @AuraEnabled public String fileName;
        @AuraEnabled public String s3Key;
    }

    private class GetFilesApiWrapper {
        public String recordId;
        public Integer count;
        public List<CloudFileDTO> files;
    }

    /**
     * @description Requests a time-limited Amazon S3 Pre-Signed PUT URL from AWS Lambda.
     */
    @AuraEnabled
    public static UploadUrlResponse requestUploadUrl(
        Id recordId,
        String fileName,
        String contentType,
        Long fileSize
    ) {
        if (recordId == null) {
            throw createAuraException('A valid Salesforce Record ID is required.');
        }
        if (String.isBlank(fileName)) {
            throw createAuraException('File name is required.');
        }
        if (fileSize == null || fileSize <= 0) {
            throw createAuraException('File size must be greater than zero bytes.');
        }

        Map<String, Object> payload = new Map<String, Object>{
            'recordId' => String.valueOf(recordId),
            'fileName' => fileName.trim(),
            'contentType' => String.isBlank(contentType) ? 'application/octet-stream' : contentType.trim(),
            'fileSize' => fileSize,
            'uploadedBy' => UserInfo.getName()
        };

        HttpResponse res = sendCallout('POST', '/upload-url', JSON.serialize(payload));
        if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            throw createAuraException(extractErrorMessage(res, 'Failed to obtain S3 upload URL.'));
        }

        return (UploadUrlResponse) JSON.deserialize(res.getBody(), UploadUrlResponse.class);
    }

    /**
     * @description Fetches all file metadata records linked to a Salesforce Record ID
     *              along with fresh S3 Pre-Signed GET URLs.
     */
    @AuraEnabled(cacheable=false)
    public static List<CloudFileDTO> getFilesForRecord(Id recordId) {
        if (recordId == null) {
            throw createAuraException('A valid Salesforce Record ID is required.');
        }

        String encodedRecordId = EncodingUtil.urlEncode(String.valueOf(recordId), 'UTF-8');
        HttpResponse res = sendCallout('GET', '/files/' + encodedRecordId, null);
        if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            throw createAuraException(extractErrorMessage(res, 'Failed to fetch CloudVault files.'));
        }

        GetFilesApiWrapper wrapper = (GetFilesApiWrapper) JSON.deserialize(
            res.getBody(),
            GetFilesApiWrapper.class
        );
        return wrapper != null && wrapper.files != null ? wrapper.files : new List<CloudFileDTO>();
    }

    /**
     * @description Deletes an object from S3 and DynamoDB, and removes any matching
     *              Cloud_Document__c audit record in Salesforce.
     */
    @AuraEnabled
    public static DeleteFileResponse deleteFile(String fileId) {
        if (String.isBlank(fileId)) {
            throw createAuraException('File ID is required for deletion.');
        }

        String trimmedId = fileId.trim();
        String encodedFileId = EncodingUtil.urlEncode(trimmedId, 'UTF-8');
        HttpResponse res = sendCallout('DELETE', '/files/' + encodedFileId, null);
        if (res.getStatusCode() < 200 || res.getStatusCode() >= 300) {
            throw createAuraException(extractErrorMessage(res, 'Failed to delete file from CloudVault.'));
        }

        DeleteFileResponse result = (DeleteFileResponse) JSON.deserialize(
            res.getBody(),
            DeleteFileResponse.class
        );

        cleanupAuditRecord(result != null ? result.s3Key : null);
        return result;
    }

    /**
     * @description Persists a lightweight audit reference in Salesforce (Cloud_Document__c)
     *              after the binary upload to Amazon S3 completes.
     */
    @AuraEnabled
    public static Cloud_Document__c logDocumentMetadata(
        Id recordId,
        String fileKey,
        String fileName,
        Long fileSize
    ) {
        if (recordId == null || String.isBlank(fileKey) || String.isBlank(fileName)) {
            throw createAuraException('Record ID, File Key, and File Name are required to log metadata.');
        }

        if (!Schema.sObjectType.Cloud_Document__c.isCreateable()) {
            throw createAuraException('Insufficient permissions to create Cloud Document audit records.');
        }

        Cloud_Document__c doc = new Cloud_Document__c(
            Record_Id__c = String.valueOf(recordId),
            File_Key__c = fileKey.trim().left(255),
            File_Name__c = fileName.trim().left(255),
            File_Size__c = fileSize != null ? Decimal.valueOf(fileSize) : 0,
            Uploaded_On__c = Datetime.now()
        );

        SObjectAccessDecision decision = Security.stripInaccessible(
            AccessType.CREATABLE,
            new List<Cloud_Document__c>{ doc }
        );
        List<SObject> sanitizedRecords = decision.getRecords();
        insert sanitizedRecords;

        return (Cloud_Document__c) sanitizedRecords[0];
    }

    private static HttpResponse sendCallout(String method, String path, String body) {
        HttpRequest req = new HttpRequest();
        req.setEndpoint(NAMED_CREDENTIAL + path);
        req.setMethod(method);
        req.setTimeout(CALLOUT_TIMEOUT_MS);
        req.setHeader('Accept', 'application/json');

        if (body != null) {
            req.setHeader('Content-Type', 'application/json');
            req.setBody(body);
        }

        try {
            return new Http().send(req);
        } catch (System.CalloutException ex) {
            throw createAuraException('AWS CloudVault callout failed: ' + ex.getMessage());
        }
    }

    private static void cleanupAuditRecord(String s3Key) {
        if (String.isBlank(s3Key) || !Schema.sObjectType.Cloud_Document__c.isDeletable()) {
            return;
        }
        List<Cloud_Document__c> matchingDocs = [
            SELECT Id
            FROM Cloud_Document__c
            WHERE File_Key__c = :s3Key
            LIMIT 10
        ];
        if (!matchingDocs.isEmpty()) {
            delete matchingDocs;
        }
    }

    private static String extractErrorMessage(HttpResponse res, String fallbackMessage) {
        if (res == null || String.isBlank(res.getBody())) {
            return fallbackMessage + (res != null ? ' (HTTP ' + res.getStatusCode() + ')' : '');
        }
        try {
            Map<String, Object> parsed = (Map<String, Object>) JSON.deserializeUntyped(res.getBody());
            if (parsed != null && parsed.containsKey('error')) {
                Object errObj = parsed.get('error');
                if (errObj instanceof Map<String, Object>) {
                    Object msg = ((Map<String, Object>) errObj).get('message');
                    if (msg != null) {
                        return String.valueOf(msg);
                    }
                }
            }
        } catch (Exception ignore) {
            // Fall through to status-based message when body is non-JSON.
        }
        return fallbackMessage + ' (HTTP ' + res.getStatusCode() + ')';
    }

    private static AuraHandledException createAuraException(String message) {
        AuraHandledException ex = new AuraHandledException(message);
        ex.setMessage(message);
        return ex;
    }
}
