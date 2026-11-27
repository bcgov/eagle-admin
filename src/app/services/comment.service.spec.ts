import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { firstValueFrom, of, throwError } from 'rxjs';

import { CommentAttachment, CommentService } from './comment.service';
import { ConfigService } from './config.service';
import { DocumentService } from './document.service';
import { KeycloakService } from './keycloak.service';
import { LoggingService } from './logging.service';
import { ToastService } from './toast.service';
import { DemiComment } from '../models/demi/comment';
import { DemiDocument, DemiUploadEvent, MAX_UPLOAD_BYTES } from '../models/demi/document';

const EAGLE_COMMENT = '5e0a6c1b2e3f4a5b6c7d8e01';
const EAGLE_PERIOD = '5d0a6c1b2e3f4a5b6c7d8e9f';

function attachment(name: string, size = 10): CommentAttachment {
  return {
    file: new File(['x'.repeat(size)], name),
    request: { projectId: 'demi-project', fields: { documentFileName: name, documentSource: 'COMMENT' } }
  };
}

function uploaded(id: string): DemiUploadEvent[] {
  return [{ kind: 'progress', percent: 50 }, { kind: 'done', document: { id, documentSource: 'COMMENT' } }];
}

function nativeComment(overrides: Partial<DemiComment> = {}): DemiComment {
  return {
    id: EAGLE_COMMENT, eagleId: EAGLE_COMMENT, periodId: EAGLE_PERIOD, projectId: '207',
    projectEagleId: '588511d0aaecd9001b826192', sourceSystem: 'eagle', author: null, comment: 'Too loud',
    commentId: 7, dateAdded: null, dateUpdated: null, location: null, isAnonymous: true, submittedCAC: false,
    documents: [], eaoStatus: 'Pending', isPublished: false,
    ...overrides
  };
}

describe('CommentService', () => {
  let service: CommentService;
  let http: HttpTestingController;
  let documents: jasmine.SpyObj<DocumentService>;
  let toast: jasmine.SpyObj<ToastService>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { getApiPath: () => '/api', getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']) },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error', 'success']) },
        { provide: DocumentService, useValue: jasmine.createSpyObj('DocumentService', ['upload', 'publish', 'unPublish']) }
      ]
    });
    service = TestBed.inject(CommentService);
    http = TestBed.inject(HttpTestingController);
    documents = TestBed.inject(DocumentService) as jasmine.SpyObj<DocumentService>;
    toast = TestBed.inject(ToastService) as jasmine.SpyObj<ToastService>;
  });

  afterEach(() => http.verify());

  describe('native reads', () => {
    it('lists a period\'s comments from /comments with every status as its own parameter', async () => {
      const result = firstValueFrom(service.listByPeriod(EAGLE_PERIOD, { eaoStatus: ['Pending', 'Deferred'], sort: '-dateAdded', page: 3 }));

      const req = http.expectOne(r => r.url === '/demi/api/comments');
      expect(req.request.params.get('period')).toBe(EAGLE_PERIOD);
      expect(req.request.params.getAll('eaoStatus')).toEqual(['Pending', 'Deferred']);
      expect(req.request.params.get('sort')).toBe('-dateAdded');
      expect(req.request.params.get('count')).toBe('true');
      req.flush([nativeComment()], { headers: { 'x-total-count': '41' } });

      expect((await result).total).toBe(41);
    });

    it('answers an empty page when the comment list fails', async () => {
      const result = firstValueFrom(service.listByPeriod(EAGLE_PERIOD));

      http.expectOne(r => r.url === '/demi/api/comments').flush({ error: 'boom' }, { status: 500, statusText: 'Error' });

      expect(await result).toEqual({ rows: [], total: 0 });
    });

    it('answers null when a comment cannot be read', async () => {
      const result = firstValueFrom(service.getNative(EAGLE_COMMENT));

      http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`).flush({ error: 'boom' }, { status: 500, statusText: 'Error' });

      expect(await result).toBeNull();
    });

    it('answers no next comment when the pending read fails', async () => {
      const result = firstValueFrom(service.getNextPending(EAGLE_PERIOD, { id: EAGLE_COMMENT, eaoStatus: 'Pending' }));

      http.expectOne(r => r.url === '/demi/api/comments').flush({ error: 'boom' }, { status: 500, statusText: 'Error' });

      expect(await result).toEqual({ nextId: null, pendingCount: 0 });
    });

    it('reads one comment from /comments/:id', async () => {
      const result = firstValueFrom(service.getNative(EAGLE_COMMENT));

      http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`).flush(nativeComment());

      expect((await result).comment).toBe('Too loud');
    });

    it('finds the next pending comment and counts the others from one count=true page', async () => {
      const result = firstValueFrom(service.getNextPending(EAGLE_PERIOD, { id: EAGLE_COMMENT, eaoStatus: 'Pending' }));

      const req = http.expectOne(r => r.url === '/demi/api/comments');
      expect(req.request.params.get('period')).toBe(EAGLE_PERIOD);
      expect(req.request.params.getAll('eaoStatus')).toEqual(['Pending']);
      expect(req.request.params.get('count')).toBe('true');
      expect(req.request.params.has('sort')).toBeFalse();
      req.flush([nativeComment(), nativeComment({ id: 'next' })], { headers: { 'x-total-count': '4' } });

      expect(await result).toEqual({ nextId: 'next', pendingCount: 3 });
    });

    it('counts every pending comment when the one on screen is not pending', async () => {
      const result = firstValueFrom(service.getNextPending(EAGLE_PERIOD, { id: EAGLE_COMMENT, eaoStatus: 'Published' }));

      http.expectOne(r => r.url === '/demi/api/comments')
        .flush([nativeComment({ id: 'first' })], { headers: { 'x-total-count': '1' } });

      expect(await result).toEqual({ nextId: 'first', pendingCount: 1 });
    });

    it('leaves the pending comment on screen out of the count when it is not in the page', async () => {
      const result = firstValueFrom(service.getNextPending(EAGLE_PERIOD, { id: EAGLE_COMMENT, eaoStatus: 'Pending' }));

      http.expectOne(r => r.url === '/demi/api/comments')
        .flush([nativeComment({ id: 'a' }), nativeComment({ id: 'b' })], { headers: { 'x-total-count': '5' } });

      expect(await result).toEqual({ nextId: 'a', pendingCount: 4 });
    });

    it('answers no next comment when the one on screen is the only pending one', async () => {
      const result = firstValueFrom(service.getNextPending(EAGLE_PERIOD, { id: EAGLE_COMMENT, eaoStatus: 'Pending' }));

      http.expectOne(r => r.url === '/demi/api/comments').flush([nativeComment()], { headers: { 'x-total-count': '1' } });

      expect(await result).toEqual({ nextId: null, pendingCount: 0 });
    });
  });

  describe('writes', () => {
    it('add uploads the attachments to intake, then POSTs the comment with their intake ids in documents', () => {
      const files = [attachment('a.pdf'), attachment('b.pdf')];
      documents.upload.and.returnValues(of(...uploaded('intake-a')), of(...uploaded('intake-b')));

      service.add({ periodId: 'demi-period', comment: 'Too loud', eaoStatus: 'Pending' }, files).subscribe();

      expect(documents.upload).toHaveBeenCalledWith(files[0].file, files[0].request);
      const req = http.expectOne('/demi/api/comments');
      expect(req.request.method).toBe('POST');
      expect(req.request.body).toEqual({ periodId: 'demi-period', comment: 'Too loud', eaoStatus: 'Pending', documents: ['intake-a', 'intake-b'] });
      req.flush(nativeComment());
    });

    it('a failed attachment upload adds no comment', () => {
      documents.upload.and.returnValue(throwError(() => new Error('Upload of a.pdf failed: 403')));

      service.add({ periodId: 'demi-period' }, [attachment('a.pdf')]).subscribe();

      http.expectNone('/demi/api/comments');
      expect(toast.error).toHaveBeenCalledWith('Failed to add comment. Upload of a.pdf failed: 403');
    });

    it('a file the virus scan cannot check is refused before any upload', () => {
      const big = { ...attachment('big.mp4'), file: { name: 'big.mp4', size: MAX_UPLOAD_BYTES + 1 } as File };

      service.add({ periodId: 'demi-period' }, [attachment('a.pdf'), big]).subscribe();

      expect(documents.upload).not.toHaveBeenCalled();
      expect(toast.error).toHaveBeenCalledWith('Failed to add comment. big.mp4: Over 2 GB. The virus scan cannot check files this large.');
    });

    it('a refused add toasts DEMI\'s field message and emits nothing', async () => {
      const result = firstValueFrom(service.add({ periodId: 'gone' }), { defaultValue: 'none' });

      http.expectOne('/demi/api/comments').flush(
        { error: 'Invalid request body.', fields: { periodId: 'must name a comment period' } },
        { status: 400, statusText: 'Bad Request' }
      );

      expect(await result).toBe('none');
      expect(toast.error).toHaveBeenCalledWith('Failed to add comment. Invalid request body. periodId: must name a comment period');
    });

    it('save PUTs comments/<id> without documents', () => {
      service.save(nativeComment({ documents: ['doc1'], eaoNotes: 'checked' })).subscribe();

      const req = http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`);
      expect(req.request.method).toBe('PUT');
      expect(req.request.body.eaoNotes).toBe('checked');
      expect(Object.keys(req.request.body)).not.toContain('documents');
      expect(Object.keys(req.request.body)).not.toContain('id');
      req.flush(nativeComment());
    });

    it('publishes and rejects the reviewed attachments by DEMI id, then emits the saved comment', async () => {
      documents.publish.and.returnValue(of({} as DemiDocument));
      documents.unPublish.and.returnValue(of({} as DemiDocument));

      const result = firstValueFrom(service.save(nativeComment(), [
        { id: 'shown', eaoStatus: 'Published' }, { id: 'hidden', eaoStatus: 'Rejected' }
      ]));

      http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`).flush(nativeComment({ comment: 'saved' }));
      expect(documents.publish).toHaveBeenCalledWith('shown');
      expect(documents.unPublish).toHaveBeenCalledWith('hidden', 'Comment attachment rejected');
      expect((await result).comment).toBe('saved');
    });

    it('an over-limit comment is refused before any upload', () => {
      service.add({ periodId: 'demi-period', comment: 'x'.repeat(50001) }, [attachment('a.pdf')]).subscribe();

      expect(documents.upload).not.toHaveBeenCalled();
      http.expectNone(() => true);
      expect(toast.error).toHaveBeenCalledWith('Failed to add comment. comment: must be at most 50000 characters');
    });

    it('more than 100 attachments are refused before any upload', () => {
      service.add({ periodId: 'demi-period' }, Array.from({ length: 101 }, (_, i) => attachment(`${i}.pdf`))).subscribe();

      expect(documents.upload).not.toHaveBeenCalled();
      http.expectNone(() => true);
      expect(toast.error).toHaveBeenCalledWith('Failed to add comment. documents: at most 100 attachments');
    });

    it('a saved comment whose attachment publish fails says the comment saved', () => {
      documents.publish.and.returnValue(throwError(() => new Error('eagle-api down')));

      service.save(nativeComment(), [{ id: 'shown', eaoStatus: 'Published' }]).subscribe();
      http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`).flush(nativeComment());

      expect(toast.error).toHaveBeenCalledOnceWith('Comment saved, but its attachments were not updated. eagle-api down');
    });

    it('a refused save publishes no attachments', () => {
      service.save(nativeComment(), [{ id: 'shown', eaoStatus: 'Published' }]).subscribe();

      http.expectOne(`/demi/api/comments/${EAGLE_COMMENT}`).flush(
        { error: 'Invalid request body.', fields: { body: 'must name at least one field' } },
        { status: 400, statusText: 'Bad Request' }
      );

      expect(documents.publish).not.toHaveBeenCalled();
    });
  });
});
