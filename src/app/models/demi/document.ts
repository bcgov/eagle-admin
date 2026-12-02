import { DemiListParams } from './demi-list';

/**
 * A native DEMI document row (`GET <DEMI_API_PATH>/documents`). Fields the caller may not see are left out.
 * `id` is the Eagle id for mirrored rows and a UUID for DEMI-created ones; `projectId` is the DEMI project id.
 */
export interface DemiDocument {
  id: string;
  projectId: string;
  eagleId?: string | null;
  /** Set when the caller may read the parent project. */
  projectEagleId?: string | null;
  projectName?: string;
  sourceSystem?: string;
  displayName: string;
  documentFileName?: string;
  description?: string;
  fileExt?: string;
  /** Bytes; a numeric string on many mirrored rows. */
  fileSize?: number | string | null;
  mimeType?: string;
  type?: string;
  typeId?: string;
  milestone?: string;
  milestoneId?: string;
  projectPhase?: string;
  projectPhaseId?: string;
  documentAuthor?: string;
  documentAuthorType?: string;
  documentAuthorTypeId?: string;
  documentSource?: string;
  datePosted?: string | null;
  dateUploaded?: string | null;
  isFeatured?: boolean;
  isPublished?: boolean;
  /** Staff-set order on the application sort screen. */
  sortOrder?: number | null;
  eaoStatus?: string;
  legislation?: number | null;
  region?: string;
  updatedAt?: string;
}

/** Filters `GET /documents` accepts. Id filters and `legislation` take an array, sent once per value (OR). */
export type DemiDocumentFilters = {
  /** DEMI project id. */
  project?: string;
  typeId?: string | string[];
  milestoneId?: string | string[];
  projectPhaseId?: string | string[];
  documentAuthorTypeId?: string | string[];
  /** `PROJECT` leaves comment attachments out. */
  documentSource?: string | string[];
  isFeatured?: boolean;
  legislation?: number | number[];
  /** ISO date, inclusive. */
  datePostedStart?: string;
  datePostedEnd?: string;
};

/** List query for documents. Sortable keys: `DOCUMENT_SORT_KEYS` in `legacy-document-row.ts`. */
export type DemiDocumentListParams = Omit<DemiListParams, 'filters' | 'ids'> & { filters?: DemiDocumentFilters };

/** `GET /documents/:id/download` answer. `url` is presigned and short-lived. */
export interface DemiDocumentDownload {
  url: string;
  expiresIn: number;
  fileName: string;
  displayName: string | null;
}

/** Largest file the virus scan checks; DEMI intake refuses anything bigger. */
export const MAX_UPLOAD_BYTES = 2 * 1024 ** 3;

export type DemiUploadSource = 'PROJECT' | 'PROJECT-NOTIFICATION' | 'COMMENT' | 'UPDATE';

/** Metadata an upload carries into intake. DEMI answers 400 for any other key. List ids are Eagle List ids. */
export type DemiIntakeFields = Partial<Pick<DemiDocument,
  'documentFileName' | 'displayName' | 'milestoneId' | 'typeId' | 'documentAuthorTypeId' | 'projectPhaseId' |
  'dateUploaded' | 'datePosted' | 'description' | 'legislation' | 'documentAuthor'>> & { documentSource: DemiUploadSource };

/** What a caller of `DocumentService.upload` gives besides the file. `projectId` is the DEMI project id. */
export interface DemiUploadRequest {
  projectId: string;
  /** Raise the row to public (level 4) once the scan clears it. */
  publishOnRelease?: boolean;
  fields: DemiIntakeFields;
}

/** `POST /intake/uploads` answer. `uploadUrl` is a write-only SAS for this one blob. */
export interface DemiUploadTicket {
  documentId: string;
  uploadUrl: string;
  expiresAt: string;
}

/** Upload progress in percent, then the pending row once the bytes are stored. */
export type DemiUploadEvent =
  | { kind: 'progress'; percent: number }
  | { kind: 'done'; document: { id: string } & DemiIntakeFields };

export type DemiScanStatus = 'pending' | 'clean' | 'rejected';

/** `GET /intake/uploads/:id` answer. */
export interface DemiUploadStatus {
  documentId: string;
  scanStatus: DemiScanStatus;
  scanRejectReason: string | null;
  scannedAt: string | null;
  createdAt: string;
}

/** One row of `GET /intake/uploads?projectId=`: the project's pending uploads and its recent rejections. */
export interface DemiPendingUpload {
  id: string;
  displayName: string;
  scanStatus: DemiScanStatus;
  scanRejectReason: string | null;
  publishOnRelease?: boolean;
  createdAt: string;
  scannedAt: string | null;
  documentSource?: string | null;
  datePosted?: string | null;
  type?: string | null;
  milestone?: string | null;
  legislation?: number | null;
  documentAuthor?: string | null;
}

/** DEMI's reject reason when no file reached the scan: the upload link was never used, or was abandoned. */
export const NO_UPLOAD_REASON = 'no-upload';

/** Fields staff may change through `PUT /documents/:id`, with the List labels DEMI stores beside the ids. */
export type DemiDocumentChanges = Partial<DemiIntakeFields> & Partial<Pick<DemiDocument,
  'sortOrder' | 'eaoStatus' | 'isFeatured' | 'type' | 'milestone' | 'documentAuthorType' | 'projectPhase'>>;
