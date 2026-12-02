import { signal } from '@angular/core';
import { EMPTY, Observable, concat, defer, merge, of, timer } from 'rxjs';
import { exhaustMap, filter, map, share, switchMap, take, takeWhile } from 'rxjs/operators';
import { DemiPendingUpload, NO_UPLOAD_REASON } from 'src/app/models/demi/document';
import { DemiList } from 'src/app/models/demi/demi-list';
import { UPLOAD_POLL_MS } from 'src/app/services/document.service';

/** Fresh list reads, one per {@link UPLOAD_POLL_MS}, before a cleared upload row is dropped. */
export const CLEARED_READS = 12;

/**
 * One list screen's intake uploads as table rows. A cleared row stays, as `clean`, until a fresh
 * list read holds its id: the sorted list comes from the search index, which lags the release.
 */
export class UploadRows {
  private latest: DemiPendingUpload[] = [];
  private cleared: DemiPendingUpload[] = [];
  /** Text for the screen's polite live region: the last change the watch saw. */
  readonly announcement = signal('');

  constructor(private readonly documentSource: string) { }

  /**
   * Feeds `answers` (from `DocumentService.watchUploads`) in. Emits `null` when the upload rows changed,
   * and each fresh list page `readList` gives after a file cleared.
   */
  watch<T extends { id: string }>(
    answers: Observable<DemiPendingUpload[]>,
    readList: () => Observable<DemiList<T>>
  ): Observable<DemiList<T> | null> {
    const changes = answers.pipe(map(answer => this.take(answer)), share());
    return merge(
      changes.pipe(filter(change => change !== 'none'), map(() => null)),
      changes.pipe(filter(change => change === 'cleared'), switchMap(() => this.readUntilListed(readList)))
    );
  }

  /** Rows to put before the server rows with these ids, newest first. */
  rowsBeside(serverIds: string[]): any[] {
    const listed = new Set(serverIds);
    return [...this.cleared, ...this.latest]
      .filter(upload => !listed.has(upload.id))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(upload => ({
        id: upload.id,
        selectable: false,
        checkbox: false,
        scanStatus: upload.scanStatus,
        scanRejectReason: upload.scanRejectReason,
        publishOnRelease: upload.publishOnRelease,
        displayName: upload.displayName,
        datePosted: upload.datePosted,
        type: upload.type,
        milestone: upload.milestone,
        legislation: upload.legislation,
        documentAuthor: upload.documentAuthor
      }));
  }

  /** Uploads on their way into the list: still scanning, or cleared and not listed yet. */
  arriving(): number {
    return this.cleared.length + this.latest.filter(upload => upload.scanStatus === 'pending').length;
  }

  private take(answer: DemiPendingUpload[]): 'none' | 'changed' | 'cleared' {
    const own = answer.filter(upload => upload.documentSource === this.documentSource);
    const before = new Map(this.latest.map(upload => [upload.id, upload]));
    const scanning = (id: string) => before.get(id)?.scanStatus === 'pending';
    const nowCleared = this.latest
      .filter(upload => upload.scanStatus === 'pending' && !own.some(row => row.id === upload.id))
      .map(upload => ({ ...upload, scanStatus: 'clean' as const }));
    const nowRejected = own.filter(upload => upload.scanStatus === 'rejected' && scanning(upload.id));
    const changed = own.length !== this.latest.length
      || own.some(upload => before.get(upload.id)?.scanStatus !== upload.scanStatus);

    this.latest = own;
    this.cleared.push(...nowCleared);
    const news = [
      ...nowCleared.map(upload => `${upload.displayName}: cleared by the virus scan.`),
      ...nowRejected.map(upload => upload.scanRejectReason === NO_UPLOAD_REASON
        ? `${upload.displayName}: upload did not finish.`
        : `${upload.displayName}: blocked by the virus scan.`)
    ];
    if (news.length) {
      this.announcement.set(news.join(' '));
    }
    return nowCleared.length ? 'cleared' : changed ? 'changed' : 'none';
  }

  // Ends once the list holds every cleared id; after the last read, drops the cleared rows still missing.
  private readUntilListed<T extends { id: string }>(readList: () => Observable<DemiList<T>>): Observable<DemiList<T> | null> {
    return concat(
      timer(0, UPLOAD_POLL_MS).pipe(
        exhaustMap(() => readList()),
        take(CLEARED_READS),
        takeWhile(list => {
          const listed = new Set(list.rows.map(row => row.id));
          this.cleared = this.cleared.filter(upload => !listed.has(upload.id));
          return this.cleared.length > 0;
        }, true)
      ),
      defer(() => {
        if (!this.cleared.length) {
          return EMPTY;
        }
        this.cleared = [];
        return of(null);
      })
    );
  }
}
