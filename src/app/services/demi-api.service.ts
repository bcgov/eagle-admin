import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Observable, forkJoin, of } from 'rxjs';
import { catchError, map } from 'rxjs/operators';

import { ApiService } from './api';
import { ConfigService } from './config.service';
import { DemiList, DemiListParams } from '../models/demi/demi-list';

/** DEMI caps `ids=` at this many values per request. */
export const DEMI_MAX_IDS = 100;

/** Longest comma-joined `ids=` value per GET; the edge answers 404 for a query string over 2048 chars. */
export const DEMI_MAX_IDS_CHARS = 1800;

/**
 * Reads and writes DEMI's native routes (`<DEMI_API_PATH>/<kind>`). Bearer comes from TokenInterceptor.
 * Errors arrive already mapped by `ApiService.handleError`, so callers get the same `Error` as eagle-api reads.
 */
@Injectable({ providedIn: 'root' })
export class DemiApiService {
  private http = inject(HttpClient);
  private api = inject(ApiService);
  private configService = inject(ConfigService);

  /** `fresh` skips the 15-minute HTTP cache, as {@link get} does. */
  list<T>(kind: string, params: DemiListParams = {}, { fresh = false } = {}): Observable<DemiList<T>> {
    const headers = fresh ? { 'cache-control': 'no-cache' } : undefined;
    return this.http.get<T[]>(this.url(kind), { params: toHttpParams(params), headers, observe: 'response' }).pipe(
      map(res => ({ rows: res.body ?? [], total: totalFrom(res.headers.get('x-total-count')) })),
      catchError(err => this.fail(err))
    );
  }

  /** `fresh` skips the 15-minute HTTP cache, for a read that a write is built on, and replaces the cached entry under the DEMI path. */
  get<T>(kind: string, id: string, { fresh = false } = {}): Observable<T> {
    const headers = fresh ? { 'cache-control': 'no-cache' } : undefined;
    return this.http.get<T>(this.url(kind, id), { headers }).pipe(
      catchError(err => this.fail(err))
    );
  }

  /**
   * Rows for every id, fetched in chunks of at most {@link DEMI_MAX_IDS} ids and {@link DEMI_MAX_IDS_CHARS} chars of joined ids.
   * Ids DEMI does not return are left out.
   */
  byIds<T>(kind: string, ids: string[]): Observable<T[]> {
    const unique = [...new Set(ids.filter(Boolean))];
    if (!unique.length) {
      return of([]);
    }
    const chunks: string[][] = [];
    let chars = 0;
    for (const id of unique) {
      const last = chunks.at(-1);
      if (last && last.length < DEMI_MAX_IDS && chars + 1 + id.length <= DEMI_MAX_IDS_CHARS) {
        last.push(id);
        chars += 1 + id.length;
      } else {
        chunks.push([id]);
        chars = id.length;
      }
    }
    return forkJoin(chunks.map(chunk => this.list<T>(kind, { ids: chunk, pageSize: chunk.length }))).pipe(
      map(pages => pages.flatMap(page => page.rows))
    );
  }

  create<T>(kind: string, body: object): Observable<T> {
    return this.http.post<T>(this.url(kind), body).pipe(catchError(err => this.fail(err)));
  }

  update<T>(kind: string, id: string, body: object): Observable<T> {
    return this.http.put<T>(this.url(kind, id), body).pipe(catchError(err => this.fail(err)));
  }

  /** DEMI answers the removed or archived row. */
  remove<T>(kind: string, id: string): Observable<T> {
    return this.http.delete<T>(this.url(kind, id)).pipe(catchError(err => this.fail(err)));
  }

  /** `PUT <kind>/:id/<action>`, such as `publish`, `unpublish` or a comment's `status`. */
  action<T>(kind: string, id: string, action: string, body: object = {}): Observable<T> {
    return this.http.put<T>(this.url(kind, id, action), body).pipe(catchError(err => this.fail(err)));
  }

  addGroupMembers<T>(groupId: string, members: string[]): Observable<T> {
    return this.http.post<T>(this.url('groups', groupId, 'members'), { members }).pipe(catchError(err => this.fail(err)));
  }

  removeGroupMember<T>(groupId: string, userId: string): Observable<T> {
    return this.http.delete<T>(this.url('groups', groupId, 'members', userId)).pipe(catchError(err => this.fail(err)));
  }

  private url(kind: string, ...segments: string[]): string {
    return [`${this.configService.getDemiApiPath()}/${kind}`, ...segments.map(encodeURIComponent)].join('/');
  }

  // DEMI answers `{error, fields?}`; handleError reads `error.message`.
  private fail(err: unknown): Observable<never> {
    if (err instanceof HttpErrorResponse && typeof err.error?.error === 'string') {
      const fields = Object.entries(err.error.fields ?? {}).map(([key, why]) => `${key}: ${why}`);
      err = new HttpErrorResponse({
        error: { message: [err.error.error, fields.join('; ')].filter(Boolean).join(' ') },
        headers: err.headers,
        status: err.status,
        statusText: err.statusText,
        url: err.url ?? undefined
      });
    }
    return this.api.handleError(err as HttpErrorResponse | Error);
  }
}

function toHttpParams(params: DemiListParams): HttpParams {
  let p = new HttpParams();
  if (params.page != null) { p = p.set('page', params.page); }
  if (params.pageSize != null) { p = p.set('pageSize', params.pageSize); }
  if (params.count) { p = p.set('count', 'true'); }
  if (params.sort) { p = p.set('sort', params.sort); }
  if (params.q) { p = p.set('q', params.q); }
  if (params.ids?.length) { p = p.set('ids', params.ids.join(',')); }
  for (const [field, value] of Object.entries(params.filters ?? {})) {
    if (value == null) { continue; }
    p = Array.isArray(value)
      ? value.reduce((acc: HttpParams, v) => acc.append(field, v), p)
      : p.set(field, value);
  }
  return p;
}

function totalFrom(header: string | null): number | undefined {
  const n = header ? Number(header) : NaN;
  return Number.isFinite(n) ? n : undefined;
}
