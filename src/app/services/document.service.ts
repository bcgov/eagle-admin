import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpEvent, HttpEventType } from '@angular/common/http';
import { Observable, firstValueFrom, of, throwError } from 'rxjs';
import { map, catchError, filter, switchMap } from 'rxjs/operators';

import { ApiService } from './api';
import { Document } from '../models/document';
import { DemiList } from '../models/demi/demi-list';
import {
  DemiDocument, DemiDocumentChanges, DemiDocumentDownload, DemiDocumentListParams, DemiPendingUpload, DemiUploadEvent,
  DemiUploadRequest, DemiUploadStatus, DemiUploadTicket, MAX_UPLOAD_BYTES
} from '../models/demi/document';
import { isEagleId } from '../models/demi/demi-ids';
import { ConfigService } from './config.service';
import { DemiApiService } from './demi-api.service';
import { LoadingStateService } from './loading-state.service';
import { LoggingService } from './logging.service';
import { ToastService } from './toast.service';
import { withLoading } from 'src/app/shared/utils/rxjs-operators';

export const UPLOAD_TOO_LARGE = 'Over 2 GB. The virus scan cannot check files this large.';

const PUBLISH_REASON = 'Published in eagle-admin';
const UNPUBLISH_REASON = 'Unpublished in eagle-admin';
const HTTPS_URL = /^https:\/\//i;

/** Edge URL that streams a document. It carries no bearer, so DEMI serves only public documents here. */
export function documentFetchUrl(document: { id?: string | null; _id?: string | null }): string {
  return `/demi-search/documents/${encodeURIComponent(document.id || document._id || '')}/download`;
}

@Injectable({ providedIn: 'root' })
export class DocumentService {
  private api = inject(ApiService);
  private http = inject(HttpClient);
  private config = inject(ConfigService);
  private demiApi = inject(DemiApiService);
  private loadingState = inject(LoadingStateService);
  private toast = inject(ToastService);
  private logger = inject(LoggingService);

  /** One page of DEMI documents. `filters.project` takes the DEMI project id. */
  listNative(params: DemiDocumentListParams = {}): Observable<DemiList<DemiDocument>> {
    return this.demiApi.list<DemiDocument>('documents', params).pipe(
      withLoading(this.loadingState, `demi-documents-${JSON.stringify(params)}`, 'Loading documents'),
      catchError(() => this.readFailed('Failed to load documents.', { rows: [] }))
    );
  }

  /** A DEMI document by DEMI id or Eagle id; null when it cannot be read. */
  getNative(id: string): Observable<DemiDocument | null> {
    return this.demiApi.get<DemiDocument>('documents', id).pipe(
      withLoading(this.loadingState, `demi-document-${id}`, 'Loading document'),
      catchError(() => this.readFailed('Failed to load document.', null))
    );
  }

  /** DEMI documents for the given ids, in chunks DEMI accepts. Ids DEMI does not return are left out. */
  byIdsNative(ids: string[]): Observable<DemiDocument[]> {
    return this.demiApi.byIds<DemiDocument>('documents', ids).pipe(
      withLoading(this.loadingState, `demi-documents-ids-${ids.join(',')}`, 'Loading documents'),
      catchError(() => this.readFailed('Failed to load documents.', [] as DemiDocument[]))
    );
  }

  /** Presigned https URL for the document's file; null when DEMI hides the document or answers no https URL. */
  downloadUrlNative(id: string): Observable<string | null> {
    // Asked with the bearer, so staff-only rows resolve. DemiApiService.get builds `<kind>/<id>`: this reads `documents/<id>/download`.
    return this.demiApi.get<DemiDocumentDownload>(`documents/${encodeURIComponent(id)}`, 'download').pipe(
      map(body => {
        const url: unknown = body?.url;
        if (typeof url === 'string' && HTTPS_URL.test(url)) {
          return url;
        }
        this.logger.error(`Download URL for document ${id} is missing or not https`, 'DocumentService');
        return null;
      }),
      catchError(() => of(null))
    );
  }

  /** Saves the document's file by navigating to its presigned URL; the bytes never pass through HttpClient. */
  async downloadNative(id: string): Promise<void> {
    const url = await firstValueFrom(this.downloadUrlNative(id).pipe(
      withLoading(this.loadingState, `demi-document-download-${id}`, 'Preparing download')
    ));
    if (!url) {
      this.toast.error('Failed to download document.');
      return;
    }
    // The presign says `attachment`, so the browser saves the file and this page stays put.
    window.open(url, '_self');
  }

  /**
   * Opens a DEMI intake upload readable by all staff, then PUTs the bytes straight to its SAS URL.
   * The row stays hidden until the virus scan clears it.
   */
  upload(file: File, request: DemiUploadRequest): Observable<DemiUploadEvent> {
    if (file.size > MAX_UPLOAD_BYTES) {
      return throwError(() => new Error(UPLOAD_TOO_LARGE));
    }
    const body = { ...request, fileName: file.name, fileSize: file.size, requestedRead: ['staff'] };
    return this.demiApi.create<DemiUploadTicket>('intake/uploads', body).pipe(
      switchMap(ticket => {
        if (!HTTPS_URL.test(ticket?.uploadUrl ?? '')) {
          return this.api.handleError(new Error(`Upload URL for ${file.name} is missing or not https`));
        }
        return this.putBlob(ticket.uploadUrl, file).pipe(
          map((event): DemiUploadEvent => event.type === HttpEventType.UploadProgress
            ? { kind: 'progress', percent: event.total ? Math.round(100 * event.loaded / event.total) : 0 }
            : { kind: 'done', document: { id: ticket.documentId, ...request.fields } })
        );
      })
    );
  }

  /** Scan state of one upload, read past the HTTP cache. */
  statusOf(id: string): Observable<DemiUploadStatus> {
    return this.demiApi.get<DemiUploadStatus>('intake/uploads', id, { fresh: true });
  }

  /** The project's uploads still scanning, and those the scan rejected in the last 30 days. `projectId` is the DEMI id. */
  pendingFor(projectId: string): Observable<DemiPendingUpload[]> {
    // DemiApiService.list has no cache bypass, and a cached answer would show cleared files as scanning.
    return this.http.get<DemiPendingUpload[]>(`${this.config.getDemiApiPath()}/intake/uploads`, {
      params: { projectId },
      headers: { 'cache-control': 'no-cache' }
    }).pipe(
      map(rows => rows ?? []),
      catchError(err => {
        this.logger.error(`Pending uploads for project ${projectId} failed to load`, 'DocumentService', err);
        return this.readFailed('Failed to load uploads waiting for the virus scan.', [] as DemiPendingUpload[]);
      })
    );
  }

  // DemiApiService errors are already logged by ApiService.handleError.
  private readFailed<T>(toastMessage: string, fallback: T): Observable<T> {
    this.toast.error(toastMessage);
    return of(fallback);
  }

  // No bearer: TokenInterceptor adds it only on our own API paths, and the SAS is the only credential.
  private putBlob(url: string, file: File): Observable<HttpEvent<unknown>> {
    return this.http.put(url, file, {
      headers: { 'x-ms-blob-type': 'BlockBlob' },
      reportProgress: true,
      observe: 'events'
    }).pipe(
      filter(event => event.type === HttpEventType.UploadProgress || event.type === HttpEventType.Response),
      catchError((err: unknown) => this.api.handleError(err instanceof HttpErrorResponse
        ? new Error(`Upload of ${file.name} failed: ${err.status || 'network error'}`)
        : err as Error))
    );
  }

  add(formData: FormData, publish = false): Observable<Document> {
    return this.api.post<Document>(this.addPath(publish), formData).pipe(
      catchError(error => this.api.handleError(error))
    );
  }

  /** Same as add(), but emits upload progress events before the saved document. */
  addWithProgress(formData: FormData): Observable<HttpEvent<Document>> {
    return this.api.post<HttpEvent<Document>>(this.addPath(false), formData, { reportProgress: true, observe: 'events' }).pipe(
      catchError(error => this.api.handleError(error))
    );
  }

  private addPath(publish: boolean): string {
    const fields = ['documentFileName', 'internalOriginalName', 'displayName', 'internalURL', 'internalMime', 'isFeatured'];
    const qs = `document?fields=${this.api.buildValues(fields)}`;
    return publish ? `${qs}&publish=${publish}` : qs;
  }

  // Eagle ids write through eagle-api, which pushes to DEMI: DEMI never sends a write on an Eagle-owned
  // row back to Eagle, so the next push would undo it. Other ids are DEMI-created rows.

  /** `PUT /documents/:id` on DEMI for a DEMI-created row. An Eagle id is refused before any request. */
  update(changes: DemiDocumentChanges, id: string): Observable<DemiDocument>;
  /** Eagle field names, which only eagle-api reads. */
  update(formData: FormData, id: string): Observable<Document>;
  update(changes: DemiDocumentChanges | FormData, id: string): Observable<DemiDocument | Document> {
    if (changes instanceof FormData) {
      return this.eagleWrite(this.api.put<Document>(`document/${id}`, changes));
    }
    if (isEagleId(id)) {
      return this.api.handleError(new Error(`Document ${id} is held in Eagle; send its changes to eagle-api`));
    }
    return this.demiApi.update<DemiDocument>('documents', id, changes);
  }

  /** A legacy row passes its `_id`. */
  delete(document: string | Pick<Document, '_id'>): Observable<DemiDocument | Document> {
    const id = typeof document === 'string' ? document : document._id;
    return isEagleId(id)
      ? this.eagleWrite(this.api.delete<Document>(`document/${id}`))
      : this.demiApi.remove<DemiDocument>('documents', id);
  }

  publish(id: string): Observable<DemiDocument | Document> {
    return isEagleId(id)
      ? this.eagleWrite(this.api.put<Document>(`document/${id}/publish`, {}))
      : this.demiApi.action<DemiDocument>('documents', id, 'level', { level: 4, confirm: true, reason: PUBLISH_REASON });
  }

  /** Back to level 2 (all staff), as an Eagle unpublish leaves it. DEMI audits `reason`; eagle-api takes none. */
  unPublish(id: string, reason = UNPUBLISH_REASON): Observable<DemiDocument | Document> {
    return isEagleId(id)
      ? this.eagleWrite(this.api.put<Document>(`document/${id}/unpublish`, {}))
      : this.demiApi.action<DemiDocument>('documents', id, 'level', { level: 2, reason });
  }

  feature(id: string): Observable<DemiDocument | Document> {
    return this.setFeatured(id, true);
  }

  unFeature(id: string): Observable<DemiDocument | Document> {
    return this.setFeatured(id, false);
  }

  private setFeatured(id: string, isFeatured: boolean): Observable<DemiDocument | Document> {
    return isEagleId(id)
      ? this.eagleWrite(this.api.put<Document>(`document/${id}/${isFeatured ? 'feature' : 'unfeature'}`, {}))
      : this.demiApi.update<DemiDocument>('documents', id, { isFeatured });
  }

  private eagleWrite(write: Observable<Document>): Observable<Document> {
    return write.pipe(catchError(error => this.api.handleError(error)));
  }
}
