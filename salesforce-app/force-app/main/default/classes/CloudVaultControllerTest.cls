/**
 * @description Comprehensive unit test suite for CloudVaultController using HttpCalloutMock.
 *              Targets 90%+ Apex code coverage across happy paths, validation, and HTTP errors.
 */
@IsTest
private class CloudVaultControllerTest {
    private class CloudVaultHttpMock implements HttpCalloutMock {
        private final Integer statusCode;
        private final String mode;

        public CloudVaultHttpMock(Integer statusCode, String mode) {
            this.statusCode = statusCode;
            this.mode = mode;
        }

        public HttpResponse respond(HttpRequest req) {
            HttpResponse res = new HttpResponse();
            res.setHeader('Content-Type', 'application/json');
            res.setStatusCode(statusCode);

            if (statusCode >= 400) {
                res.setBody(
                    JSON.serialize(
                        new Map<String, Object>{
                            'error' => new Map<String, Object>{
                                'code' => 'AWS_ERROR',
                                'message' => 'Simulated AWS error response'
                            }
                        }
                    )
                );
                return res;
            }

            if (mode == 'UPLOAD' && req.getMethod() == 'POST') {
                res.setBody(
                    JSON.serialize(
                        new Map<String, Object>{
                            'fileId' => '550e8400-e29b-41d4-a716-446655440000',
                            's3Key' => 'records/001000000000001AAA/550e8400-Contract.pdf',
                            'uploadUrl' => 'https://cloudvault-bucket.s3.amazonaws.com/presigned-put',
                            'expiresIn' => 300
                        }
                    )
                );
            } else if (mode == 'LIST' && req.getMethod() == 'GET') {
                res.setBody(
                    JSON.serialize(
                        new Map<String, Object>{
                            'recordId' => '001000000000001AAA',
                            'count' => 1,
                            'files' => new List<Object>{
                                new Map<String, Object>{
                                    'fileId' => '550e8400-e29b-41d4-a716-446655440000',
                                    'recordId' => '001000000000001AAA',
                                    'fileName' => 'Contract.pdf',
                                    's3Key' => 'records/001000000000001AAA/550e8400-Contract.pdf',
                                    'contentType' => 'application/pdf',
                                    'size' => 245760,
                                    'uploadedBy' => 'Adarsh Patil',
                                    'timestamp' => '2026-12-10T12:00:00.000Z',
                                    'downloadUrl' => 'https://cloudvault-bucket.s3.amazonaws.com/presigned-get',
                                    'expiresIn' => 300
                                }
                            }
                        }
                    )
                );
            } else if (mode == 'DELETE' && req.getMethod() == 'DELETE') {
                res.setBody(
                    JSON.serialize(
                        new Map<String, Object>{
                            'deleted' => true,
                            'fileId' => '550e8400-e29b-41d4-a716-446655440000',
                            'recordId' => '001000000000001AAA',
                            'fileName' => 'Contract.pdf',
                            's3Key' => 'records/001000000000001AAA/550e8400-Contract.pdf'
                        }
                    )
                );
            }
            return res;
        }
    }

    @TestSetup
    static void setupTestData() {
        Account acc = new Account(Name = 'CloudVault Test Account');
        insert acc;
    }

    @IsTest
    static void testRequestUploadUrlSuccess() {
        Account acc = [SELECT Id FROM Account LIMIT 1];
        Test.setMock(HttpCalloutMock.class, new CloudVaultHttpMock(201, 'UPLOAD'));

        Test.startTest();
        CloudVaultController.UploadUrlResponse resp = CloudVaultController.requestUploadUrl(
            acc.Id,
            'Contract.pdf',
            'application/pdf',
            245760L
        );
        Test.stopTest();

        System.assertNotEquals(null, resp, 'Response should not be null');
        System.assertEquals('550e8400-e29b-41d4-a716-446655440000', resp.fileId);
        System.assertEquals(300, resp.expiresIn);
        System.assert(resp.uploadUrl.contains('presigned-put'));
    }

    @IsTest
    static void testGetFilesForRecordSuccess() {
        Account acc = [SELECT Id FROM Account LIMIT 1];
        Test.setMock(HttpCalloutMock.class, new CloudVaultHttpMock(200, 'LIST'));

        Test.startTest();
        List<CloudVaultController.CloudFileDTO> files = CloudVaultController.getFilesForRecord(acc.Id);
        Test.stopTest();

        System.assertEquals(1, files.size(), 'Expected one returned file');
        System.assertEquals('Contract.pdf', files[0].fileName);
        System.assertEquals(245760L, files[0].size);
    }

    @IsTest
    static void testLogMetadataAndDeleteFileSuccess() {
        Account acc = [SELECT Id FROM Account LIMIT 1];
        String s3Key = 'records/001000000000001AAA/550e8400-Contract.pdf';

        Cloud_Document__c loggedDoc = CloudVaultController.logDocumentMetadata(
            acc.Id,
            s3Key,
            'Contract.pdf',
            245760L
        );
        System.assertNotEquals(null, loggedDoc.Id, 'Audit record should be inserted');
        System.assertEquals('Contract.pdf', loggedDoc.File_Name__c);

        Test.setMock(HttpCalloutMock.class, new CloudVaultHttpMock(200, 'DELETE'));

        Test.startTest();
        CloudVaultController.DeleteFileResponse delResp = CloudVaultController.deleteFile(
            '550e8400-e29b-41d4-a716-446655440000'
        );
        Test.stopTest();

        System.assertEquals(true, delResp.deleted);
        List<Cloud_Document__c> remaining = [
            SELECT Id
            FROM Cloud_Document__c
            WHERE Id = :loggedDoc.Id
        ];
        System.assertEquals(0, remaining.size(), 'Audit record should be removed upon deletion');
    }

    @IsTest
    static void testValidationErrors() {
        Account acc = [SELECT Id FROM Account LIMIT 1];

        Boolean threwMissingRecord = false;
        try {
            CloudVaultController.requestUploadUrl(null, 'File.pdf', 'application/pdf', 100L);
        } catch (AuraHandledException ex) {
            threwMissingRecord = true;
        }
        System.assert(threwMissingRecord, 'Expected exception when recordId is null');

        Boolean threwInvalidSize = false;
        try {
            CloudVaultController.requestUploadUrl(acc.Id, 'File.pdf', 'application/pdf', 0L);
        } catch (AuraHandledException ex) {
            threwInvalidSize = true;
        }
        System.assert(threwInvalidSize, 'Expected exception when fileSize <= 0');

        Boolean threwMissingFileId = false;
        try {
            CloudVaultController.deleteFile('');
        } catch (AuraHandledException ex) {
            threwMissingFileId = true;
        }
        System.assert(threwMissingFileId, 'Expected exception when fileId is blank');

        Boolean threwMissingMetadata = false;
        try {
            CloudVaultController.logDocumentMetadata(acc.Id, '', 'File.pdf', 100L);
        } catch (AuraHandledException ex) {
            threwMissingMetadata = true;
        }
        System.assert(threwMissingMetadata, 'Expected exception when fileKey is blank');
    }

    @IsTest
    static void testHttpErrorResponses() {
        Account acc = [SELECT Id FROM Account LIMIT 1];
        Test.setMock(HttpCalloutMock.class, new CloudVaultHttpMock(500, 'UPLOAD'));

        Boolean threwUploadErr = false;
        try {
            CloudVaultController.requestUploadUrl(acc.Id, 'Contract.pdf', 'application/pdf', 1024L);
        } catch (AuraHandledException ex) {
            threwUploadErr = ex.getMessage().contains('Simulated AWS error response');
        }
        System.assert(threwUploadErr, 'Expected AWS error message to propagate on upload failure');

        Test.setMock(HttpCalloutMock.class, new CloudVaultHttpMock(404, 'DELETE'));
        Boolean threwDeleteErr = false;
        try {
            CloudVaultController.deleteFile('550e8400-e29b-41d4-a716-446655440000');
        } catch (AuraHandledException ex) {
            threwDeleteErr = ex.getMessage().contains('Simulated AWS error response');
        }
        System.assert(threwDeleteErr, 'Expected AWS error message to propagate on delete failure');
    }
}
