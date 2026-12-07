import { TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { ProjectNotificationDocumentsComponent } from './project-notification-documents.component';
import { ConfigService } from 'src/app/services/config.service';
import { KeycloakService } from 'src/app/services/keycloak.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { UPLOAD_POLL_MS } from 'src/app/services/document.service';

describe('ProjectNotificationDocumentsComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ProjectNotificationDocumentsComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: ActivatedRoute, useValue: { parent: { snapshot: { paramMap: convertToParamMap({ notificationProjectId: 'notification-9' }) } } } },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error', 'success', 'info']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['debug', 'error', 'warn', 'info']) }
      ]
    }).compileComponents();

    http = TestBed.inject(HttpTestingController);
    TestBed.inject(StorageService).state = {
      type: 'currentProject',
      data: { type: 'currentProjectNotification', data: { _id: '6a7b8c9d0e1f2a3b4c5d6e7f', demiId: 'notification-1', name: 'Notice' } }
    };
  });

  // The upload watch asks for the notification's uploads on every load; most specs here answer none.
  const INTAKE = '/demi/api/intake/uploads';

  afterEach(() => {
    http.match(r => r.url === INTAKE).forEach(r => r.flush([]));
    http.verify();
  });

  // A DEMI-created notification keeps its DEMI id after sync-out mints an Eagle `_id`.
  it('lists the notification documents from DEMI by the notification DEMI id, newest first', () => {
    const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
    fixture.detectChanges();

    const req = http.expectOne(r => r.url === '/demi/api/documents');
    expect(req.request.params.get('project')).toBe('notification-1');
    expect(req.request.params.get('sort')).toBe('-datePosted');
    expect(req.request.params.get('count')).toBe('true');
    expect(req.request.params.getAll('documentSource')).toEqual(['PROJECT-NOTIFICATION']);
    req.flush([
      { id: 'uuid-1', eagleId: 'eagle-doc-1', projectId: 'notification-1', documentSource: 'PROJECT-NOTIFICATION', displayName: 'Notice letter', isPublished: true }
    ], { headers: { 'x-total-count': '1' } });

    const rows = fixture.componentInstance.documentTableData().data;
    expect(rows.map(d => d._id)).toEqual(['eagle-doc-1']);
    expect(rows[0].isPublished).toBeTrue();
  });

  for (const [column, field] of [['documentAuthor', 'documentAuthor'], ['status', 'isPublished']]) {
    it(`sorts the ${column} column on DEMI by ${field}, ascending then descending`, () => {
      const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
      fixture.detectChanges();
      http.expectOne(r => r.url === '/demi/api/documents').flush([]);

      fixture.componentInstance.setColumnSort(column);
      const asc = http.expectOne(r => r.url === '/demi/api/documents');
      expect(asc.request.params.get('sort')).toBe(field);
      asc.flush([]);

      fixture.componentInstance.setColumnSort(column);
      const desc = http.expectOne(r => r.url === '/demi/api/documents');
      expect(desc.request.params.get('sort')).toBe(`-${field}`);
      desc.flush([]);
    });
  }

  it('lets every column but the select box sort', () => {
    const columns = TestBed.createComponent(ProjectNotificationDocumentsComponent).componentInstance.documentTableColumns;

    expect(columns.filter(c => !c.nosort).map(c => c.value)).toEqual(['displayName', 'datePosted', 'documentAuthor', 'status']);
  });

  it('lets select-all pick only notification documents, so comment attachments cannot be published', () => {
    const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/demi/api/documents').flush([
      { id: 'n1', eagleId: 'n1', projectId: 'notification-1', documentSource: 'PROJECT-NOTIFICATION', displayName: 'Notice letter' },
      { id: 'c1', eagleId: 'c1', projectId: 'notification-1', documentSource: 'COMMENT', displayName: 'Attachment' }
    ]);

    fixture.componentInstance.selectAction('selectAll');

    const rows = fixture.componentInstance.documentTableData().data;
    expect(rows.filter(d => d.checkbox).map(d => d._id)).toEqual(['n1']);
    expect(fixture.componentInstance.selectedCount().total).toBe(1);
  });

  it('downloads a picked document from DEMI by its DEMI id', async () => {
    const open = spyOn(window, 'open');
    const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/demi/api/documents').flush([
      { id: 'uuid-1', eagleId: 'eagle-doc-1', projectId: 'notification-1', documentSource: 'PROJECT-NOTIFICATION', displayName: 'Notice letter' }
    ]);
    fixture.componentInstance.selectAction('selectAll');

    const done = fixture.componentInstance.selectAction('download');
    http.expectOne('/demi/api/documents/uuid-1/download').flush({ url: 'https://files.example/notice.pdf' });
    await done;

    expect(open).toHaveBeenCalledWith('https://files.example/notice.pdf', '_self');
  });

  it('loads the notification from DEMI by route id when none is stored, then lists its documents', () => {
    const storage = TestBed.inject(StorageService);
    storage.state = { type: 'currentProject', data: null };
    const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
    fixture.detectChanges();

    http.expectOne('/demi/api/notifications/notification-9').flush({ id: 'notification-9', eagleId: 'notification-9', name: 'Notice', isPublished: false });

    expect(storage.currentProjectData._id).toBe('notification-9');
    const req = http.expectOne(r => r.url === '/demi/api/documents');
    expect(req.request.params.get('project')).toBe('notification-9');
    req.flush([]);
  });

  // Each row is written under its own DEMI id; a minted `eagleId` (24-hex, not the DEMI id) must not be used as the id.
  describe('writes by DEMI id', () => {
    const EAGLE = '5f1e2d3c4b5a69788796a5b4';
    const MINTED = '6a7b8c9d0e1f2a3b4c5d6e7f';
    const notice = (id: string, eagleId: string | null, isPublished: boolean) =>
      ({ id, eagleId, projectId: 'notification-1', documentSource: 'PROJECT-NOTIFICATION', displayName: id, isPublished });
    const written = () => http.match(r => r.url !== '/demi/api/documents' && r.url !== INTAKE)
      .map(({ request: { method, url, body } }) => body ? `${method} ${url} level ${body.level}` : `${method} ${url}`);

    function pickAll(rows: object[]) {
      spyOn(TestBed.inject(NgbModal), 'open').and.returnValue({ componentInstance: {}, result: Promise.resolve(true) } as any);
      const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
      fixture.detectChanges();
      http.expectOne(r => r.url === '/demi/api/documents').flush(rows);
      fixture.componentInstance.selectAction('selectAll');
      return fixture.componentInstance;
    }

    it('publishes minted, DEMI-only and Eagle rows on DEMI at level 4', fakeAsync(() => {
      pickAll([notice('uuid-1', MINTED, false), notice('uuid-2', null, false), notice(EAGLE, EAGLE, false)]).publishDocument();
      flushMicrotasks();

      expect(written()).toEqual([
        'PUT /demi/api/documents/uuid-1/level level 4',
        'PUT /demi/api/documents/uuid-2/level level 4',
        `PUT /demi/api/documents/${EAGLE}/level level 4`
      ]);
    }));

    it('unpublishes minted and Eagle rows on DEMI back to level 2', fakeAsync(() => {
      pickAll([notice('uuid-1', MINTED, true), notice(EAGLE, EAGLE, true)]).unpublishDocument();
      flushMicrotasks();

      expect(written()).toEqual(['PUT /demi/api/documents/uuid-1/level level 2', `PUT /demi/api/documents/${EAGLE}/level level 2`]);
    }));

    it('deletes minted and Eagle rows on DEMI', fakeAsync(() => {
      pickAll([notice('uuid-1', MINTED, false), notice(EAGLE, EAGLE, false)]).deleteDocument();
      flushMicrotasks();

      expect(written()).toEqual(['DELETE /demi/api/documents/uuid-1', `DELETE /demi/api/documents/${EAGLE}`]);
    }));

    it('copies the DEMI download link of the picked row', () => {
      const component = pickAll([notice('uuid-1', MINTED, true)]);
      let copied = '';
      spyOn(document, 'execCommand').and.callFake(() => {
        copied = (document.activeElement as HTMLTextAreaElement).value;
        return true;
      });

      component.selectAction('copyLink');

      expect(copied).toBe(`${window.location.origin}/demi-search/documents/uuid-1/download`);
    });
  });

  describe('upload rows', () => {
    const DOCUMENTS = '/demi/api/documents';
    const upload = (id: string, documentSource = 'PROJECT-NOTIFICATION') =>
      ({ id, displayName: id, scanStatus: 'pending', scanRejectReason: null, createdAt: '2026-12-01T00:00:00Z', scannedAt: null, documentSource });
    const notice = (id: string) => ({ id, eagleId: null, projectId: 'notification-1', documentSource: 'PROJECT-NOTIFICATION', displayName: id });

    it('lists a scanning upload first and re-reads the list fresh once the scan clears it', fakeAsync(() => {
      const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
      fixture.detectChanges();
      http.expectOne(r => r.url === DOCUMENTS).flush([notice('n1')], { headers: { 'x-total-count': '1' } });
      http.expectOne(r => r.url === INTAKE).flush([upload('u1'), upload('c1', 'COMMENT')]);
      const rows = () => fixture.componentInstance.documentTableData().data;
      expect(rows().map(row => row.id)).toEqual(['u1', 'n1']);

      tick(UPLOAD_POLL_MS);
      http.expectOne(r => r.url === INTAKE).flush([]);
      tick(0);
      const fresh = http.expectOne(r => r.url === DOCUMENTS);
      expect(fresh.request.headers.get('cache-control')).toBe('no-cache');
      expect(fresh.request.params.get('page')).toBe('1');
      expect(rows()[0].scanStatus).toBe('clean');
      fresh.flush([notice('u1'), notice('n1')], { headers: { 'x-total-count': '2' } });

      expect(rows().map(row => row.id)).toEqual(['u1', 'n1']);
      expect(rows()[0].scanStatus).toBeUndefined();
    }));

    it('hides Upload Document(s) at 19 documents and 1 scanning upload', async () => {
      const fixture = TestBed.createComponent(ProjectNotificationDocumentsComponent);
      fixture.detectChanges();
      http.expectOne(r => r.url === DOCUMENTS).flush([notice('n1')], { headers: { 'x-total-count': '19' } });
      http.expectOne(r => r.url === INTAKE).flush([upload('u1')]);
      fixture.nativeElement.querySelector('#actionDropdown').click();
      fixture.detectChanges();
      await fixture.whenStable();

      expect(document.querySelector('[aria-labelledby="actionDropdown"]')).not.toBeNull();
      expect(document.querySelector('#button-upl')).toBeNull();
      fixture.destroy();
    });
  });
});
