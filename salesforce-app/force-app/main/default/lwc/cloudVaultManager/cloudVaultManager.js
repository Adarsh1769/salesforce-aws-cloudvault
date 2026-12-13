import { LightningElement, api, track } from 'lwc';
import { ShowToastEvent } from 'lightning/platformShowToastEvent';
import requestUploadUrl from '@salesforce/apex/CloudVaultController.requestUploadUrl';
import getFilesForRecord from '@salesforce/apex/CloudVaultController.getFilesForRecord';
import deleteFile from '@salesforce/apex/CloudVaultController.deleteFile';
import logDocumentMetadata from '@salesforce/apex/CloudVaultController.logDocumentMetadata';

const MAX_FILE_SIZE_BYTES = 52428800; // 50 MB

export default class CloudVaultManager extends LightningElement {
    @api recordId;

    @track files = [];
    isLoading = false;
    isUploading = false;
    isDeleting = false;
    isDragOver = false;
    uploadProgress = 0;
    uploadingFileName = '';
    searchQuery = '';
    pendingDeleteFile = null;

    connectedCallback() {
        if (this.recordId) {
            this.loadFiles();
        }
    }

    get maxFileSizeLabel() {
        return this.formatBytes(MAX_FILE_SIZE_BYTES);
    }

    get dropZoneClass() {
        return this.isDragOver ? 'drop-zone drop-zone_active' : 'drop-zone';
    }

    get hasFiles() {
        return this.files.length > 0;
    }

    get fileCountLabel() {
        const count = this.files.length;
        return `${count} ${count === 1 ? 'File' : 'Files'}`;
    }

    get filteredFiles() {
        const term = this.searchQuery.trim().toLowerCase();
        if (!term) {
            return this.files;
        }
        return this.files.filter(
            (file) =>
                file.fileName.toLowerCase().includes(term) ||
                (file.uploadedBy && file.uploadedBy.toLowerCase().includes(term))
        );
    }

    get hasFilteredFiles() {
        return this.filteredFiles.length > 0;
    }

    get emptyStateMessage() {
        if (this.searchQuery.trim()) {
            return 'No documents match your search filter.';
        }
        return 'No documents stored in Amazon S3 for this record yet.';
    }

    async loadFiles() {
        if (!this.recordId) {
            return;
        }
        this.isLoading = true;
        try {
            const result = await getFilesForRecord({ recordId: this.recordId });
            this.files = (result || []).map((item) => this.decorateFileRecord(item));
        } catch (error) {
            this.showToast('Error loading documents', this.reduceError(error), 'error');
        } finally {
            this.isLoading = false;
        }
    }

    handleRefresh() {
        this.loadFiles();
    }

    handleSearchChange(event) {
        this.searchQuery = event.target.value || '';
    }

    handleBrowseClick() {
        const input = this.template.querySelector('.hidden-file-input');
        if (input) {
            input.value = '';
            input.click();
        }
    }

    handleFileInputChange(event) {
        const selectedFiles = Array.from(event.target.files || []);
        if (selectedFiles.length > 0) {
            this.processUploadQueue(selectedFiles);
        }
    }

    handleDragOver(event) {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = true;
    }

    handleDragLeave(event) {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;
    }

    handleDrop(event) {
        event.preventDefault();
        event.stopPropagation();
        this.isDragOver = false;

        const droppedFiles = Array.from(event.dataTransfer?.files || []);
        if (droppedFiles.length > 0) {
            this.processUploadQueue(droppedFiles);
        }
    }

    async processUploadQueue(fileQueue) {
        for (const file of fileQueue) {
            // Sequential upload ensures predictable progress feedback and S3/Apex ordering.
            // eslint-disable-next-line no-await-in-loop
            await this.uploadSingleFile(file);
        }
        await this.loadFiles();
    }

    async uploadSingleFile(file) {
        if (file.size <= 0) {
            this.showToast('Upload skipped', `${file.name} is empty (0 bytes).`, 'warning');
            return;
        }
        if (file.size > MAX_FILE_SIZE_BYTES) {
            this.showToast(
                'File too large',
                `${file.name} exceeds the ${this.maxFileSizeLabel} limit.`,
                'error'
            );
            return;
        }

        this.isUploading = true;
        this.uploadingFileName = file.name;
        this.uploadProgress = 5;

        try {
            const contentType = file.type || 'application/octet-stream';
            const presigned = await requestUploadUrl({
                recordId: this.recordId,
                fileName: file.name,
                contentType,
                fileSize: file.size
            });

            await this.putFileToS3(presigned.uploadUrl, file, contentType);
            this.uploadProgress = 95;

            await logDocumentMetadata({
                recordId: this.recordId,
                fileKey: presigned.s3Key,
                fileName: file.name,
                fileSize: file.size
            });

            this.uploadProgress = 100;
            this.showToast('Upload complete', `${file.name} securely stored in Amazon S3.`, 'success');
        } catch (error) {
            this.showToast('Upload failed', this.reduceError(error), 'error');
        } finally {
            this.isUploading = false;
            this.uploadingFileName = '';
            this.uploadProgress = 0;
        }
    }

    putFileToS3(uploadUrl, file, contentType) {
        return new Promise((resolve, reject) => {
            const xhr = new XMLHttpRequest();
            xhr.open('PUT', uploadUrl, true);
            xhr.setRequestHeader('Content-Type', contentType);

            xhr.upload.onprogress = (event) => {
                if (event.lengthComputable) {
                    const percent = Math.round((event.loaded / event.total) * 85) + 10;
                    this.uploadProgress = Math.min(percent, 94);
                }
            };

            xhr.onload = () => {
                if (xhr.status >= 200 && xhr.status < 300) {
                    resolve();
                } else {
                    reject(new Error(`S3 upload rejected with HTTP ${xhr.status}`));
                }
            };

            xhr.onerror = () => {
                reject(new Error('Network error while uploading directly to Amazon S3.'));
            };

            xhr.send(file);
        });
    }

    handlePreview(event) {
        const url = event.currentTarget.dataset.url;
        if (url) {
            window.open(url, '_blank', 'noopener,noreferrer');
        }
    }

    handleDownload(event) {
        const url = event.currentTarget.dataset.url;
        const name = event.currentTarget.dataset.name || 'document';
        if (!url) {
            return;
        }
        const anchor = document.createElement('a');
        anchor.href = url;
        anchor.download = name;
        anchor.target = '_blank';
        anchor.rel = 'noopener noreferrer';
        document.body.appendChild(anchor);
        anchor.click();
        document.body.removeChild(anchor);
    }

    handlePromptDelete(event) {
        this.pendingDeleteFile = {
            fileId: event.currentTarget.dataset.id,
            fileName: event.currentTarget.dataset.name
        };
    }

    handleCancelDelete() {
        this.pendingDeleteFile = null;
    }

    async handleConfirmDelete() {
        if (!this.pendingDeleteFile) {
            return;
        }
        const { fileId, fileName } = this.pendingDeleteFile;
        this.isDeleting = true;
        try {
            await deleteFile({ fileId });
            this.showToast('File deleted', `${fileName} was removed from Amazon S3.`, 'success');
            this.pendingDeleteFile = null;
            await this.loadFiles();
        } catch (error) {
            this.showToast('Delete failed', this.reduceError(error), 'error');
        } finally {
            this.isDeleting = false;
        }
    }

    decorateFileRecord(file) {
        return {
            ...file,
            iconName: this.resolveDocTypeIcon(file.fileName, file.contentType),
            formattedSize: this.formatBytes(file.size || 0),
            formattedDate: this.formatDate(file.timestamp)
        };
    }

    resolveDocTypeIcon(fileName = '', contentType = '') {
        const ext = fileName.includes('.') ? fileName.split('.').pop().toLowerCase() : '';
        if (ext === 'pdf' || contentType.includes('pdf')) {
            return 'doctype:pdf';
        }
        if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'].includes(ext) || contentType.startsWith('image/')) {
            return 'doctype:image';
        }
        if (['xls', 'xlsx'].includes(ext) || contentType.includes('spreadsheet')) {
            return 'doctype:excel';
        }
        if (ext === 'csv' || contentType.includes('csv')) {
            return 'doctype:csv';
        }
        if (['doc', 'docx'].includes(ext) || contentType.includes('word')) {
            return 'doctype:word';
        }
        if (['ppt', 'pptx'].includes(ext) || contentType.includes('presentation')) {
            return 'doctype:ppt';
        }
        if (['zip', 'gz', 'tar', 'rar'].includes(ext) || contentType.includes('zip')) {
            return 'doctype:zip';
        }
        if (['txt', 'md', 'json', 'log'].includes(ext) || contentType.startsWith('text/')) {
            return 'doctype:txt';
        }
        return 'doctype:unknown';
    }

    formatBytes(bytes) {
        const numeric = Number(bytes);
        if (!Number.isFinite(numeric) || numeric <= 0) {
            return '0 B';
        }
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const index = Math.min(Math.floor(Math.log(numeric) / Math.log(1024)), units.length - 1);
        const value = numeric / 1024 ** index;
        return `${index === 0 ? value : value.toFixed(1)} ${units[index]}`;
    }

    formatDate(isoString) {
        if (!isoString) {
            return 'Just now';
        }
        const parsed = new Date(isoString);
        if (Number.isNaN(parsed.getTime())) {
            return isoString;
        }
        return parsed.toLocaleString(undefined, {
            year: 'numeric',
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }

    showToast(title, message, variant) {
        this.dispatchEvent(
            new ShowToastEvent({
                title,
                message,
                variant
            })
        );
    }

    reduceError(error) {
        if (!error) {
            return 'Unknown error occurred.';
        }
        if (typeof error === 'string') {
            return error;
        }
        if (error.body && typeof error.body.message === 'string') {
            return error.body.message;
        }
        if (Array.isArray(error.body) && error.body.length > 0) {
            return error.body.map((e) => e.message).join(', ');
        }
        return error.message || 'Unexpected error occurred.';
    }
}
