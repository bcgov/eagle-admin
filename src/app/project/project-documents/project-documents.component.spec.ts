import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, provideRouter } from '@angular/router';
import { By } from '@angular/platform-browser';
import { NgSelectComponent } from '@ng-select/ng-select';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { Observable, Subject, of } from 'rxjs';
import { ProjectDocumentsComponent } from './project-documents.component';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService, UPLOAD_POLL_MS } from 'src/app/services/document.service';
import { DemiPendingUpload } from 'src/app/models/demi/document';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { Constants } from 'src/app/shared/utils/constants';

describe('ProjectDocumentsComponent Actions menu', () => {
  let fixture: ComponentFixture<ProjectDocumentsComponent>;

  const pressArrowDown = (target: Element) =>
    target.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));

  beforeEach(async () => {

    await TestBed.configureTestingModule({
      imports: [ProjectDocumentsComponent],
      providers: [
        provideRouter([]),
        { provide: ConfigService, useValue: { lists: [], ensureListsLoaded: () => Promise.resolve() } },
        { provide: StorageService, useValue: { currentProjectData: { _id: 'proj123', demiId: '7', name: 'Test Project' }, state: {} } },
        { provide: DocumentService, useValue: { listNative: () => of({ rows: [], total: 0 }), watchUploads: () => of([]) } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['log', 'warn', 'error']) }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(ProjectDocumentsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
  });

  afterEach(() => fixture.destroy());

  async function openActions(): Promise<HTMLButtonElement> {
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('#actionDropdown');
    toggle.click();
    fixture.detectChanges();
    await fixture.whenStable();
    return toggle;
  }

  it('renders the open Actions menu under document.body, outside the component', async () => {
    await openActions();

    const menu = document.querySelector('[aria-labelledby="actionDropdown"]');
    expect(menu).not.toBeNull();
    expect(document.body.contains(menu)).toBeTrue();
    expect(fixture.nativeElement.contains(menu)).toBeFalse();
  });

  it('makes Upload Document(s) a link to the project upload route', async () => {
    await openActions();

    const upload = document.querySelector('#button-upl');
    expect(upload.tagName).toBe('A');
    expect(upload.getAttribute('href')).toBe('/p/proj123/project-documents/upload');
  });

  it('moves focus through the enabled menu items with ArrowDown', async () => {
    const toggle = await openActions();

    pressArrowDown(toggle);
    expect(document.activeElement.id).toBe('button-as');

    pressArrowDown(document.activeElement);
    expect(document.activeElement.id).toBe('button-upl');
  });
});

// URL state: page 3 of a 10-per-page list sorted by name.
const urlParams = { currentPageCategorized: '3', pageSizeCategorized: '10', sortByCategorized: '+displayName' };

const lists = [
  { id: 'm1', type: 'label', name: 'Scoping', legislation: 2002 },
  { id: 'm2', type: 'label', name: 'Review', legislation: 2002 },
  { id: 'm18', type: 'label', name: 'Scoping', legislation: 2018 },
  { id: 't1', type: 'doctype', name: 'Letter', legislation: 2002 },
  { id: 't18', type: 'doctype', name: 'Letter', legislation: 2018 },
  { id: 'a1', type: 'author', name: 'EAO', legislation: 2002 },
  { id: 'a18', type: 'author', name: 'EAO', legislation: 2018 },
  { id: 'ph1', type: 'projectPhase', name: 'Pre-EA', legislation: 2002 },
  { id: 'ph18', type: 'projectPhase', name: 'Early Engagement', legislation: 2018 }
];

// Legacy project from the route resolver: `_id` is the Eagle id, `demiId` the DEMI one.
let storage: any;
// A 24-hex id an Eagle-owned row carries as its DEMI id, and one sync-out minted for a DEMI-created row.
const EAGLE = '5f1e2d3c4b5a69788796a5b4';
const MINTED = '6a7b8c9d0e1f2a3b4c5d6e7f';

function doc(id: string, isPublished: boolean, eagleId: string | null = id) {
  return { id, eagleId, projectId: '7', displayName: id, isPublished };
}

describe('ProjectDocumentsComponent paging and sort', () => {
  let component: ProjectDocumentsComponent;
  let pageFixture: ComponentFixture<ProjectDocumentsComponent>;
  let navigate: jasmine.Spy;
  let documentService: jasmine.SpyObj<DocumentService>;

  // Loads the page with the given rows on page 3 and total match count.
  function load(
    rows: any[], total: number, params: object = urlParams,
    uploads: Observable<DemiPendingUpload[]> = of([]), legislationYear: number | null = 2002
  ) {
    storage = { currentProjectData: { _id: 'p1', demiId: '7', legislationYear }, state: {} };
    documentService = jasmine.createSpyObj('DocumentService', ['listNative', 'publish', 'unPublish', 'delete', 'downloadNative', 'watchUploads']);
    documentService.listNative.and.returnValue(of({ rows, total }));
    documentService.watchUploads.and.returnValue(uploads);
    documentService.publish.and.returnValue(of({} as any));
    documentService.unPublish.and.returnValue(of({} as any));
    documentService.delete.and.returnValue(of({} as any));
    spyOn(window.history, 'replaceState');
    TestBed.configureTestingModule({
      imports: [ProjectDocumentsComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { params: of(params) } },
        { provide: ConfigService, useValue: { lists, ensureListsLoaded: () => Promise.resolve() } },
        { provide: StorageService, useValue: storage },
        { provide: NgbModal, useValue: { open: () => ({ componentInstance: {}, result: Promise.resolve(true) }) } },
        { provide: DocumentService, useValue: documentService },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['success', 'error', 'info']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'debug']) }
      ]
    });
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    pageFixture = TestBed.createComponent(ProjectDocumentsComponent);
    component = pageFixture.componentInstance;
    pageFixture.detectChanges();
    flushMicrotasks();
  }

  function checkRow(id: string) {
    component.categorizedDocumentTableData.data.find(row => row.id === id).checkbox = true;
  }

  function navigatedParams(): any {
    return navigate.calls.mostRecent().args[0][3];
  }

  it('keeps the page after publishing', fakeAsync(() => {
    load([doc('d21', false)], 21);
    checkRow('d21');

    component.publishDocument();
    flushMicrotasks();

    expect(navigatedParams().currentPageCategorized).toBe(3);
  }));

  it('keeps the page after unpublishing', fakeAsync(() => {
    load([doc('d21', true)], 21);
    checkRow('d21');

    component.unpublishDocument();
    flushMicrotasks();

    expect(navigatedParams().currentPageCategorized).toBe(3);
  }));

  it('steps back a page when a delete empties the last page', fakeAsync(() => {
    load([doc('d21', false)], 21);
    checkRow('d21');

    component.deleteDocument();
    flushMicrotasks();

    expect(navigatedParams().currentPageCategorized).toBe(2);
  }));

  it('keeps the page when a delete leaves rows on the last page', fakeAsync(() => {
    load([doc('d21', false), doc('d22', false), doc('d23', false)], 23);
    checkRow('d22');

    component.deleteDocument();
    flushMicrotasks();

    expect(navigatedParams().currentPageCategorized).toBe(3);
  }));

  it('keeps the sort from the URL when a keyword search is submitted', fakeAsync(() => {
    load([doc('d21', false)], 21);
    component.tableParams.keywords = 'mine';

    component.onSubmit();

    expect(navigatedParams().sortByCategorized).toBe('+displayName');
  }));

  it('goes to page 1 when a column sort is clicked', fakeAsync(() => {
    load([doc('d21', false)], 21);

    component.setColumnSort(Constants.documentTypes.CATEGORIZED, 'displayName');

    expect(navigatedParams().currentPageCategorized).toBe(1);
  }));

  const listQuery = () => documentService.listNative.calls.mostRecent().args[0];

  it('lists documents by the DEMI project id with page, size, count and sort', fakeAsync(() => {
    load([doc('d21', false)], 21);

    expect(documentService.listNative).toHaveBeenCalledTimes(1);
    expect(listQuery()).toEqual({
      page: 3, pageSize: 10, count: true, sort: 'displayName', q: undefined,
      filters: {
        project: '7', documentSource: 'PROJECT', milestoneId: undefined, typeId: undefined, documentAuthorTypeId: undefined,
        projectPhaseId: undefined, datePostedStart: undefined, datePostedEnd: undefined
      }
    });
  }));

  it('sends URL filters and keywords under their native names', fakeAsync(() => {
    load([], 0, {
      ...urlParams, keywords: 'tailings%20dam', milestone: 'm1,m2', type: 't1', documentAuthorType: 'a1',
      projectPhase: 'ph1', datePostedStart: '2020-01-01', datePostedEnd: '2020-12-31'
    });

    expect(listQuery()).toEqual(jasmine.objectContaining({
      q: 'tailings dam',
      filters: {
        project: '7', documentSource: 'PROJECT', milestoneId: ['m1', 'm2'], typeId: ['t1'], documentAuthorTypeId: ['a1'],
        projectPhaseId: ['ph1'], datePostedStart: '2020-01-01', datePostedEnd: '2020-12-31'
      }
    }));
  }));

  it('sorts newest first when the URL sort is one DEMI cannot sort on', fakeAsync(() => {
    load([], 0, { ...urlParams, sortByCategorized: '+projectPhase' });
    expect(documentService.listNative.calls.mostRecent().args[0].sort).toBe('-datePosted');
    expect(component.tableParams.sortByCategorized).toBe('-datePosted');
  }));

  it('offers a sort on each header DEMI can sort by', fakeAsync(() => {
    load([doc('d21', false)], 21);
    pageFixture.detectChanges();

    const sortable = Array.from<Element>(pageFixture.nativeElement.querySelectorAll('th .sort-button'))
      .map(button => button.textContent.trim());
    expect(sortable).toEqual(['Name', 'Status', 'Date', 'Type', 'Milestone', 'Legislation', 'Feature']);
    pageFixture.destroy();
  }));

  // Header column value, as the URL holds it, and the `sort` DEMI gets for it.
  const headerSorts = [
    ['+status', 'isPublished'], ['-status', '-isPublished'], ['+type', 'type'], ['+milestone', 'milestone'],
    ['+legislation', 'legislation'], ['-isFeatured', '-isFeatured']
  ];
  headerSorts.forEach(([sortByCategorized, sort]) => {
    it(`sends sort=${sort} for the URL sort ${sortByCategorized}`, fakeAsync(() => {
      load([], 0, { ...urlParams, sortByCategorized });
      expect(listQuery().sort).toBe(sort);
    }));
  });

  it('keeps only the first key of an old two-key URL sort', fakeAsync(() => {
    load([], 0, { ...urlParams, sortByCategorized: '-datePosted,+displayName' });
    expect(documentService.listNative.calls.mostRecent().args[0].sort).toBe('-datePosted');
  }));

  // The service routes by id shape, so a row with a minted eagleId must still go by its DEMI id.
  it('publishes each checked row by its DEMI id, a row DEMI holds alone included', fakeAsync(() => {
    load([doc('uuid-1', false, MINTED), doc('uuid-2', false, null), doc(EAGLE, false)], 21);
    checkRow('uuid-1');
    checkRow('uuid-2');
    checkRow(EAGLE);

    component.publishDocument();
    flushMicrotasks();

    expect(documentService.publish.calls.allArgs()).toEqual([['uuid-1'], ['uuid-2'], [EAGLE]]);
  }));

  it('unpublishes each checked row by its DEMI id', fakeAsync(() => {
    load([doc('uuid-1', true, MINTED), doc(EAGLE, true)], 21);
    checkRow('uuid-1');
    checkRow(EAGLE);

    component.unpublishDocument();
    flushMicrotasks();

    expect(documentService.unPublish.calls.allArgs()).toEqual([['uuid-1'], [EAGLE]]);
  }));

  it('deletes each checked row by its DEMI id, a row DEMI holds alone included', fakeAsync(() => {
    load([doc('uuid-1', false, MINTED), doc('uuid-2', false, null), doc(EAGLE, false)], 21);
    checkRow('uuid-1');
    checkRow('uuid-2');
    checkRow(EAGLE);

    component.deleteDocument();
    flushMicrotasks();

    expect(documentService.delete.calls.allArgs()).toEqual([['uuid-1'], ['uuid-2'], [EAGLE]]);
  }));

  it('copies the DEMI download link of the checked row', fakeAsync(() => {
    load([doc('uuid-1', true, MINTED)], 21);
    checkRow('uuid-1');
    let copied = '';
    spyOn(document, 'execCommand').and.callFake(() => {
      copied = (document.activeElement as HTMLTextAreaElement).value;
      return true;
    });

    component.selectAction('copyLink');

    expect(copied).toBe(`${window.location.origin}/demi-search/documents/uuid-1/download`);
  }));

  it('hands the selected native rows to the edit screen', fakeAsync(() => {
    const row = doc('uuid-1', false, 'e1');
    load([row, doc('d22', false)], 21);
    checkRow('uuid-1');

    component.selectAction('edit');

    expect(storage.state.selectedDocs).toEqual([row]);
    expect(navigate).toHaveBeenCalledWith(['p', 'p1', 'project-documents', 'edit']);
  }));

  it('downloads each checked row through DEMI by its DEMI id', fakeAsync(() => {
    load([doc('uuid-1', true, 'e1')], 21);
    documentService.downloadNative.and.resolveTo();
    checkRow('uuid-1');

    component.selectAction('download');

    expect(documentService.downloadNative).toHaveBeenCalledOnceWith('uuid-1');
  }));
  it('leaves comment attachments out with documentSource=PROJECT', fakeAsync(() => {
    load([], 0);
    expect(listQuery()).toEqual(jasmine.objectContaining({ filters: jasmine.objectContaining({ documentSource: 'PROJECT' }) }));
  }));

  it('links a row to the route project when DEMI leaves out projectEagleId', fakeAsync(() => {
    load([doc('uuid-1', false, 'e1')], 21);
    expect(component.categorizedDocumentTableData.data[0].projectEagleId).toBe('p1');
  }));

  it('enables Publish when the only checked row is one DEMI holds alone', fakeAsync(() => {
    load([doc('uuid-2', false, null)], 21);
    checkRow('uuid-2');

    component.updateSelectedRow(Constants.documentTypes.CATEGORIZED, { count: 1, activeLegislationYear: null });

    expect(component.isEnabled('publish')).toBeTrue();
  }));

  describe('upload rows', () => {
    const page1 = { ...urlParams, currentPageCategorized: '1' };
    const upload = (id: string, documentSource = 'PROJECT'): DemiPendingUpload =>
      ({ id, displayName: id, scanStatus: 'pending', scanRejectReason: null, createdAt: '2026-12-01T00:00:00Z', scannedAt: null, documentSource });
    const rows = () => component.categorizedDocumentTableData.data;
    const ids = () => rows().map(row => row.id);
    const freshReads = () => documentService.listNative.calls.allArgs().filter(([, options]) => options?.fresh);

    it('puts the project uploads first on page 1, with no checkbox, and leaves comment attachments out', fakeAsync(() => {
      load([doc('d1', true), doc('d2', false)], 2, page1, of([upload('u1'), upload('c1', 'COMMENT')]));

      expect(ids()).toEqual(['u1', 'd1', 'd2']);
      expect(rows()[0]).toEqual(jasmine.objectContaining({ selectable: false, scanStatus: 'pending' }));
    }));

    for (const [where, params] of [['under a keyword', { ...page1, keywords: 'dam' }], ['on page 2', { ...page1, currentPageCategorized: '2' }]]) {
      it(`shows no upload row ${where}`, fakeAsync(() => {
        load([doc('d1', true)], 11, params as object, of([upload('u1')]));
        expect(ids()).toEqual(['d1']);
      }));
    }

    it('shows a file once when both the list and the uploads hold it', fakeAsync(() => {
      load([doc('u1', false)], 1, page1, of([upload('u1')]));
      expect(ids()).toEqual(['u1']);
      expect(rows()[0].scanStatus).toBeUndefined();
    }));

    it('shows the table, not "No Documents found.", for one upload and no documents', fakeAsync(() => {
      load([], 0, page1, of([upload('u1')]));
      pageFixture.detectChanges();

      expect(pageFixture.nativeElement.querySelector('app-table-template')).not.toBeNull();
      expect(pageFixture.nativeElement.textContent).not.toContain('No Documents found.');
      pageFixture.destroy();
    }));

    it('re-reads the same page fresh once a file clears, and keeps its row until the list holds it', fakeAsync(() => {
      const answers = new Subject<DemiPendingUpload[]>();
      load([doc('d1', true)], 1, page1, answers);
      answers.next([upload('u1')]);
      documentService.listNative.and.returnValues(
        of({ rows: [doc('d1', true)], total: 1 }),
        of({ rows: [doc('u1', false), doc('d1', true)], total: 2 })
      );

      answers.next([]);
      answers.complete();
      tick(0);

      expect(freshReads()).toEqual([[documentService.listNative.calls.first().args[0], { fresh: true }]]);
      expect(ids()).toEqual(['u1', 'd1']);
      expect(rows()[0].scanStatus).toBe('clean');

      tick(UPLOAD_POLL_MS);
      expect(ids()).toEqual(['u1', 'd1']);
      expect(rows()[0].scanStatus).toBeUndefined();

      tick(UPLOAD_POLL_MS * 2);
      expect(freshReads().length).toBe(2);
    }));

    it('drops a cleared row after 12 fresh reads that lack it, and reads no more', fakeAsync(() => {
      const answers = new Subject<DemiPendingUpload[]>();
      load([doc('d1', true)], 1, page1, answers);
      answers.next([upload('u1')]);
      answers.next([]);
      answers.complete();

      tick(UPLOAD_POLL_MS * 11);
      expect(freshReads().length).toBe(12);
      expect(ids()).toEqual(['d1']);

      tick(UPLOAD_POLL_MS * 2);
      expect(freshReads().length).toBe(12);
    }));

    it('never downloads an upload row after select-all', fakeAsync(() => {
      load([doc('d1', true)], 1, page1, of([upload('u1')]));
      documentService.downloadNative.and.resolveTo();

      component.selectAction('selectAll');
      component.selectAction('download');

      expect(documentService.downloadNative.calls.allArgs()).toEqual([['d1']]);
    }));
  });

  describe('filter options', () => {
    const optionIds = () => [component.milestones, component.authors, component.types, component.projectPhases]
      .map(options => options.map(option => option.id));

    it('gives a 1996 project the 2002 options', fakeAsync(() => {
      load([], 0, urlParams, of([]), 1996);
      expect(optionIds()).toEqual([['m1', 'm2'], ['a1'], ['t1'], ['ph1']]);
    }));

    it('gives a 2018 project only the 2018 options', fakeAsync(() => {
      load([], 0, urlParams, of([]), 2018);
      expect(optionIds()).toEqual([['m18'], ['a18'], ['t18'], ['ph18']]);
    }));

    it('gives a project with no year every option', fakeAsync(() => {
      load([], 0, urlParams, of([]), null);
      expect(optionIds()).toEqual([['m1', 'm2', 'm18'], ['a1', 'a18'], ['t1', 't18'], ['ph1', 'ph18']]);
    }));

    it('shows every-year Milestone options under their Act', fakeAsync(() => {
      load([], 0, urlParams, of([]), null);
      component.showFilters.milestone = true;
      pageFixture.detectChanges();
      pageFixture.debugElement.query(By.directive(NgSelectComponent)).componentInstance.open();
      pageFixture.detectChanges();

      const groups = Array.from(document.querySelectorAll('.ng-dropdown-panel .ng-optgroup')).map(el => el.textContent.trim());
      expect(groups).toEqual(['2002 Act Terms', '2018 Act Terms']);
      pageFixture.destroy();
    }));
  });
});
