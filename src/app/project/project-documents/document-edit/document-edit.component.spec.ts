import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { DocumentEditComponent } from './document-edit.component';
import { ConfigService } from 'src/app/services/config.service';
import { KeycloakService } from 'src/app/services/keycloak.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { DemiDocument } from 'src/app/models/demi/document';

const EAGLE_ID = '5886936ba4acd4014b81ef3d';

// A row DEMI created and sync-out has copied to Eagle: a UUID `id` beside a 24-hex `eagleId`.
const demiRow: DemiDocument = {
  id: '3f2a9c1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f',
  projectId: 'demi-project-1',
  eagleId: EAGLE_ID,
  projectEagleId: 'eagle-project-1',
  sourceSystem: 'demi',
  displayName: 'Report',
  documentFileName: 'report.pdf',
  type: 'Letter',
  typeId: 'type-1',
  milestoneId: 'milestone-1',
  projectPhaseId: 'phase-1',
  documentAuthorTypeId: 'author-1',
  datePosted: '2020-01-02T00:00:00.000Z',
  legislation: 2018,
  isPublished: false
};

// A mirrored Eagle row: its DEMI `id` is the Eagle `_id`.
const eagleRow: DemiDocument = { ...demiRow, id: EAGLE_ID, sourceSystem: 'eagle' };

const LISTS = [
  { id: 'type-2', name: 'Memo', type: 'doctype', legislation: 2018, listOrder: 1 },
  { id: 'author-2', name: 'Proponent', type: 'author', legislation: 2018, listOrder: 1 },
  { id: 'milestone-2', name: 'Application', type: 'label', legislation: 2018, listOrder: 1 },
  { id: 'phase-2', name: 'Review', type: 'projectPhase', legislation: 2018, listOrder: 1 }
];

describe('DocumentEditComponent', () => {
  let http: HttpTestingController;
  let storage: StorageService;

  beforeEach(async () => {
    const configService = {
      listsSignal: signal(LISTS),
      ensureListsLoaded: () => Promise.resolve(),
      getApiPath: () => '/api',
      getDemiApiPath: () => '/demi/api'
    };

    await TestBed.configureTestingModule({
      imports: [DocumentEditComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: configService },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error', 'success']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['debug', 'error', 'warn', 'info']) }
      ]
    }).compileComponents();

    http = TestBed.inject(HttpTestingController);
    storage = TestBed.inject(StorageService);
    storage.state = { type: 'currentProject', data: { type: 'currentProject', data: { _id: 'route-project', name: 'Project' } } };
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
  });

  // Any request a test did not expect, such as one to `document/<eagleId>` for a DEMI row, fails here.
  afterEach(() => http.verify());

  function render(rows: any[]) {
    storage.state = { type: 'selectedDocs', data: rows };
    const fixture = TestBed.createComponent(DocumentEditComponent);
    fixture.detectChanges();
    return fixture;
  }

  function button(fixture, label: string): HTMLButtonElement | undefined {
    return Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(b => b.textContent.trim() === label);
  }

  it('sends every edited field of a DEMI row to DEMI under its DEMI name, by its DEMI id', () => {
    const fixture = render([demiRow]);
    fixture.componentInstance.myForm.patchValue({
      displayName: 'Renamed', description: 'New text', datePosted: { year: 2021, month: 3, day: 4 },
      doctypesel: 'type-2', authorsel: 'author-2', labelsel: 'milestone-2', projectphasesel: 'phase-2'
    });

    button(fixture, 'Save').click();

    const req = http.expectOne(`/demi/api/documents/${demiRow.id}`);
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({
      legislation: 2018,
      documentFileName: 'report.pdf',
      displayName: 'Renamed',
      description: 'New text',
      datePosted: jasmine.stringMatching(/^2021-03-0[34]T/),
      typeId: 'type-2', type: 'Memo',
      documentAuthorTypeId: 'author-2', documentAuthorType: 'Proponent',
      milestoneId: 'milestone-2', milestone: 'Application',
      projectPhaseId: 'phase-2', projectPhase: 'Review'
    });
    req.flush({});
  });

  it('publishes a DEMI row to level 4 by its DEMI id', () => {
    const fixture = render([demiRow]);

    button(fixture, 'Save & Publish').click();

    const req = http.expectOne(`/demi/api/documents/${demiRow.id}/level`);
    expect(req.request.body.level).toBe(4);
    req.flush({});
    http.expectOne(`/demi/api/documents/${demiRow.id}`).flush({});
  });

  it('unpublishes a DEMI row to level 2 with a reason, by its DEMI id', () => {
    const fixture = render([{ ...demiRow, isPublished: true }]);

    button(fixture, 'Save & Unpublish').click();

    const req = http.expectOne(`/demi/api/documents/${demiRow.id}/level`);
    expect(req.request.body.level).toBe(2);
    expect(req.request.body.reason.trim()).not.toBe('');
    req.flush({});
    http.expectOne(`/demi/api/documents/${demiRow.id}`).flush({});
  });

  it('writes an Eagle row as FormData to eagle-api with its Eagle project id', () => {
    const fixture = render([eagleRow]);

    button(fixture, 'Save').click();

    const req = http.expectOne(`/api/document/${EAGLE_ID}`);
    expect(req.request.method).toBe('PUT');
    const body = req.request.body as FormData;
    expect(body.get('project')).toBe('eagle-project-1');
    expect(body.get('type')).toBe('type-1');
    expect(body.get('milestone')).toBe('milestone-1');
    expect(body.get('legislation')).toBe('2018');
    req.flush({});
  });

  it('unpublishes an Eagle row through eagle-api', () => {
    const fixture = render([{ ...eagleRow, isPublished: true }]);

    button(fixture, 'Save & Unpublish').click();

    http.expectOne(`/api/document/${EAGLE_ID}/unpublish`).flush({});
    http.expectOne(`/api/document/${EAGLE_ID}`).flush({});
  });
});
