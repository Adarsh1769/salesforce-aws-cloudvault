# CloudVault — Salesforce-to-AWS S3 Serverless Document Manager

![AWS SAM](https://img.shields.io/badge/AWS-SAM%20%7C%20Lambda%20%7C%20S3%20%7C%20DynamoDB-FF9900?style=flat-square&logo=amazonaws)
![Salesforce DX](https://img.shields.io/badge/Salesforce-LWC%20%7C%20Apex%20%7C%20Named%20Credentials-00A1E0?style=flat-square&logo=salesforce)
![Node.js](https://img.shields.io/badge/Node.js-20.x-339933?style=flat-square&logo=nodedotjs)
![License](https://img.shields.io/badge/License-MIT-blue?style=flat-square)

**CloudVault** is an enterprise-grade, serverless integration between **Salesforce Lightning Experience** and **Amazon Web Services (AWS)** that offloads large enterprise documents from expensive Salesforce File Storage into **Amazon S3**, while maintaining fast queryability in **Amazon DynamoDB** and lightweight audit tracking inside Salesforce (`Cloud_Document__c`).

> **Instant Local Preview:** Open [`demo-preview/index.html`](demo-preview/index.html) directly in any browser to test the interactive Lightning UI, drag-and-drop uploads, and simulated AWS telemetry without needing an active AWS account or Salesforce org.

---

## Preview

![CloudVault Dashboard Preview](docs/dashboard.png)

---

## Problem Statement

Salesforce enforces strict **File Storage limits** (typically 10 GB base + per-user allocations) and **Apex synchronous callout heap limits** (6 MB synchronous / 12 MB asynchronous). Storing high-volume PDFs, CAD drawings, diagnostic archives, or compliance recordings natively in Salesforce `ContentVersion` rapidly exhausts org storage and incurs high overage costs.

**CloudVault solves this by:**
1. **Decoupling control plane from data plane:** Apex only exchanges lightweight JSON metadata with AWS API Gateway to obtain time-limited **Amazon S3 Pre-Signed URLs**—binary file bytes never pass through Apex heap memory or Lambda payloads.
2. **Offloading storage at cloud scale:** Documents stream directly from the user's browser (Lightning Web Component) to a private, KMS/AES-256 encrypted **Amazon S3** bucket.
3. **Preserving CRM auditability:** Every upload records a lightweight `Cloud_Document__c` audit entry in Salesforce while indexing full searchable metadata (`fileId`, `recordId`, `fileName`, `contentType`, `size`, `uploadedBy`, `timestamp`) in **Amazon DynamoDB**.

---

## Architecture & Request Flow

```mermaid
flowchart LR
    User(["Salesforce User"]) -->|"1. Drag & Drop / View"| LWC["Lightning Web Component\n(cloudVaultManager)"]
    LWC -->|"2. @AuraEnabled Call"| Apex["Apex Controller\n(CloudVaultController)"]
    Apex -->|"3. Named Credential\n(callout:AWS_CloudVault_API + x-api-key)"| APIGW["AWS API Gateway\n(REST API + Usage Plan)"]
    APIGW -->|"POST /upload-url\nGET /files/{recordId}\nDELETE /files/{fileId}"| Lambda["AWS Lambda\n(Node.js 20 arm64)"]
    Lambda -->|"4. PutItem / Query GSI / DeleteItem"| DDB[("Amazon DynamoDB\ncloudvault-metadata")]
    Lambda -->|"5. Generate Pre-Signed\nPUT / GET URLs (300s)"| S3[("Amazon S3\nPrivate Encrypted Bucket")]
    LWC -.->|"6. Direct Browser Upload/Download\nvia Pre-Signed URL (Bypasses Apex Heap)"| S3
    LWC -->|"7. Log Audit Reference"| SFObj[("Salesforce Custom Object\nCloud_Document__c")]
```

### Security Design
- **Zero Public Bucket Access:** `CloudVaultBucket` enables `BlockPublicAcls`, `BlockPublicPolicy`, `IgnorePublicAcls`, `RestrictPublicBuckets`, AES-256 server-side encryption, and a bucket policy denying non-TLS (`aws:SecureTransport: false`) requests.
- **Short-Lived Pre-Signed URLs:** Upload (`PUT`) and view/download (`GET`) URLs expire in 300 seconds by default (`PresignedUrlExpirySeconds`).
- **Least-Privilege IAM Roles:** Each Lambda function receives only the exact S3 object action (`s3:PutObject`, `s3:GetObject`, or `s3:DeleteObject`) scoped to `records/*` and only the exact DynamoDB action (`PutItem`, `Query` on `RecordIdIndex`, or `GetItem` + `DeleteItem`).
- **Salesforce Named Credentials & CRUD/FLS:** Outbound callouts route through `callout:AWS_CloudVault_API` with API Gateway `x-api-key` authentication and throttling via Usage Plan. Apex enforces `with sharing` and `Security.stripInaccessible` before DML.

---

## Monorepo Structure

```text
salesforce-aws-cloudvault/
├── aws-backend/
│   ├── template.yaml                       # AWS SAM template (API Gateway, Lambda, S3, DynamoDB, IAM)
│   ├── samconfig.toml                      # Default SAM CLI deployment parameters
│   ├── package.json                        # Node.js 20 ESM dependencies & test scripts
│   ├── src/
│   │   ├── handlers/
│   │   │   ├── uploadUrl.js                # POST /upload-url -> S3 Pre-Signed PUT + DynamoDB PutItem
│   │   │   ├── getFiles.js                 # GET /files/{recordId} -> DynamoDB Query + Pre-Signed GET
│   │   │   └── deleteFile.js               # DELETE /files/{fileId} -> S3 DeleteObject + DynamoDB DeleteItem
│   │   └── lib/
│   │       ├── clients.js                  # Lazy-cached AWS SDK v3 clients
│   │       ├── response.js                 # CORS & security-hardened JSON response builders
│   │       └── validation.js               # Salesforce ID, UUID, filename sanitization & size guards
│   └── tests/                              # Zero-network unit tests via node:test
├── salesforce-app/
│   ├── sfdx-project.json                   # Salesforce DX project manifest (API v61.0)
│   └── force-app/main/default/
│       ├── objects/Cloud_Document__c/      # Custom Object & audit fields (File_Key__c, File_Name__c, etc.)
│       ├── namedCredentials/               # AWS_CloudVault_API Named Credential metadata
│       ├── classes/
│       │   ├── CloudVaultController.cls    # Apex callout & Cloud_Document__c audit controller
│       │   └── CloudVaultControllerTest.cls# HttpCalloutMock unit tests (90%+ target coverage)
│       └── lwc/cloudVaultManager/          # Drag-and-drop LWC for Record Pages
├── demo-preview/
│   ├── index.html                          # Zero-dependency interactive CloudVault preview dashboard
│   ├── styles.css
│   └── app.js
├── docs/
│   ├── dashboard.png                       # CloudVault interactive dashboard preview screenshot
│   └── README.md                           # Guide for documentation assets
└── README.md
```

---

## API Reference (`aws-backend/`)

| Method & Path | Lambda Handler | Description |
| :--- | :--- | :--- |
| `POST /upload-url` | `uploadUrl.handler` | Validates Salesforce `recordId`, filename, MIME type, and size; generates a 300s S3 Pre-Signed `PUT` URL and writes metadata to DynamoDB. |
| `GET /files/{recordId}` | `getFiles.handler` | Queries DynamoDB GSI `RecordIdIndex` for all files linked to `recordId` and returns fresh S3 Pre-Signed `GET` URLs (`?download=true` forces attachment download). |
| `DELETE /files/{fileId}` | `deleteFile.handler` | Looks up `s3Key` in DynamoDB by `fileId`, deletes the object from S3, and removes the DynamoDB metadata item. |

All endpoints require the `x-api-key` header and return standard CORS headers.

---

## Deployment Guide

### Prerequisites
- **AWS CLI** & **AWS SAM CLI** installed and configured (`aws configure`)
- **Node.js 20+**
- **Salesforce CLI (`sf`)** authorized to a Developer Edition, Sandbox, or Scratch Org (`sf org login web`)

---

### Part 1: Deploy the AWS Serverless Backend

1. **Install dependencies and run unit tests:**
   ```bash
   cd aws-backend
   npm install
   npm test
   ```

2. **Build and deploy with AWS SAM:**
   ```bash
   sam build
   sam deploy --guided
   ```
   During `--guided`, provide:
   - **Stack Name:** `cloudvault-backend-dev`
   - **AWS Region:** e.g. `us-east-1`
   - **Parameter `Environment`:** `dev` (or `staging` / `prod`)
   - **Parameter `AllowedOrigin`:** `*` for testing, or your Salesforce Lightning My Domain URL (e.g. `https://your-domain.lightning.force.com`) for production

3. **Retrieve the API Gateway URL and API Key value from stack outputs:**
   ```bash
   aws cloudformation describe-stacks \
     --stack-name cloudvault-backend-dev \
     --query "Stacks[0].Outputs"

   # Replace <ApiKeyId> with the ApiKeyId output from above
   aws apigateway get-api-key --api-key <ApiKeyId> --include-value --query "value" --output text
   ```

---

### Part 2: Deploy the Salesforce DX App

1. **Update the Named Credential endpoint:**
   Edit `salesforce-app/force-app/main/default/namedCredentials/AWS_CloudVault_API.namedCredential-meta.xml` and replace `https://REPLACE_WITH_API_GATEWAY_ID.execute-api.us-east-1.amazonaws.com/dev` with your `ApiEndpoint` output from AWS SAM.

2. **Deploy metadata to your Salesforce org:**
   ```bash
   cd salesforce-app
   sf project deploy start --source-dir force-app
   ```

3. **Run Apex unit tests (`HttpCalloutMock`):**
   ```bash
   sf apex run test --class-names CloudVaultControllerTest --code-coverage --result-format human --wait 10
   ```

4. **Configure Security in Salesforce Setup:**
   - **API Key Header:** In **Setup → Named Credentials**, attach your AWS API Gateway key as a custom `x-api-key` header (via an External Credential Custom Header or Named Credential configuration).
   - **CSP Trusted Sites:** In **Setup → CSP Trusted Sites**, add your S3 bucket origin (`https://<BucketName>.s3.<region>.amazonaws.com`) with `connect-src` enabled so the LWC can stream files directly to S3 via `XMLHttpRequest`.
   - **Lightning App Builder:** Open any **Account**, **Case**, or **Opportunity** Record Page → **Edit Page** → drag **CloudVault S3 Document Manager** (`cloudVaultManager`) onto the layout and **Save / Activate**.

---

## Local Interactive Preview (Zero Setup)

Want to explore the UI and flow before deploying to AWS or Salesforce?

1. Open `demo-preview/index.html` in your browser (or serve locally with `npx serve demo-preview` / `python -m http.server 8899 --bind 127.0.0.1 -d demo-preview`).
2. Switch between sample **Account**, **Case**, and **Opportunity** records.
3. Drag and drop local files onto the drop zone to watch the simulated 3-step pipeline (`Apex Named Credential` → `S3 Pre-Signed PUT` → `Cloud_Document__c` audit insert) and inspect live DynamoDB JSON & API telemetry on the right panel.

---

## Author

**Adarsh Patil**
- GitHub: [https://github.com/Adarsh1769](https://github.com/Adarsh1769)
- License: [MIT](LICENSE)
