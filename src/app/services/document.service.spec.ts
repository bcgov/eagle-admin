import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import {
  HTTP_INTERCEPTORS, HttpEventType, HttpRequest, provideHttpClient, withInterceptors, withInterceptorsFromDi
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, lastValueFrom, toArray } from 'rxjs';

import { DocumentService, UPLOAD_POLL_MS, UPLOAD_TOO_LARGE } from './document.service';
import { ConfigService } from './config.service';
import { KeycloakService } from './keycloak.service';
import { LoggingService } from './logging.service';
import { ToastService } from './toast.service';
import { DemiDocument, DemiPendingUpload, DemiUploadEvent, DemiUploadRequest, MAX_UPLOAD_BYTES } from '../models/demi/document';
import { TokenInterceptor } from '../shared/utils/token-interceptor';
import { HttpCacheService, httpCacheInterceptor } from '../interceptors/http-cache.interceptor';

describe('DocumentService native reads', () => {
  let service: DocumentService;
  let http: HttpTestingController;
  let toast: jasmine.SpyObj<ToastService>;
  let logger: jasmine.SpyObj<LoggingService>;

  beforeEach(() => {
    toast = jasmine.createSpyObj('ToastService', ['error']);
    logger = jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { getApiPath: () => '/api', getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: LoggingService, useValue: logger },
        { provide: ToastService, useValue: toast }
      ]
    });
    service = TestBed.inject(DocumentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('lists one project by its DEMI id with a total count', async () => {
    const page = firstValueFrom(service.listNative({ count: true, filters: { project: '7' } }));

    const req = http.expectOne(r => r.url === '/demi/api/documents');
    expect(req.request.params.get('project')).toBe('7');
    expect(req.request.params.get('count')).toBe('true');
    req.flush([{ id: 'd1', projectId: '7', displayName: 'Report' }], { headers: { 'x-total-count': '871' } });

    const { rows, total } = await page;
    expect(rows.map(r => r.id)).toEqual(['d1']);
    expect(total).toBe(871);
  });

  it('passes sort and filters through under DEMI names', () => {
    service.listNative({ sort: '-datePosted', filters: { typeId: ['t1', 't2'], datePostedStart: '2020-01-01' } }).subscribe();

    const req = http.expectOne(r => r.url === '/demi/api/documents');
    expect(req.request.params.get('sort')).toBe('-datePosted');
    expect(req.request.params.getAll('typeId')).toEqual(['t1', 't2']);
    expect(req.request.params.get('datePostedStart')).toBe('2020-01-01');
    req.flush([]);
  });

  it('answers an empty page and a toast when the list fails', async () => {
    const page = firstValueFrom(service.listNative({ filters: { project: '7' } }));

    http.expectOne(r => r.url === '/demi/api/documents').flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect((await page).rows).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith('Failed to load documents.');
  });

  it('reads one document by id', async () => {
    const doc = firstValueFrom(service.getNative('5886936ba4acd4014b81ef3c'));

    http.expectOne('/demi/api/documents/5886936ba4acd4014b81ef3c')
      .flush({ id: '5886936ba4acd4014b81ef3c', projectId: '7', displayName: 'Appendix D' });

    expect((await doc)?.displayName).toBe('Appendix D');
  });

  it('answers null when one document cannot be read', async () => {
    const doc = firstValueFrom(service.getNative('missing'));

    http.expectOne('/demi/api/documents/missing').flush({ error: 'Not found' }, { status: 404, statusText: 'Not Found' });

    expect(await doc).toBeNull();
    expect(toast.error).toHaveBeenCalledWith('Failed to load document.');
  });

  it('reads documents by id with the ids filter', async () => {
    const docs = firstValueFrom(service.byIdsNative(['a', 'b']));

    const req = http.expectOne(r => r.url === '/demi/api/documents');
    expect(req.request.params.get('ids')).toBe('a,b');
    req.flush([{ id: 'a' }, { id: 'b' }] as DemiDocument[]);

    expect((await docs).map(d => d.id)).toEqual(['a', 'b']);
  });

  it('answers no rows and a toast when the ids read fails', async () => {
    const docs = firstValueFrom(service.byIdsNative(['a']));

    http.expectOne(r => r.url === '/demi/api/documents').flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect(await docs).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith('Failed to load documents.');
  });

  describe('downloadNative', () => {
    let open: jasmine.Spy;

    beforeEach(() => {
      open = spyOn(window, 'open');
    });

    it('navigates to the presigned URL instead of fetching the file', async () => {
      const done = service.downloadNative('d 1');

      http.expectOne('/demi/api/documents/d%201/download')
        .flush({ url: 'https://store.example/d1?sig=x', expiresIn: 300, fileName: 'd1.pdf', displayName: 'D1' });
      await done;

      expect(open).toHaveBeenCalledWith('https://store.example/d1?sig=x', '_self');
    });

    it('refuses and logs a URL that is not https', async () => {
      const done = service.downloadNative('d1');

      http.expectOne('/demi/api/documents/d1/download')
        .flush({ url: 'javascript:alert(1)', expiresIn: 300, fileName: 'd1.pdf', displayName: 'D1' });
      await done;

      expect(open).not.toHaveBeenCalled();
      expect(logger.error).toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith('Failed to download document.');
    });

    it('refuses a plain http URL', async () => {
      const done = service.downloadNative('d1');

      http.expectOne('/demi/api/documents/d1/download')
        .flush({ url: 'http://store.example/d1?sig=x', expiresIn: 300, fileName: 'd1.pdf', displayName: 'D1' });
      await done;

      expect(open).not.toHaveBeenCalled();
    });

    it('refuses an answer with no URL', async () => {
      const done = service.downloadNative('d1');

      http.expectOne('/demi/api/documents/d1/download').flush(null);
      await done;

      expect(open).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith('Failed to download document.');
    });

    it('shows a toast and does not navigate when DEMI hides the document', async () => {
      const done = service.downloadNative('d1');

      http.expectOne('/demi/api/documents/d1/download').flush({ error: 'Not found' }, { status: 404, statusText: 'Not Found' });
      await done;

      expect(open).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith('Failed to download document.');
    });
  });
});

describe('DocumentService uploads and writes on DEMI', () => {
  let service: DocumentService;
  let http: HttpTestingController;
  let toast: jasmine.SpyObj<ToastService>;

  const request: DemiUploadRequest = {
    projectId: '7',
    publishOnRelease: true,
    fields: { documentSource: 'PROJECT', documentFileName: 'plan.pdf', displayName: 'Plan', typeId: 't1' }
  };
  const file = new File(['%PDF-1.4'], 'plan.pdf', { type: 'application/pdf' });
  const sasUrl = 'https://intake.blob.example/incoming/u1?sig=x';
  const issued = { documentId: 'u1', uploadUrl: sasUrl, expiresAt: '2026-11-27T01:00:00Z' };

  beforeEach(() => {
    toast = jasmine.createSpyObj('ToastService', ['error']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi(), withInterceptors([httpCacheInterceptor])),
        provideHttpClientTesting(),
        { provide: HTTP_INTERCEPTORS, useClass: TokenInterceptor, multi: true },
        { provide: ConfigService, useValue: { getApiPath: () => '/api', getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true, getToken: () => 'staff-token' } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']) },
        { provide: ToastService, useValue: toast }
      ]
    });
    service = TestBed.inject(DocumentService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    HttpCacheService.clear();
  });

  const ticket = () => http.expectOne('/demi/api/intake/uploads');
  const abandoned = () => http.match(r => r.method === 'POST' && r.url === '/demi/api/intake/uploads/u1/abandon');

  it('opens the intake upload readable by all staff', () => {
    service.upload(file, request).subscribe();

    const req = ticket();
    expect(req.request.method).toBe('POST');
    expect(req.request.body.requestedRead).toEqual(['staff']);
    expect(req.request.body.fileName).toBe('plan.pdf');
    expect(req.request.body.fileSize).toBe(file.size);
    expect(req.request.body.publishOnRelease).toBeTrue();
    expect(req.request.body.fields).toEqual(request.fields);
  });

  it('PUTs the bytes to the SAS URL without the bearer', () => {
    service.upload(file, request).subscribe();
    ticket().flush(issued, { status: 201, statusText: 'Created' });

    const put = http.expectOne(sasUrl);
    expect(put.request.method).toBe('PUT');
    expect(put.request.headers.has('Authorization')).toBeFalse();
    expect(put.request.headers.get('x-ms-blob-type')).toBe('BlockBlob');
    expect(put.request.body).toBe(file);
    put.flush(null, { status: 201, statusText: 'Created' });
    expect(abandoned()).toEqual([]);
  });

  it('reports a failed PUT to DEMI as abandoned and still fails the upload', async () => {
    const result = firstValueFrom(service.upload(file, request));
    ticket().flush(issued);
    http.expectOne(sasUrl).error(new ProgressEvent('error'));

    await expectAsync(result).toBeRejectedWithError('Upload of plan.pdf failed: network error');
    const reports = abandoned();
    expect(reports.length).toBe(1);
    reports[0].flush({ error: 'Blob exists' }, { status: 409, statusText: 'Conflict' });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('reports an upload cancelled during the PUT to DEMI as abandoned', () => {
    const upload = service.upload(file, request).subscribe();
    ticket().flush(issued);
    const put = http.expectOne(sasUrl);

    upload.unsubscribe();

    expect(put.cancelled).toBeTrue();
    expect(abandoned().length).toBe(1);
  });

  it('emits progress, then the pending row with its fields', async () => {
    const events = lastValueFrom(service.upload(file, request).pipe(toArray()));
    ticket().flush(issued);

    const put = http.expectOne(sasUrl);
    put.event({ type: HttpEventType.UploadProgress, loaded: 50, total: 200 });
    put.flush(null, { status: 201, statusText: 'Created' });

    expect(await events).toEqual([
      { kind: 'progress', percent: 25 },
      { kind: 'done', document: { id: 'u1', ...request.fields } }
    ] as DemiUploadEvent[]);
  });

  it('refuses a SAS URL that is not https', async () => {
    const result = firstValueFrom(service.upload(file, request));
    ticket().flush({ documentId: 'u1', uploadUrl: 'http://intake.blob.example/incoming/u1', expiresAt: '2026-11-27T01:00:00Z' });

    await expectAsync(result).toBeRejectedWithError(/not https/);
    http.expectNone('http://intake.blob.example/incoming/u1');
    expect(abandoned().length).toBe(1);
  });

  it('refuses a file over 2 GiB before any request', async () => {
    const big = { name: 'huge.mp4', size: MAX_UPLOAD_BYTES + 1 } as File;

    await expectAsync(firstValueFrom(service.upload(big, request))).toBeRejectedWithError(UPLOAD_TOO_LARGE);
    http.expectNone(() => true);
  });

  it('reads the pending list past the HTTP cache', () => {
    service.pendingFor('7').subscribe();
    http.expectOne('/demi/api/intake/uploads?projectId=7').flush([{ id: 'u1', scanStatus: 'pending' }]);

    service.pendingFor('7').subscribe();
    http.expectOne('/demi/api/intake/uploads?projectId=7').flush([]);
  });

  it('reads a fresh documents list past the HTTP cache', () => {
    const documents = (r: HttpRequest<unknown>) => r.url === '/demi/api/documents';
    service.listNative({ filters: { project: '7' } }).subscribe();
    http.expectOne(documents).flush([]);

    service.listNative({ filters: { project: '7' } }, { fresh: true }).subscribe();
    http.expectOne(documents).flush([]);
  });

  describe('watchUploads', () => {
    const uploadsUrl = '/demi/api/intake/uploads?projectId=7';
    const pending = { id: 'u1', scanStatus: 'pending' };
    const rejected = { id: 'u2', scanStatus: 'rejected', scanRejectReason: 'no-upload' };

    it('reads the list again 30 seconds after an answer with a pending row', fakeAsync(() => {
      const answers: DemiPendingUpload[][] = [];
      service.watchUploads('7').subscribe(rows => answers.push(rows));
      http.expectOne(uploadsUrl).flush([pending]);

      tick(UPLOAD_POLL_MS - 1);
      http.expectNone(uploadsUrl);
      tick(1);
      http.expectOne(uploadsUrl).flush([rejected]);

      expect(answers.map(rows => rows.map(row => row.id))).toEqual([['u1'], ['u2']]);
    }));

    it('stops once no row is pending', fakeAsync(() => {
      let done = false;
      service.watchUploads('7').subscribe({ complete: () => done = true });
      http.expectOne(uploadsUrl).flush([rejected]);

      tick(3 * UPLOAD_POLL_MS);
      http.expectNone(uploadsUrl);
      expect(done).toBeTrue();
    }));

    it('stops after a failed read with one toast and no empty answer', fakeAsync(() => {
      const answers: DemiPendingUpload[][] = [];
      service.watchUploads('7').subscribe(rows => answers.push(rows));
      http.expectOne(uploadsUrl).flush([pending]);
      tick(UPLOAD_POLL_MS);
      http.expectOne(uploadsUrl).flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });

      tick(3 * UPLOAD_POLL_MS);
      http.expectNone(uploadsUrl);
      expect(toast.error).toHaveBeenCalledOnceWith('Failed to load uploads waiting for the virus scan.');
      expect(answers.length).toBe(1);
    }));
  });

  it('reads one upload status past the HTTP cache', () => {
    service.statusOf('u1').subscribe();
    http.expectOne('/demi/api/intake/uploads/u1').flush({ documentId: 'u1', scanStatus: 'pending' });

    service.statusOf('u1').subscribe();
    http.expectOne('/demi/api/intake/uploads/u1').flush({ documentId: 'u1', scanStatus: 'clean' });
  });

  it('answers no pending rows and a toast when the list fails', async () => {
    const rows = firstValueFrom(service.pendingFor('7'));
    http.expectOne('/demi/api/intake/uploads?projectId=7').flush({ error: 'boom' }, { status: 500, statusText: 'Server Error' });

    expect(await rows).toEqual([]);
    expect(toast.error).toHaveBeenCalledWith('Failed to load uploads waiting for the virus scan.');
  });

  describe('writes to a DEMI-created row', () => {
    const write = (method: string, url: string) => http.expectOne(r => r.method === method && r.url === url);
    const demiId = '3f2b9c4e-1a7d-4e8b-9c0d-2e5f6a7b8c9d';
    const demiUrl = `/demi/api/documents/${demiId}`;

    it('publishes to level 4 with a confirmed reason', () => {
      service.publish(demiId).subscribe();
      expect(write('PUT', `${demiUrl}/level`).request.body).toEqual({ level: 4, confirm: true, reason: 'Published in eagle-admin' });
    });

    it('unpublishes to level 2 with a reason', () => {
      service.unPublish(demiId).subscribe();
      expect(write('PUT', `${demiUrl}/level`).request.body).toEqual({ level: 2, reason: 'Unpublished in eagle-admin' });
    });

    it('features through the document PUT', () => {
      service.feature(demiId).subscribe();
      expect(write('PUT', demiUrl).request.body).toEqual({ isFeatured: true });
    });

    it('unfeatures through the document PUT', () => {
      service.unFeature(demiId).subscribe();
      expect(write('PUT', demiUrl).request.body).toEqual({ isFeatured: false });
    });

    it('updates DEMI fields through the document PUT', () => {
      service.update({ sortOrder: 3 }, demiId).subscribe();
      expect(write('PUT', demiUrl).request.body).toEqual({ sortOrder: 3 });
    });

    it('deletes on DEMI', () => {
      service.delete(demiId).subscribe();
      write('DELETE', demiUrl);
    });
  });

  // An Eagle-owned row written on DEMI is never sent to Eagle, and the next eagle-api push reverts it.
  describe('writes to an Eagle-owned row', () => {
    const write = (method: string, url: string) => http.expectOne(r => r.method === method && r.url === url);
    const eagleId = '5886936ba4acd4014b81ef3c';

    it('publishes and unpublishes through eagle-api', () => {
      service.publish(eagleId).subscribe();
      write('PUT', `/api/document/${eagleId}/publish`);
      service.unPublish(eagleId).subscribe();
      write('PUT', `/api/document/${eagleId}/unpublish`);
    });

    it('features and unfeatures through eagle-api', () => {
      service.feature(eagleId).subscribe();
      write('PUT', `/api/document/${eagleId}/feature`);
      service.unFeature(eagleId).subscribe();
      write('PUT', `/api/document/${eagleId}/unfeature`);
    });

    it('deletes a legacy row through eagle-api', () => {
      service.delete(eagleId).subscribe();
      write('DELETE', `/api/document/${eagleId}`);
    });

    it('sends an Eagle form to eagle-api', () => {
      const form = new FormData();
      form.set('sortOrder', '3');
      service.update(form, eagleId).subscribe();
      expect(write('PUT', `/api/document/${eagleId}`).request.body).toBe(form);
    });

    it('refuses DEMI fields before any request', async () => {
      await expectAsync(firstValueFrom(service.update({ sortOrder: 3 }, eagleId))).toBeRejectedWithError(/held in Eagle/);
      http.expectNone(() => true);
    });
  });
});
