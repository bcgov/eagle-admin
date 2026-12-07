import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';

import { DocumentApplicationSortComponent } from './application-sort.component';
import { ConfigService } from 'src/app/services/config.service';
import { KeycloakService } from 'src/app/services/keycloak.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { TableTemplateUtils } from 'src/app/shared/utils/table-template-utils';

const LISTS = [
  { id: 'type18', type: 'doctype', name: 'Application Materials', legislation: 2018 },
  { id: 'memo18', type: 'doctype', name: 'Independent Memo', legislation: 2018 },
  { id: 'mile18', type: 'label', name: 'Revised EAC Application', legislation: 2018 },
  { id: 'amend18', type: 'projectPhase', name: 'Post Decision - Amendment', legislation: 2018 },
  { id: 'app18', type: 'projectPhase', name: 'Application Development & Review', legislation: 2018 }
];

const EAGLE_ID = '5886936ba4acd4014b81ef3d';
const EAGLE_ID_2 = '5886936ba4acd4014b81ef3e';
const DEMI_ID = '3f2a9c1e-7b4d-4c1a-9e2f-0a1b2c3d4e5f';

// Mirrored DEMI row: `id` and `eagleId` are the Eagle id, `projectId` the DEMI project id.
const ROW = {
  id: EAGLE_ID, eagleId: EAGLE_ID, projectId: 'demi-p1', projectEagleId: 'eagle-p1',
  displayName: 'Application.pdf', typeId: 'type18', milestoneId: 'mile18', isPublished: false, sortOrder: 3
};

describe('DocumentApplicationSortComponent', () => {
  let http: HttpTestingController;
  let storage: { currentProjectData: any; state: any };

  function init(params: Record<string, string>): DocumentApplicationSortComponent {
    storage = { currentProjectData: { _id: 'eagle-p1', demiId: 'demi-p1' }, state: {} };
    TestBed.configureTestingModule({
      imports: [DocumentApplicationSortComponent],
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ActivatedRoute, useValue: { params: of(params) } },
        { provide: StorageService, useValue: storage },
        { provide: ConfigService, useValue: { lists: LISTS, getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']) }
      ]
    });
    spyOn(TestBed.inject(TableTemplateUtils), 'updateUrl');
    http = TestBed.inject(HttpTestingController);
    const component = TestBed.createComponent(DocumentApplicationSortComponent).componentInstance;
    component.ngOnInit();
    return component;
  }

  function documentsRequest(): TestRequest {
    return http.expectOne(r => r.url === '/demi/api/documents');
  }

  afterEach(() => http.verify());

  it('asks DEMI for the project application documents by DEMI project id, in sort order', () => {
    init({});

    const params = documentsRequest().request.params;
    expect(params.get('project')).toBe('demi-p1');
    expect(params.get('sort')).toBe('sortOrder');
    expect(params.get('documentSource')).toBe('PROJECT');
    expect(params.getAll('typeId')).toEqual(['type18', 'memo18']);
    expect(params.getAll('milestoneId')).toEqual(['mile18']);
    expect(params.getAll('projectPhaseId')).toEqual(['app18']);
    expect(params.get('count')).toBe('true');
  });

  it('falls back to sort order for an old multi-key sort URL', () => {
    const component = init({ sortBy: '+sortOrder,-datePosted,+displayName' });

    expect(documentsRequest().request.params.get('sort')).toBe('sortOrder');
    expect(component.tableParams.sortBy).toBe('+sortOrder');
  });

  it('keeps a descending date sort', () => {
    init({ sortBy: '-datePosted' });

    expect(documentsRequest().request.params.get('sort')).toBe('-datePosted');
  });

  it('sends the keywords as q', () => {
    init({ keywords: 'memo' });

    expect(documentsRequest().request.params.get('q')).toBe('memo');
  });

  it('shows rows with the publish status and total', () => {
    const component = init({});

    documentsRequest().flush([ROW], { headers: { 'x-total-count': '12' } });

    expect(component.documents[0].status).toBe('Not Published');
    expect(component.tableParams.totalListItems).toBe(12);
  });

  it('keeps a sort order edited on an earlier page, for a row DEMI created', () => {
    const component = init({});
    documentsRequest().flush([]);
    storage.state.editedDocs = [{ id: DEMI_ID, sortOrder: 1 }];

    component.getPaginatedDocs(2);
    const req = documentsRequest();
    expect(req.request.params.get('page')).toBe('2');
    req.flush([{ ...ROW, id: DEMI_ID, sourceSystem: 'demi' }]);

    expect(component.documents[0].sortOrder).toBe(1);
  });

  describe('save', () => {
    function save(editedDocs: any[]) {
      const component = init({});
      documentsRequest().flush([]);
      storage.state.editedDocs = editedDocs;
      spyOn(TestBed.inject(Router), 'navigate');
      component.onSave();
    }

    // http.verify() in afterEach fails on any other request, such as one to `document/<eagleId>`.
    it('sorts a DEMI row with an Eagle copy on DEMI by its DEMI id', () => {
      save([{ id: DEMI_ID, eagleId: EAGLE_ID, sortOrder: 2 }]);

      const req = http.expectOne(`/demi/api/documents/${DEMI_ID}`);
      expect(req.request.method).toBe('PUT');
      expect(req.request.body).toEqual({ sortOrder: 2 });
    });

    it('sends each Eagle row its own sort order to DEMI by its Eagle id', () => {
      save([{ id: EAGLE_ID, sortOrder: 1 }, { id: EAGLE_ID_2, sortOrder: 2 }]);

      expect(http.expectOne(`/demi/api/documents/${EAGLE_ID}`).request.body).toEqual({ sortOrder: 1 });
      expect(http.expectOne(`/demi/api/documents/${EAGLE_ID_2}`).request.body).toEqual({ sortOrder: 2 });
    });

    // eagle-api ignored a falsy sortOrder; a cleared or 0 box must not change the order staff see.
    it('sends no request for a sort order of 0 or a cleared box', () => {
      save([{ id: EAGLE_ID, sortOrder: 0 }, { id: DEMI_ID, sortOrder: null }]);

      http.expectNone(r => r.method === 'PUT');
    });
  });
});
