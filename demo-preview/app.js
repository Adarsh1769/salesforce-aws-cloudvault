(() => {
    const MAX_FILE_SIZE_BYTES = 52428800;

    const RECORDS = {
        '0015g00000XYZ12ABC': {
            objectType: 'ACCOUNT RECORD PAGE',
            name: 'Acme Global Corp'
        },
        '5005g00000Case88AA': {
            objectType: 'CASE RECORD PAGE',
            name: '#00048219 • Storage Migration'
        },
        '0065g00000Opp9912B': {
            objectType: 'OPPORTUNITY RECORD PAGE',
            name: 'Enterprise Renewal FY27'
        }
    };

    const INITIAL_FILES = [
        {
            fileId: '550e8400-e29b-41d4-a716-446655440001',
            recordId: '0015g00000XYZ12ABC',
            fileName: 'Acme_Master_Services_Agreement_2026.pdf',
            s3Key: 'records/0015g00000XYZ12ABC/550e8400-Acme_Master_Services_Agreement_2026.pdf',
            contentType: 'application/pdf',
            size: 2485120,
            uploadedBy: 'Adarsh Patil',
            timestamp: '2026-12-08T09:42:00.000Z',
            sampleText: 'Signed Master Services Agreement between Acme Global Corp and CloudVault Enterprise.'
        },
        {
            fileId: '550e8400-e29b-41d4-a716-446655440002',
            recordId: '0015g00000XYZ12ABC',
            fileName: 'Q4_Billing_Reconciliation.xlsx',
            s3Key: 'records/0015g00000XYZ12ABC/550e8400-Q4_Billing_Reconciliation.xlsx',
            contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            size: 684200,
            uploadedBy: 'Sarah Jenkins',
            timestamp: '2026-12-10T14:15:00.000Z',
            sampleText: 'Quarterly invoice reconciliation sheet stored in S3 Standard-IA.'
        },
        {
            fileId: '550e8400-e29b-41d4-a716-446655440003',
            recordId: '5005g00000Case88AA',
            fileName: 'Heap_Dump_Diagnostic_Logs.zip',
            s3Key: 'records/5005g00000Case88AA/550e8400-Heap_Dump_Diagnostic_Logs.zip',
            contentType: 'application/zip',
            size: 18432000,
            uploadedBy: 'DevOps Escalation',
            timestamp: '2026-12-11T16:30:00.000Z',
            sampleText: 'Compressed runtime diagnostics bundle (exceeds Salesforce Apex heap limit; streamed via Pre-Signed URL).'
        },
        {
            fileId: '550e8400-e29b-41d4-a716-446655440004',
            recordId: '0065g00000Opp9912B',
            fileName: 'Enterprise_Solution_Architecture.png',
            s3Key: 'records/0065g00000Opp9912B/550e8400-Enterprise_Solution_Architecture.png',
            contentType: 'image/png',
            size: 1320400,
            uploadedBy: 'Adarsh Patil',
            timestamp: '2026-12-12T11:05:00.000Z',
            sampleText: 'High-resolution architecture diagram for Enterprise Renewal FY27.'
        }
    ];

    let activeRecordId = '0015g00000XYZ12ABC';
    let filesStore = [];
    let auditCounter = 100;
    let auditStore = [];
    let pendingDeleteId = null;
    let previewTarget = null;

    const el = {
        recordTabs: document.querySelectorAll('.record-tab'),
        recordObjectLabel: document.getElementById('recordObjectLabel'),
        recordTitle: document.getElementById('recordTitle'),
        recordIdDisplay: document.getElementById('recordIdDisplay'),
        offloadedSizeDisplay: document.getElementById('offloadedSizeDisplay'),
        fileCountBadge: document.getElementById('fileCountBadge'),
        dropZone: document.getElementById('dropZone'),
        fileInput: document.getElementById('fileInput'),
        browseBtn: document.getElementById('browseBtn'),
        refreshBtn: document.getElementById('refreshBtn'),
        resetDemoBtn: document.getElementById('resetDemoBtn'),
        searchInput: document.getElementById('searchInput'),
        fileList: document.getElementById('fileList'),
        emptyState: document.getElementById('emptyState'),
        uploadProgressBox: document.getElementById('uploadProgressBox'),
        uploadFileNameLabel: document.getElementById('uploadFileNameLabel'),
        uploadPercentLabel: document.getElementById('uploadPercentLabel'),
        uploadProgressBar: document.getElementById('uploadProgressBar'),
        uploadStageLabel: document.getElementById('uploadStageLabel'),
        inspectorTabs: document.querySelectorAll('.inspector-tab'),
        telemetryLog: document.getElementById('telemetryLog'),
        clearLogsBtn: document.getElementById('clearLogsBtn'),
        dynamodbView: document.getElementById('dynamodbView'),
        auditTableContainer: document.getElementById('auditTableContainer'),
        previewModal: document.getElementById('previewModal'),
        previewTitle: document.getElementById('previewTitle'),
        previewBody: document.getElementById('previewBody'),
        previewDownloadBtn: document.getElementById('previewDownloadBtn'),
        closePreviewBtn: document.getElementById('closePreviewBtn'),
        closePreviewFooterBtn: document.getElementById('closePreviewFooterBtn'),
        deleteModal: document.getElementById('deleteModal'),
        deleteTargetName: document.getElementById('deleteTargetName'),
        confirmDeleteBtn: document.getElementById('confirmDeleteBtn'),
        cancelDeleteBtn: document.getElementById('cancelDeleteBtn'),
        cancelDeleteXBtn: document.getElementById('cancelDeleteXBtn'),
        toastContainer: document.getElementById('toastContainer')
    };

    function seedInitialData() {
        filesStore = INITIAL_FILES.map((item) => ({
            ...item,
            downloadUrl: `https://cloudvault-documents-dev.s3.us-east-1.amazonaws.com/${encodeURIComponent(item.s3Key)}?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=300`
        }));
        auditCounter = 100;
        auditStore = filesStore.map((item) => ({
            Name: `CD-${String(++auditCounter).padStart(5, '0')}`,
            Record_Id__c: item.recordId,
            File_Key__c: item.s3Key,
            File_Name__c: item.fileName,
            File_Size__c: item.size,
            Uploaded_On__c: item.timestamp
        }));
        el.telemetryLog.innerHTML = '';
        logTelemetry(
            'GET /files/' + activeRecordId,
            '200 OK (Lambda -> DynamoDB RecordIdIndex -> S3 Pre-Signed GET)',
            'success'
        );
    }

    function formatBytes(bytes) {
        const num = Number(bytes);
        if (!Number.isFinite(num) || num <= 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB'];
        const i = Math.min(Math.floor(Math.log(num) / Math.log(1024)), units.length - 1);
        const val = num / 1024 ** i;
        return `${i === 0 ? val : val.toFixed(1)} ${units[i]}`;
    }

    function formatDate(iso) {
        const d = new Date(iso);
        return Number.isNaN(d.getTime())
            ? iso
            : d.toLocaleString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit'
              });
    }

    function getFileBadge(fileName = '', contentType = '') {
        const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
        if (ext === 'pdf' || contentType.includes('pdf')) return { label: 'PDF', cls: 'type-pdf' };
        if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext) || contentType.startsWith('image/')) {
            return { label: 'IMG', cls: 'type-img' };
        }
        if (['xls', 'xlsx', 'csv'].includes(ext)) return { label: ext.toUpperCase(), cls: 'type-sheet' };
        if (['doc', 'docx'].includes(ext)) return { label: 'DOC', cls: 'type-doc' };
        if (['zip', 'gz', 'tar'].includes(ext)) return { label: 'ZIP', cls: 'type-zip' };
        return { label: (ext || 'FILE').slice(0, 4).toUpperCase(), cls: 'type-other' };
    }

    function generateUuid() {
        if (crypto.randomUUID) return crypto.randomUUID();
        return '550e8400-e29b-41d4-a716-' + Math.random().toString(16).slice(2, 14).padEnd(12, '0');
    }

    function showToast(message, variant = 'info') {
        const toast = document.createElement('div');
        toast.className = `toast ${variant}`;
        toast.textContent = message;
        el.toastContainer.appendChild(toast);
        setTimeout(() => toast.remove(), 3500);
    }

    function logTelemetry(title, detail, level = 'info') {
        const entry = document.createElement('div');
        entry.className = `log-entry ${level}`;
        const time = new Date().toLocaleTimeString();
        entry.innerHTML = `
            <div class="log-top">
                <span>${escapeHtml(title)}</span>
                <span>${escapeHtml(time)}</span>
            </div>
            <div class="log-detail">${escapeHtml(detail)}</div>
        `;
        el.telemetryLog.prepend(entry);
    }

    function escapeHtml(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;');
    }

    function renderAll() {
        const rec = RECORDS[activeRecordId];
        el.recordObjectLabel.textContent = rec.objectType;
        el.recordTitle.textContent = rec.name;
        el.recordIdDisplay.textContent = activeRecordId;

        const recordFiles = filesStore.filter((f) => f.recordId === activeRecordId);
        const totalBytes = recordFiles.reduce((sum, f) => sum + Number(f.size || 0), 0);
        el.offloadedSizeDisplay.textContent = formatBytes(totalBytes);
        el.fileCountBadge.textContent = `${recordFiles.length} ${recordFiles.length === 1 ? 'File' : 'Files'}`;

        const query = el.searchInput.value.trim().toLowerCase();
        const filtered = query
            ? recordFiles.filter(
                  (f) =>
                      f.fileName.toLowerCase().includes(query) ||
                      f.uploadedBy.toLowerCase().includes(query)
              )
            : recordFiles;

        el.fileList.innerHTML = '';
        if (filtered.length === 0) {
            el.emptyState.classList.remove('hidden');
        } else {
            el.emptyState.classList.add('hidden');
            for (const file of filtered) {
                const badge = getFileBadge(file.fileName, file.contentType);
                const li = document.createElement('li');
                li.className = 'file-item';
                li.innerHTML = `
                    <div class="file-info">
                        <div class="file-type-badge ${badge.cls}">${escapeHtml(badge.label)}</div>
                        <div class="file-text">
                            <button type="button" class="file-name" data-action="preview" data-id="${file.fileId}">
                                ${escapeHtml(file.fileName)}
                            </button>
                            <div class="file-sub">
                                ${formatBytes(file.size)} &bull; Uploaded by ${escapeHtml(file.uploadedBy)} &bull; ${formatDate(file.timestamp)}
                            </div>
                        </div>
                    </div>
                    <div class="file-btns">
                        <button type="button" class="icon-btn" title="Preview" data-action="preview" data-id="${file.fileId}">&#128065;</button>
                        <button type="button" class="icon-btn" title="Download" data-action="download" data-id="${file.fileId}">&#11015;</button>
                        <button type="button" class="icon-btn danger" title="Delete" data-action="delete" data-id="${file.fileId}">&#128465;</button>
                    </div>
                `;
                el.fileList.appendChild(li);
            }
        }

        // Update DynamoDB JSON view
        const ddbItems = recordFiles.map(({ blobUrl, sampleText, ...rest }) => rest);
        el.dynamodbView.textContent = JSON.stringify(ddbItems, null, 2);

        // Update Salesforce Cloud_Document__c audit table
        const recordAudits = auditStore.filter((a) => a.Record_Id__c === activeRecordId);
        if (recordAudits.length === 0) {
            el.auditTableContainer.innerHTML = '<p class="panel-hint">No audit records for this record.</p>';
        } else {
            const rows = recordAudits
                .map(
                    (a) => `
                    <tr>
                        <td><code>${escapeHtml(a.Name)}</code></td>
                        <td>${escapeHtml(a.File_Name__c)}</td>
                        <td>${formatBytes(a.File_Size__c)}</td>
                    </tr>`
                )
                .join('');
            el.auditTableContainer.innerHTML = `
                <table class="audit-table">
                    <thead>
                        <tr><th>Audit #</th><th>File_Name__c</th><th>File_Size__c</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            `;
        }
    }

    async function simulateUpload(file) {
        if (file.size <= 0) {
            showToast(`${file.name} is empty (0 B).`, 'error');
            return;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
            showToast(`${file.name} exceeds 50 MB limit.`, 'error');
            return;
        }

        const fileId = generateUuid();
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const s3Key = `records/${activeRecordId}/${fileId}-${safeName}`;
        const timestamp = new Date().toISOString();

        el.uploadProgressBox.classList.remove('hidden');
        el.uploadFileNameLabel.textContent = file.name;

        const steps = [
            { pct: 20, stage: '1/3 Apex Named Credential -> POST /upload-url (AWS Lambda)' },
            { pct: 65, stage: '2/3 Direct browser PUT to Amazon S3 Pre-Signed URL' },
            { pct: 95, stage: '3/3 Apex DML -> Inserting Cloud_Document__c audit record' }
        ];

        for (const s of steps) {
            el.uploadProgressBar.style.width = `${s.pct}%`;
            el.uploadPercentLabel.textContent = `${s.pct}%`;
            el.uploadStageLabel.textContent = s.stage;
            // eslint-disable-next-line no-await-in-loop
            await new Promise((r) => setTimeout(r, 260));
        }

        const blobUrl = URL.createObjectURL(file);
        const newRecord = {
            fileId,
            recordId: activeRecordId,
            fileName: file.name,
            s3Key,
            contentType: file.type || 'application/octet-stream',
            size: file.size,
            uploadedBy: 'Adarsh Patil (Demo User)',
            timestamp,
            blobUrl,
            downloadUrl: `https://cloudvault-documents-dev.s3.us-east-1.amazonaws.com/${encodeURIComponent(s3Key)}?X-Amz-Expires=300`
        };

        filesStore.unshift(newRecord);
        auditStore.unshift({
            Name: `CD-${String(++auditCounter).padStart(5, '0')}`,
            Record_Id__c: activeRecordId,
            File_Key__c: s3Key,
            File_Name__c: file.name,
            File_Size__c: file.size,
            Uploaded_On__c: timestamp
        });

        el.uploadProgressBar.style.width = '100%';
        el.uploadPercentLabel.textContent = '100%';

        logTelemetry(
            'POST /upload-url -> PUT S3',
            `201 Created | fileId=${fileId} | key=${s3Key} (${formatBytes(file.size)})`,
            'success'
        );
        showToast(`${file.name} uploaded to Amazon S3!`, 'success');

        setTimeout(() => {
            el.uploadProgressBox.classList.add('hidden');
        }, 450);

        renderAll();
    }

    async function handleFileQueue(files) {
        for (const f of files) {
            // eslint-disable-next-line no-await-in-loop
            await simulateUpload(f);
        }
    }

    function openPreview(fileId) {
        const file = filesStore.find((f) => f.fileId === fileId);
        if (!file) return;
        previewTarget = file;
        el.previewTitle.textContent = file.fileName;

        if (file.blobUrl && file.contentType.startsWith('image/')) {
            el.previewBody.innerHTML = `<img src="${file.blobUrl}" alt="${escapeHtml(file.fileName)}" />`;
        } else if (file.blobUrl && file.contentType === 'application/pdf') {
            el.previewBody.innerHTML = `<iframe src="${file.blobUrl}" style="width:100%;height:420px;border:none;"></iframe>`;
        } else {
            el.previewBody.innerHTML = `
                <div class="preview-card">
                    <p><strong>S3 Object Key:</strong> <code>${escapeHtml(file.s3Key)}</code></p>
                    <p><strong>Content-Type:</strong> ${escapeHtml(file.contentType)}</p>
                    <p><strong>File Size:</strong> ${formatBytes(file.size)}</p>
                    <p><strong>Pre-Signed GET URL (300s TTL):</strong><br/><code>${escapeHtml(file.downloadUrl)}</code></p>
                    ${file.sampleText ? `<hr/><p>${escapeHtml(file.sampleText)}</p>` : ''}
                </div>
            `;
        }

        el.previewModal.classList.remove('hidden');
        logTelemetry(
            `GET /files/${activeRecordId}`,
            `Generated 300s Pre-Signed GET URL for ${file.fileName}`,
            'info'
        );
    }

    function downloadFile(fileId) {
        const file = filesStore.find((f) => f.fileId === fileId);
        if (!file) return;

        const a = document.createElement('a');
        if (file.blobUrl) {
            a.href = file.blobUrl;
        } else {
            const blob = new Blob(
                [
                    `CloudVault Simulated S3 Object\nFile: ${file.fileName}\nS3 Key: ${file.s3Key}\nRecord ID: ${file.recordId}\n`
                ],
                { type: 'text/plain' }
            );
            a.href = URL.createObjectURL(blob);
        }
        a.download = file.fileName;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);

        logTelemetry('S3 Pre-Signed GET Download', `Downloaded ${file.fileName}`, 'success');
        showToast(`Downloading ${file.fileName}...`, 'info');
    }

    function promptDelete(fileId) {
        const file = filesStore.find((f) => f.fileId === fileId);
        if (!file) return;
        pendingDeleteId = fileId;
        el.deleteTargetName.textContent = file.fileName;
        el.deleteModal.classList.remove('hidden');
    }

    function confirmDelete() {
        if (!pendingDeleteId) return;
        const target = filesStore.find((f) => f.fileId === pendingDeleteId);
        filesStore = filesStore.filter((f) => f.fileId !== pendingDeleteId);
        if (target) {
            auditStore = auditStore.filter((a) => a.File_Key__c !== target.s3Key);
            logTelemetry(
                `DELETE /files/${target.fileId}`,
                `200 OK | Deleted S3 object ${target.s3Key} & DynamoDB metadata`,
                'danger'
            );
            showToast(`${target.fileName} deleted from S3.`, 'success');
        }
        pendingDeleteId = null;
        el.deleteModal.classList.add('hidden');
        renderAll();
    }

    // Event bindings
    el.recordTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            el.recordTabs.forEach((t) => t.classList.remove('active'));
            tab.classList.add('active');
            activeRecordId = tab.dataset.recordId;
            logTelemetry('GET /files/' + activeRecordId, '200 OK | Switched Salesforce Record context', 'info');
            renderAll();
        });
    });

    el.inspectorTabs.forEach((tab) => {
        tab.addEventListener('click', () => {
            el.inspectorTabs.forEach((t) => t.classList.remove('active'));
            document.querySelectorAll('.inspector-panel').forEach((p) => p.classList.remove('active'));
            tab.classList.add('active');
            document.getElementById(`panel-${tab.dataset.panel}`).classList.add('active');
        });
    });

    el.browseBtn.addEventListener('click', () => {
        el.fileInput.value = '';
        el.fileInput.click();
    });

    el.fileInput.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        if (files.length) handleFileQueue(files);
    });

    el.dropZone.addEventListener('dragover', (e) => {
        e.preventDefault();
        el.dropZone.classList.add('drag-over');
    });

    el.dropZone.addEventListener('dragleave', () => {
        el.dropZone.classList.remove('drag-over');
    });

    el.dropZone.addEventListener('drop', (e) => {
        e.preventDefault();
        el.dropZone.classList.remove('drag-over');
        const files = Array.from(e.dataTransfer?.files || []);
        if (files.length) handleFileQueue(files);
    });

    el.fileList.addEventListener('click', (e) => {
        const target = e.target.closest('[data-action]');
        if (!target) return;
        const { action, id } = target.dataset;
        if (action === 'preview') openPreview(id);
        if (action === 'download') downloadFile(id);
        if (action === 'delete') promptDelete(id);
    });

    el.searchInput.addEventListener('input', renderAll);
    el.refreshBtn.addEventListener('click', () => {
        logTelemetry(`GET /files/${activeRecordId}`, '200 OK | Refreshed Pre-Signed GET URLs', 'info');
        renderAll();
        showToast('Refreshed CloudVault file list.', 'info');
    });

    el.resetDemoBtn.addEventListener('click', () => {
        seedInitialData();
        renderAll();
        showToast('Demo state reset to defaults.', 'info');
    });

    el.clearLogsBtn.addEventListener('click', () => {
        el.telemetryLog.innerHTML = '';
    });

    el.closePreviewBtn.addEventListener('click', () => el.previewModal.classList.add('hidden'));
    el.closePreviewFooterBtn.addEventListener('click', () => el.previewModal.classList.add('hidden'));
    el.previewDownloadBtn.addEventListener('click', () => {
        if (previewTarget) downloadFile(previewTarget.fileId);
    });

    el.cancelDeleteBtn.addEventListener('click', () => el.deleteModal.classList.add('hidden'));
    el.cancelDeleteXBtn.addEventListener('click', () => el.deleteModal.classList.add('hidden'));
    el.confirmDeleteBtn.addEventListener('click', confirmDelete);

    // Initialize
    seedInitialData();
    renderAll();
})();
