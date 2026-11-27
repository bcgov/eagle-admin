import { ApplicationRef, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { NgbConfig, NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { HttpErrorResponse, provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { UPDATE_CONFLICT_MESSAGE } from '../update-rules';
import { Observable, Subject, of, throwError } from 'rxjs';
import { AddEditActivityComponent } from './add-edit-activity.component';
import { CommentPeriodService } from 'src/app/services/commentperiod.service';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { ProjectService } from 'src/app/services/project.service';
import { RecentActivityService } from 'src/app/services/recent-activity';
import { DemiApiService } from 'src/app/services/demi-api.service';
import { ToastService } from 'src/app/services/toast.service';
import { By } from '@angular/platform-browser';
import { NgSelectComponent } from '@ng-select/ng-select';
import { legacyDocumentRow } from 'src/app/project/project-documents/document-edit/legacy-document-row';
import { UpdateImageFieldComponent } from '../update-image-field/update-image-field.component';
import { DemiUploadStatus } from 'src/app/models/demi/document';

describe('AddEditActivityComponent', () => {
  let demiApi: jasmine.SpyObj<DemiApiService>;
  let recentActivityService: jasmine.SpyObj<RecentActivityService>;
  let toastService: jasmine.SpyObj<ToastService>;
  let documentService: jasmine.SpyObj<DocumentService>;
  let commentPeriodService: jasmine.SpyObj<CommentPeriodService>;
  let fixture: ComponentFixture<AddEditActivityComponent>;
  // What DEMI list stubs answer from the first search, for specs that need documents while ngOnInit runs.
  let listedDocs: any[];
  // DEMI rows an `ids=` read can return, as a native row; `byIdsReply` replaces the answer, e.g. with one still loading.
  let docsById: any[];
  let byIdsReply: Observable<any[]> | null;

  beforeEach(() => {
    listedDocs = [];
    docsById = [];
    byIdsReply = null;
  });

  // Test rows use Eagle field names; DEMI answers with `id`, `eagleId` and the parent's Eagle id in `projectId`.
  const nativeOf = ({ _id, project, ...rest }: any) => ({ id: _id, eagleId: _id, ...rest, projectId: project ?? null });
  const demiProject = (eagleId: string) => ({ id: `track-${eagleId}`, eagleId, name: eagleId, address: 'Kamloops' });
  // A project with no Eagle id: eagle-api updates cannot name it, so the picker leaves it out.
  const TRACK_ONLY = { id: '376', name: 'Track only' };
  const docs = (rows: any[]) => of({ rows } as any);
  const documentSearches = () => demiApi.list.calls.allArgs().filter(args => args[0] === 'documents').map(args => args[1]!.filters as any);
  const searchedSources = () => documentSearches().map(filters => filters.documentSource);

  // Form-logic specs skip detectChanges; only the button specs render the template.
  // `realHttp` swaps the DEMI and update service stubs for the real ones over HttpTestingController.
  function create(activityId: string | null, row: any = null, periods: any[] = [], realModal = false, realHttp = false): AddEditActivityComponent {
    demiApi = jasmine.createSpyObj('DemiApiService', ['list']);
    demiApi.list.and.callFake(() => docs(listedDocs));
    recentActivityService =jasmine.createSpyObj('RecentActivityService', ['getNative', 'add', 'save']);
    recentActivityService.getNative.and.returnValue(of(row && nativeOf(row)));
    recentActivityService.add.and.returnValue(of({} as any));
    recentActivityService.save.and.returnValue(of({} as any));
    toastService = jasmine.createSpyObj('ToastService', ['success', 'error']);
    const projectService = jasmine.createSpyObj('ProjectService', ['list', 'getNative']);
    projectService.list.and.returnValue(of({ rows: [demiProject('p1'), demiProject('p2'), TRACK_ONLY] }));
    projectService.getNative.and.callFake((id: string) => of(demiProject(id)));
    commentPeriodService = jasmine.createSpyObj('CommentPeriodService', ['listByProject']);
    commentPeriodService.listByProject.and.returnValue(of({ rows: periods }));
    documentService = jasmine.createSpyObj('DocumentService', ['upload', 'statusOf', 'byIdsNative', 'downloadUrlNative']);
    documentService.statusOf.and.returnValue(of(null));
    documentService.downloadUrlNative.and.returnValue(of('https://files.example/plan.jpg'));
    documentService.byIdsNative.and.callFake((ids: string[]) => byIdsReply ?? of(docsById.filter(doc => ids.includes(doc.id))));

    TestBed.configureTestingModule({
      imports: [AddEditActivityComponent],
      providers: [
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(activityId ? { activityId } : {}) } } },
        { provide: Router, useValue: jasmine.createSpyObj('Router', ['navigate']) },
        ...(realModal ? [] : [{ provide: NgbModal, useValue: jasmine.createSpyObj('NgbModal', ['open']) }]),
        ...(realHttp
          ? [provideHttpClient(withInterceptorsFromDi()), provideHttpClientTesting()]
          : [{ provide: DemiApiService, useValue: demiApi }, { provide: RecentActivityService, useValue: recentActivityService }]),
        { provide: ToastService, useValue: toastService },
        { provide: ProjectService, useValue: projectService },
        { provide: CommentPeriodService, useValue: commentPeriodService },
        { provide: DocumentService, useValue: documentService },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['warn', 'error', 'info', 'debug']) },
        { provide: ConfigService, useValue: {
          ensureListsLoaded: () => Promise.resolve(), listsSignal: signal([]), regions: [], getApiPath: () => '/api', getDemiApiPath: () => '/demi/api'
        } }
      ]
    });
    fixture = TestBed.createComponent(AddEditActivityComponent);
    const component = fixture.componentInstance;
    component.ngOnInit();
    return component;
  }

  function fillNews(component: AddEditActivityComponent) {
    component.myForm.patchValue({ type: 'News', category: 'Engagement', headline: 'H', content: '<p>Body</p>' });
    component.updateType();
    component.myForm.patchValue({ project: 'p1' });
    component.updateProject();
  }

  const sentBody = (spy: jasmine.Spy) => spy.calls.mostRecent().args[0];

  // ngOnInit runs again on the first detectChanges, so render before patching the form.
  function render(activityId: string | null, row: any = null, realModal = false): AddEditActivityComponent {
    const component = create(activityId, row, [], realModal);
    fixture.detectChanges();
    return component;
  }

  function footerButtons(): HTMLButtonElement[] {
    fixture.detectChanges();
    return Array.from(fixture.nativeElement.querySelectorAll('.btn-toolbar button'));
  }

  const footerLabels = () => footerButtons().map(b => b.textContent!.trim());
  const footerButton = (label: string) => footerButtons().find(b => b.textContent!.trim() === label)!;
  const query = (selector: string) => fixture.nativeElement.querySelector(selector);

  function chooseScheduleForLater() {
    (query('#publishLater') as HTMLInputElement).click();
    fixture.detectChanges();
  }

  describe('publishing choice and footer buttons', () => {
    const base = { _id: 'a1', type: 'News', project: 'p1', category: 'Engagement', headline: 'H', content: '<p>Body</p>', dateAdded: '2026-09-01T00:00:00Z' };

    it('starts a new Update on Publish immediately, with no date pickers and one Publish button', () => {
      const component = render(null);
      fillNews(component);
      expect(footerLabels()).toEqual(['Cancel', 'Preview', 'Save draft', 'Publish']);
      expect((query('#publishNow') as HTMLInputElement).checked).toBeTrue();
      expect(query('#publishDate')).toBeNull();
    });

    it('publishes now when the primary button is clicked under Publish immediately', () => {
      const component = render(null);
      fillNews(component);
      footerButton('Publish').click();
      expect(sentBody(recentActivityService.add).status).toBe('published');
      expect(sentBody(recentActivityService.add).publishDate).toBeNull();
    });

    it('turns the primary button into Schedule and sends the picked time under Schedule for later', () => {
      const component = render(null);
      fillNews(component);
      chooseScheduleForLater();
      expect(query('#publishDate')).not.toBeNull();
      component.myForm.patchValue({ publishDate: { year: 2099, month: 1, day: 2 }, publishTime: { hour: 14, minute: 30 } });
      expect(footerLabels()).toEqual(['Cancel', 'Preview', 'Save draft', 'Schedule']);
      footerButton('Schedule').click();
      expect(sentBody(recentActivityService.add).status).toBe('published');
      expect(sentBody(recentActivityService.add).publishDate).toEqual(new Date(2099, 0, 2, 14, 30));
    });

    it('offers the C&E toggle on a new Update and sends it', () => {
      const component = render(null);
      fillNews(component);
      expect(query('#complianceAndEnforcement')).not.toBeNull();
      component.myForm.patchValue({ complianceAndEnforcement: true });
      footerButton('Publish').click();
      expect(sentBody(recentActivityService.add).complianceAndEnforcement).toBeTrue();
    });

    it('hides the C&E toggle when editing, since the save leaves the flag to Eagle', () => {
      render('a1', base);
      expect(query('#complianceAndEnforcement')).toBeNull();
    });

    it('keeps Schedule disabled until a date is picked', () => {
      const component = render(null);
      fillNews(component);
      component.myForm.patchValue({ publishWhen: 'later' });
      expect(footerButton('Schedule').disabled).toBeTrue();
    });

    it('saves a draft from Save draft, with no publish date under Publish immediately', () => {
      const component = render(null);
      fillNews(component);
      component.myForm.patchValue({ publishWhen: 'later', publishDate: { year: 2099, month: 1, day: 2 } });
      component.myForm.patchValue({ publishWhen: 'now' });
      footerButton('Save draft').click();
      expect(sentBody(recentActivityService.add).status).toBe('draft');
      expect(sentBody(recentActivityService.add).active).toBeFalse();
      expect(sentBody(recentActivityService.add).publishDate).toBeNull();
    });

    it('offers Update and Unpublish on a Published Update, and Update keeps it live with its date', () => {
      render('a1', { ...base, status: 'published', publishDate: '2026-09-02T17:30:00Z' });
      expect(footerLabels()).toEqual(['Cancel', 'Preview', 'Unpublish', 'Update']);
      expect(query('#publishNow')).toBeNull();
      footerButton('Update').click();
      expect(recentActivityService.add).not.toHaveBeenCalled();
      expect(sentBody(recentActivityService.save).status).toBe('published');
      expect(sentBody(recentActivityService.save).publishDate).toEqual(new Date('2026-09-02T17:30:00Z'));
    });

    it('moves a Published Update to draft after Unpublish is confirmed', async () => {
      render('a1', { ...base, status: 'published', publishDate: '2026-09-02T00:00:00Z' });
      const modalRef = { componentInstance: {} as any, result: Promise.resolve(true) };
      (TestBed.inject(NgbModal).open as jasmine.Spy).and.returnValue(modalRef);
      footerButton('Unpublish').click();
      await fixture.whenStable();
      expect(modalRef.componentInstance).toEqual(jasmine.objectContaining({
        title: 'Unpublish this Update?',
        message: 'It will be removed from the public site and moved to draft.',
        okLabel: 'Unpublish',
        cancelLabel: 'Keep published'
      }));
      expect(sentBody(recentActivityService.save).status).toBe('draft');
    });

    it('leaves a Published Update alone when Unpublish is cancelled', async () => {
      render('a1', { ...base, status: 'published', publishDate: '2026-09-02T00:00:00Z' });
      (TestBed.inject(NgbModal).open as jasmine.Spy).and.returnValue({ componentInstance: {}, result: Promise.resolve(false) });
      footerButton('Unpublish').click();
      await fixture.whenStable();
      expect(recentActivityService.save).not.toHaveBeenCalled();
    });

    it('moves a Scheduled Update to draft after Unschedule is confirmed', async () => {
      render('a1', { ...base, status: 'published', publishDate: '2099-01-02T22:30:00Z' });
      const modalRef = { componentInstance: {} as any, result: Promise.resolve(true) };
      (TestBed.inject(NgbModal).open as jasmine.Spy).and.returnValue(modalRef);
      footerButton('Unschedule').click();
      await fixture.whenStable();
      expect(modalRef.componentInstance).toEqual(jasmine.objectContaining({
        title: 'Unschedule this Update?',
        message: 'It will move to draft and will not go live on its date.',
        okLabel: 'Unschedule',
        cancelLabel: 'Keep scheduled'
      }));
      expect(sentBody(recentActivityService.save).status).toBe('draft');
    });

    it('sends one request when Publish is clicked twice', () => {
      const component = render(null);
      recentActivityService.add.and.returnValue(new Subject<any>());
      fillNews(component);
      footerButton('Publish').click();
      footerButton('Publish').click();
      expect(recentActivityService.add).toHaveBeenCalledTimes(1);
    });

    it('preselects Schedule for later with the stored date on a Scheduled Update', () => {
      const component = render('a1', { ...base, status: 'published', publishDate: '2099-01-02T22:30:00Z' });
      expect((query('#publishLater') as HTMLInputElement).checked).toBeTrue();
      expect(component.myForm.get('publishDate')!.value).toEqual(jasmine.objectContaining({ year: 2099, month: 1 }));
      expect(footerLabels()).toEqual(['Cancel', 'Preview', 'Unschedule', 'Schedule']);
    });

    it('offers Save and Save draft on an Archived Update, and Save keeps it archived', () => {
      render('a1', { ...base, status: 'archived' });
      expect(footerLabels()).toEqual(['Cancel', 'Preview', 'Save draft', 'Save']);
      footerButton('Save').click();
      expect(sentBody(recentActivityService.save).status).toBe('archived');
    });
  });

  describe('preview', () => {
    it('shows the headline as the dialog title with no underline', () => {
      const component = render(null, null, true);
      TestBed.inject(NgbConfig).animation = false;
      component.myForm.patchValue({ headline: 'Bridge opens' });
      footerButton('Preview').click();
      TestBed.inject(ApplicationRef).tick();
      const title = document.getElementById('updatePreviewTitle')!;
      expect(title.textContent!.trim()).toBe('Bridge opens');
      expect(getComputedStyle(title).borderBottomStyle).toBe('none');
      expect(getComputedStyle(title).textTransform).toBe('none');
      expect(getComputedStyle(title.parentElement!).borderBottomStyle).toBe('none');
      TestBed.inject(NgbModal).dismissAll();
    });
  });

  describe('keeping saved project and comment period', () => {
    it('offers only projects with an Eagle id', () => {
      expect(create(null).projects.map(project => project._id)).toEqual(['p1', 'p2']);
    });

    it('keeps the stored project of a post type with no project select', () => {
      const component = create('a1', {
        _id: 'a1', type: 'Project Notification Public Comment Period', project: 'pn1', dateAdded: '2026-09-01T00:00:00Z'
      });
      expect(component.myForm.get('project')!.value).toBe('pn1');
    });

    it('restores the saved comment period when the type is switched back to PCP', () => {
      const component = create('a1', {
        _id: 'a1', type: 'Public Comment Period', project: 'p1', pcp: 'c1', dateAdded: '2026-09-01T00:00:00Z'
      }, [{ id: 'c1', eagleId: 'c1' }]);
      component.myForm.patchValue({ type: 'News' });
      component.updateType(true);
      component.myForm.patchValue({ type: 'Public Comment Period' });
      component.updateType(true);
      expect(component.myForm.get('pcp')!.value).toBe('c1');
    });
  });

  describe('loading an existing Update', () => {
    const row = {
      _id: 'a1', type: 'Project Notification News', project: 'pn1', dateAdded: '2026-09-01T00:00:00Z',
      status: 'published', publishDate: '2026-09-02T00:00:00Z', featuredImage: { document: 'd1', alt: 'Site' }
    };

    it('loads Project Notification News documents from the project notification source', () => {
      create('a1', row);
      expect(searchedSources()).toEqual(['PROJECT-NOTIFICATION']);
    });

    it('keeps the saved featured image on load', () => {
      const component = create('a1', row);
      expect(component.myForm.get('featuredImageDocument')!.value).toBe('d1');
    });

    it('reads a saved image the document lists leave out by its id, and shows it from its presigned DEMI URL', () => {
      docsById = [{ id: 'd1', eagleId: 'd1', displayName: 'site.png', documentSource: 'UPDATE', isPublished: false }];
      const component = create('a1', row);
      expect(component.imageDocs().get('d1')?.displayName).toBe('site.png');
      expect(component.imageSrcs().get('d1')).toBe('https://files.example/plan.jpg');
    });

    it('offers a saved attachment older than the newest 500 documents, read by its id, once', () => {
      const pdf = (id: string, name: string) => ({ id, eagleId: id, displayName: name, documentSource: 'PROJECT', isPublished: true });
      listedDocs = [{ ...pdf('new', 'New.pdf'), _id: 'new' }];
      docsById = [pdf('new', 'New.pdf'), pdf('old', 'Old.pdf')];
      const component = create('a1', { ...row, attachments: ['new', 'old'] });
      expect(component.attachmentChoices.map(doc => doc.displayName)).toEqual(['New.pdf', 'Old.pdf']);
      expect(component.attachmentsUnchecked).toBeFalse();
    });

    it('clears picked documents when the project changes', () => {
      const component = create('a1', row);
      component.myForm.patchValue({ attachments: ['d2'], project: 'pn2' });
      component.updateProject();
      expect(component.myForm.get('featuredImageDocument')!.value).toBeNull();
      expect(component.myForm.get('attachments')!.value).toEqual([]);
    });

    it('sends the stored publish date and time back on Save', () => {
      const component = create('a1', { ...row, publishDate: '2026-09-02T17:30:00Z' });
      component.save('keep');
      expect(sentBody(recentActivityService.save).publishDate).toEqual(new Date('2026-09-02T17:30:00Z'));
    });

    it('accepts a stored publish day before today in the picker', () => {
      const component = render('a1', { ...row, status: 'draft' });
      chooseScheduleForLater();
      component.myForm.get('publishDate')!.updateValueAndValidity();
      expect(component.myForm.get('publishDate')!.errors).toBeNull();
    });

    it('keeps the stored seconds when a scheduled Update is saved with its time unchanged', () => {
      const component = create('a1', { ...row, publishDate: '2099-01-02T17:30:45.123Z' });
      component.save('keep');
      expect(sentBody(recentActivityService.save).publishDate).toEqual(new Date('2099-01-02T17:30:45.123Z'));
    });

    it('sends the picked minute when the scheduled time is changed', () => {
      const stored = new Date('2099-01-02T17:30:45.123Z');
      const component = create('a1', { ...row, publishDate: stored.toISOString() });
      component.myForm.patchValue({ publishTime: { hour: stored.getHours(), minute: stored.getMinutes() + 1 } });
      component.save('keep');
      expect(sentBody(recentActivityService.save).publishDate).toEqual(
        new Date(stored.getFullYear(), stored.getMonth(), stored.getDate(), stored.getHours(), stored.getMinutes() + 1));
    });

    it('shows no required mark on Category, which an existing Update may lack', () => {
      render('a1', row);
      expect(query('label[for=category]').textContent.trim()).toBe('Category');
      expect(query('#category').hasAttribute('aria-required')).toBeFalse();
    });

    it('Save keeps a published Update published, through PUT', () => {
      const component = create('a1', row);
      component.save('keep');
      expect(recentActivityService.add).not.toHaveBeenCalled();
      expect(sentBody(recentActivityService.save).status).toBe('published');
    });
  });

  describe('edit conflicts', () => {
    const row = { _id: 'a1', type: 'News', project: 'p1', dateAdded: '2026-09-01T00:00:00Z', status: 'draft', _etag: '"etag-1"' };

    it('saves with the loaded row\'s _etag', () => {
      const component = create('a1', row);
      component.save('keep');
      expect(sentBody(recentActivityService.save)._etag).toBe('"etag-1"');
    });

    it('a 409 toasts UPDATE_CONFLICT_MESSAGE', () => {
      const component = create('a1', null, [], false, true);
      const http = TestBed.inject(HttpTestingController);
      http.expectOne('/demi/api/updates/a1').flush(nativeOf(row));
      component.save('keep');
      http.expectOne(req => req.method === 'PUT' && req.url === '/demi/api/updates/a1')
        .flush({ error: 'The update was changed by someone else. Reload and try again.' }, { status: 409, statusText: 'Conflict' });
      expect(toastService.error).toHaveBeenCalledWith(UPDATE_CONFLICT_MESSAGE);
      expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
    });

    it('names the server error in the toast and lets staff save again', () => {
      const component = create('a1', row);
      recentActivityService.save.and.returnValue(throwError(() => new Error('Server down')));
      component.save('keep');
      expect(toastService.error).toHaveBeenCalledWith('Update not saved: Server down');
      expect(component.saving).toBeFalse();
    });
  });

  describe('saving a new Update', () => {
    it('marks Category as required', () => {
      render(null);
      expect(query('label[for=category]').textContent.trim()).toBe('Category*');
      expect(query('#category').getAttribute('aria-required')).toBe('true');
    });

    it('sends a draft as inactive, through POST', () => {
      const component = create(null);
      fillNews(component);
      component.save('draft');
      expect(sentBody(recentActivityService.add).status).toBe('draft');
      expect(sentBody(recentActivityService.add).active).toBeFalse();
    });

    it('sends Publish with no publish date', () => {
      const component = create(null);
      fillNews(component);
      component.save('publish');
      expect(sentBody(recentActivityService.add).publishDate).toBeNull();
    });

    it('sends Schedule with the chosen future date', () => {
      const component = create(null);
      fillNews(component);
      component.myForm.patchValue({ publishWhen: 'later', publishDate: { year: 2099, month: 1, day: 2 }, publishTime: { hour: 14, minute: 30 } });
      component.save('schedule');
      expect(sentBody(recentActivityService.add).publishDate).toEqual(new Date(2099, 0, 2, 14, 30));
    });

    it('does not send a Schedule whose date has passed, and says why', () => {
      const component = create(null);
      fillNews(component);
      component.myForm.patchValue({ publishWhen: 'later', publishDate: { year: 2020, month: 1, day: 1 } });
      component.save('schedule');
      expect(recentActivityService.add).not.toHaveBeenCalled();
      expect(toastService.error).toHaveBeenCalledWith(jasmine.stringMatching(/future/));
    });

    describe('publish time today', () => {
      beforeEach(() => jasmine.clock().install().mockDate(new Date(2026, 8, 23, 12, 0)));
      afterEach(() => jasmine.clock().uninstall());

      it('does not offer Schedule for a time earlier today', () => {
        const component = create(null);
        component.myForm.patchValue({ publishWhen: 'later', publishDate: { year: 2026, month: 9, day: 23 }, publishTime: { hour: 11, minute: 59 } });
        expect(component.canSchedule()).toBeFalse();
      });

      it('offers Schedule for a time later today', () => {
        const component = create(null);
        component.myForm.patchValue({ publishWhen: 'later', publishDate: { year: 2026, month: 9, day: 23 }, publishTime: { hour: 12, minute: 1 } });
        expect(component.canSchedule()).toBeTrue();
      });
    });

    it('does not accept a publish day before today in the picker', () => {
      const component = render(null);
      chooseScheduleForLater();
      component.myForm.patchValue({ publishDate: { year: 2020, month: 1, day: 1 } });
      expect(component.myForm.get('publishDate')!.hasError('ngbDate')).toBeTrue();
    });

    it('drops the subject unless the category is Corporate', () => {
      const component = create(null);
      fillNews(component);
      component.myForm.patchValue({ subject: 'Policy' });
      component.save('draft');
      expect(sentBody(recentActivityService.add).subject).toBeNull();
    });

    it('sends the subject for a Corporate Update', () => {
      const component = create(null);
      fillNews(component);
      component.myForm.patchValue({ category: 'Corporate', subject: 'Policy' });
      component.save('draft');
      expect(sentBody(recentActivityService.add).subject).toBe('Policy');
    });

    it('sends no featured image when none is picked, and a trimmed engagement URL', () => {
      const component = create(null);
      fillNews(component);
      component.myForm.patchValue({ engagementUrl: '  https://engage.gov.bc.ca/x  ' });
      component.save('draft');
      expect(sentBody(recentActivityService.add).featuredImage).toBeNull();
      expect(sentBody(recentActivityService.add).engagementUrl).toBe('https://engage.gov.bc.ca/x');
    });

    describe('switching to a type with no project', () => {
      function pickThenSwitchToPcp(): AddEditActivityComponent {
        const component = create(null);
        demiApi.list.and.returnValue(docs([
          { _id: 'd1', documentFileName: 'site.jpg' }, { _id: 'd2', documentFileName: 'report.pdf' }
        ]));
        fillNews(component);
        component.myForm.patchValue({ featuredImageDocument: 'd1', featuredImageAlt: 'x', attachments: ['d2'] });
        component.myForm.patchValue({ type: 'Project Notification Public Comment Period' });
        component.updateType(true);
        return component;
      }

      it('sends no featured image and no attachments from the old project', () => {
        const component = pickThenSwitchToPcp();
        component.save('draft');
        expect(sentBody(recentActivityService.add).featuredImage).toBeNull();
        expect(sentBody(recentActivityService.add).attachments).toEqual([]);
      });

      it('stops listing the old project documents in the pickers', () => {
        const component = pickThenSwitchToPcp();
        expect(component.documents).toEqual([]);
        expect(component.imageDocuments).toEqual([]);
      });
    });

    it('sends project null for a post type with no project, and the form stays valid', () => {
      const component = create(null);
      component.myForm.patchValue({
        type: 'Project Notification Public Comment Period', category: 'Engagement', headline: 'H', content: '<p>Body</p>',
        notificationName: 'PN', documentUrl: 'https://engage.gov.bc.ca/pcp'
      });
      component.updateType();
      expect(component.myForm.valid).toBeTrue();
      component.save('publish');
      expect(sentBody(recentActivityService.add).projectId).toBeNull();
    });
  });

  describe('photos and featured image', () => {
    // DEMI rows leave out `read`; `isPublished` says whether the public can read them.
    const publicDoc = (_id: string, name: string) => ({ _id, displayName: name, documentFileName: name, documentSource: 'PROJECT', isPublished: true });
    const privateDoc = (_id: string, name: string) => ({ _id, displayName: name, documentFileName: name, documentSource: 'PROJECT', isPublished: false });
    const photoIds = (component: AddEditActivityComponent) => component.photoRows.map(row => row.document.value);
    const statusMessage = () => (query('[role=status] #altNeeded')?.textContent ?? '').trim();

    function withPhotos(...ids: string[]): AddEditActivityComponent {
      const component = create(null);
      fillNews(component);
      component.addPhotos(ids.map(id => ({ doc: publicDoc(id, `${id}.jpg`) })));
      return component;
    }

    it('sends each photo with trimmed alt and caption, and leaves out a blank credit', () => {
      const component = withPhotos('i1', 'i2');
      component.images.at(0).patchValue({ alt: ' Dam face ', caption: '  Spillway  ', credit: '   ' });
      component.images.at(1).patchValue({ alt: 'Weir', caption: '', credit: ' EAO ' });
      component.save('draft');
      const images = sentBody(recentActivityService.add).images;
      expect(images[0]).toEqual({ document: 'i1', alt: 'Dam face', caption: 'Spillway', credit: undefined });
      expect(images[1]).toEqual({ document: 'i2', alt: 'Weir', caption: undefined, credit: 'EAO' });
    });

    it('sends the featured image with trimmed text and leaves out a blank caption', () => {
      const component = create(null);
      fillNews(component);
      component.addFeaturedImage([{ doc: publicDoc('f1', 'top.jpg') }]);
      component.myForm.patchValue({ featuredImageAlt: ' Top ', featuredImageCaption: ' ', featuredImageCredit: ' BC Gov ' });
      component.save('draft');
      expect(sentBody(recentActivityService.add).featuredImage).toEqual({ document: 'f1', alt: 'Top', caption: undefined, credit: 'BC Gov' });
    });

    it('adds picked photos as rows in the order given', () => {
      expect(photoIds(withPhotos('i1', 'i2'))).toEqual(['i1', 'i2']);
    });

    it('adds no more than five photos', () => {
      expect(photoIds(withPhotos('i1', 'i2', 'i3', 'i4', 'i5', 'i6'))).toEqual(['i1', 'i2', 'i3', 'i4', 'i5']);
    });

    it('moves a photo down one place, taking its alt text with it', () => {
      const component = withPhotos('i1', 'i2', 'i3');
      component.images.at(0).patchValue({ alt: 'Dam' });
      component.moveImage({ index: 0, step: 1 });
      expect(photoIds(component)).toEqual(['i2', 'i1', 'i3']);
      expect(component.photoRows[1].alt.value).toBe('Dam');
    });

    it('moves a photo up one place', () => {
      const component = withPhotos('i1', 'i2', 'i3');
      component.moveImage({ index: 2, step: -1 });
      expect(photoIds(component)).toEqual(['i1', 'i3', 'i2']);
    });

    it('removes only the photo asked for', () => {
      const component = withPhotos('i1', 'i2', 'i3');
      component.removeImage(1);
      expect(photoIds(component)).toEqual(['i1', 'i3']);
    });

    describe('images the public cannot see', () => {
      function renderNews(projectDocs: any[] = []): AddEditActivityComponent {
        const component = render(null);
        demiApi.list.and.returnValue(docs(projectDocs));
        fillNews(component);
        return component;
      }

      it('turns Publish off and names a picked photo that is not public', () => {
        const component = renderNews();
        component.addPhotos([{ doc: privateDoc('i1', 'Site plan.jpg') }]);
        component.images.at(0).patchValue({ alt: 'Plan' });
        expect(footerButton('Publish').disabled).toBeTrue();
        expect(query('#publishBlocked').textContent).toContain('Site plan.jpg is not public');
      });

      it('turns Publish off and names a picked attachment that is not public', () => {
        const component = renderNews([privateDoc('d2', 'Report.pdf')]);
        component.myForm.patchValue({ attachments: ['d2'] });
        expect(footerButton('Publish').disabled).toBeTrue();
        expect(query('#publishBlocked').textContent).toContain('Report.pdf is not public');
      });

      describe('an image in the virus scan', () => {
        let scan: Subject<DemiUploadStatus>;
        const photosField = () => fixture.debugElement.queryAll(By.directive(UpdateImageFieldComponent))
          .map(field => field.componentInstance as UpdateImageFieldComponent).find(field => field.idPrefix() === 'image')!;

        function uploadPhoto(): AddEditActivityComponent {
          const component = renderNews();
          scan = new Subject();
          documentService.statusOf.and.returnValue(scan);
          documentService.upload.and.returnValue(of({ kind: 'done', document: { id: 'u1', displayName: 'dam.jpg', documentSource: 'UPDATE' } }));
          fixture.detectChanges();
          photosField().onFiles([new File(['x'], 'dam.jpg', { type: 'image/jpeg' })]);
          fixture.detectChanges();
          component.images.at(0).patchValue({ alt: 'Dam' });
          return component;
        }

        it('uploads under the project\'s DEMI id, turns Publish off and leaves Save draft on', () => {
          uploadPhoto();
          expect(documentService.upload.calls.mostRecent().args[1].projectId).toBe('track-p1');
          expect(footerButton('Publish').disabled).toBeTrue();
          expect(footerButton('Save draft').disabled).toBeFalse();
        });

        it('leaves an image the scan blocked out of the saved Update', () => {
          const component = uploadPhoto();
          expect(component.photoRows.map(row => row.document.value)).toEqual(['u1']);

          scan.next({ documentId: 'u1', scanStatus: 'rejected', scanRejectReason: 'malware', scannedAt: null, createdAt: '2026-11-27T00:00:00.000Z' });
          fixture.detectChanges();
          component.save('draft');

          expect(sentBody(recentActivityService.add).images ?? []).toEqual([]);
          expect(footerButton('Publish').disabled).toBeFalse();
        });
      });

      it('leaves Publish on for a public attachment', () => {
        const component = renderNews([publicDoc('d2', 'Report.pdf')]);
        component.myForm.patchValue({ attachments: ['d2'] });
        expect(footerButton('Publish').disabled).toBeFalse();
        expect(query('#publishBlocked')).toBeNull();
      });

      it('offers only public documents as attachments', () => {
        const component = renderNews([publicDoc('d1', 'Plan.pdf'), privateDoc('d2', 'Draft.pdf')]);
        expect(component.attachmentChoices.map(doc => doc._id)).toEqual(['d1']);
      });

      it('keeps a non-public attachment already on the Update on offer, so it can be removed', () => {
        const component = render(null);
        demiApi.list.and.returnValue(docs([privateDoc('d2', 'Draft.pdf')]));
        component.myForm.patchValue({ attachments: ['d2'] });
        fillNews(component);
        expect(component.attachmentChoices.map(doc => doc._id)).toEqual(['d2']);
      });

      it('says the attachments could not be checked when the document search fails', () => {
        const component = render(null);
        demiApi.list.and.returnValue(throwError(() => new Error('search down')));
        fillNews(component);
        component.myForm.patchValue({ attachments: ['d2'] });
        footerButtons();
        expect(query('#attachmentsUnchecked').textContent).toContain('Could not check whether every attachment is public');
      });

      it('says the attachments could not be checked when one is past the loaded documents', () => {
        const component = renderNews([publicDoc('d1', 'Plan.pdf')]);
        component.myForm.patchValue({ attachments: ['d1', 'd9'] });
        expect(component.attachmentsUnchecked).toBeTrue();
      });

      it('has no unchecked note when every attachment is loaded', () => {
        const component = renderNews([publicDoc('d1', 'Plan.pdf')]);
        component.myForm.patchValue({ attachments: ['d1'] });
        footerButtons();
        expect(query('#attachmentsUnchecked')).toBeNull();
      });

      it('still lets a draft with a non-public photo be saved', () => {
        const component = renderNews();
        component.addPhotos([{ doc: privateDoc('i1', 'Site plan.jpg') }]);
        component.images.at(0).patchValue({ alt: 'Plan' });
        expect(footerButton('Save draft').disabled).toBeFalse();
      });
    });

    it('shows a photo the public cannot see from its presigned DEMI URL', () => {
      const component = create(null);
      demiApi.list.and.returnValue(docs([privateDoc('i3', 'plan.jpg')]));
      component.addPhotos([{ doc: privateDoc('i3', 'plan.jpg') }]);
      fillNews(component);

      expect(documentService.downloadUrlNative).toHaveBeenCalledOnceWith('i3');
      expect(component.imageSrcs().get('i3')).toBe('https://files.example/plan.jpg');
    });

    const unread = () => ({ _id: 'u1', documentFileName: 'new.png', documentSource: 'UPDATE', read: [] });

    it('shows a new photo that came back before its local preview from its presigned DEMI URL', () => {
      const component = create(null);
      fillNews(component);
      component.addPhotos([{ doc: unread() }]);
      expect(component.imageSrcs().get('u1')).toBe('https://files.example/plan.jpg');
    });

    it('fetches a presigned URL only for the new photo while a saved image is still being read', () => {
      byIdsReply = new Subject();
      const component = create('a1', { _id: 'a1', type: 'News', project: 'p1', dateAdded: '2026-09-01T00:00:00Z', featuredImage: { document: 'd1', alt: 'Site' } });
      component.addPhotos([{ doc: unread() }]);
      expect(documentService.downloadUrlNative.calls.allArgs()).toEqual([['u1']]);
    });

    it('shows a new featured image that came back before its local preview from its presigned DEMI URL', () => {
      const component = create(null);
      fillNews(component);
      component.addFeaturedImage([{ doc: unread() }]);
      expect(component.imageSrcs().get('u1')).toBe('https://files.example/plan.jpg');
    });

    it('previews public photos from the fetch URL and new uploads from their local copy, caption and credit on one line', () => {
      const component = render(null, null, true);
      TestBed.inject(NgbConfig).animation = false;
      fillNews(component);
      // DEMI gives i3 no presigned URL either, so the preview leaves it out.
      documentService.downloadUrlNative.and.returnValue(of(null));
      component.addPhotos([
        { doc: publicDoc('i1', 'dam.jpg') },
        { doc: unread(), src: 'data:image/png;base64,AA==' },
        { doc: privateDoc('i3', 'plan.jpg') }
      ]);
      component.images.at(0).patchValue({ alt: 'Dam', caption: 'Spillway', credit: 'EAO' });
      component.images.at(1).patchValue({ alt: 'New' });
      footerButton('Preview').click();
      TestBed.inject(ApplicationRef).tick();
      const figures = Array.from(document.querySelectorAll('ngb-modal-window .row figure'));
      expect(figures.map(f => f.querySelector('img')!.getAttribute('src'))).toEqual(['/demi-search/documents/i1/download', 'data:image/png;base64,AA==']);
      expect(figures.map(f => f.querySelector('img')!.getAttribute('alt'))).toEqual(['Dam', 'New']);
      expect(figures.map(f => f.querySelector('figcaption')?.textContent!.trim() ?? null)).toEqual(['Spillway Credit: EAO', null]);
      TestBed.inject(NgbModal).dismissAll();
    });

    it('keeps Schedule off and asks for a future time when the time is cleared', () => {
      const component = render(null);
      fillNews(component);
      chooseScheduleForLater();
      component.myForm.patchValue({ publishDate: { year: 2099, month: 1, day: 2 }, publishTime: null });
      expect(footerButton('Schedule').disabled).toBeTrue();
      expect(fixture.nativeElement.textContent).toContain('Pick a date and time in the future.');
    });

    describe('missing alt text', () => {
      it('says so in the status region when a photo has none, and both save buttons point at it', () => {
        const component = render(null);
        fillNews(component);
        component.addPhotos([{ doc: publicDoc('i1', 'dam.jpg') }]);
        expect(footerButton('Save draft').getAttribute('aria-describedby')).toBe('altNeeded');
        expect(footerButton('Publish').getAttribute('aria-describedby')).toBe('altNeeded');
        expect(statusMessage()).toBe('Add alt text to every image before you save.');
      });

      it('says so when the featured image has none', () => {
        const component = render(null);
        fillNews(component);
        component.addFeaturedImage([{ doc: publicDoc('f1', 'top.jpg') }]);
        fixture.detectChanges();
        expect(statusMessage()).toBe('Add alt text to every image before you save.');
      });

      it('drops the message and the button link once every image has alt text', () => {
        const component = render(null);
        fillNews(component);
        component.addPhotos([{ doc: publicDoc('i1', 'dam.jpg') }]);
        component.images.at(0).patchValue({ alt: 'Dam' });
        expect(footerButton('Publish').getAttribute('aria-describedby')).toBeNull();
        expect(statusMessage()).toBe('');
      });
    });
  });

  describe('project document search', () => {
    const found = (id: string) => docs([{ _id: id, documentFileName: `${id}.pdf` }]);

    it('loads documents from DEMI, which refuses a sorted list of more than 500 rows', () => {
      const component = create(null);
      demiApi.list.and.callFake(((_kind: string, params: any) => params.sort && params.pageSize > 500
        ? throwError(() => new HttpErrorResponse({ status: 400, error: { error: 'pageSize takes at most 500 on this list' } }))
        : found('d1')) as any);
      fillNews(component);
      expect(component.documentsFailed).toBeFalse();
      expect(component.documents.map(doc => doc._id)).toEqual(['d1']);
      // Unsorted, DEMI would serve up to 1000 rows in id order, which cuts the newest documents of a big project.
      expect(demiApi.list.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ sort: '-datePosted' }));
    });

    it('clears the load error as soon as a new project search starts', () => {
      const component = create(null);
      demiApi.list.and.returnValue(throwError(() => new Error('search down')));
      fillNews(component);
      expect(component.documentsFailed).toBeTrue();
      demiApi.list.and.returnValue(new Subject<any>());
      component.myForm.patchValue({ project: 'p2' });
      component.updateProject();
      expect(component.documentsFailed).toBeFalse();
    });

    it('keeps the documents of the latest project when an older search answers late', () => {
      const component = create(null);
      const late = new Subject<any>();
      demiApi.list.and.callFake(((_kind: string, params: any) =>
        params.filters.project === 'track-p1' ? late : found('p2doc')) as any);
      fillNews(component);
      component.myForm.patchValue({ project: 'p2' });
      component.updateProject();
      late.next({ rows: [{ _id: 'p1doc', documentFileName: 'p1doc.pdf' }] });
      late.complete();
      expect(component.documents.map(doc => doc._id)).toEqual(['p2doc']);
    });

    it('does not search again or reload the location when a type change keeps the project and source', () => {
      const component = create(null);
      fillNews(component);
      const projectService = TestBed.inject(ProjectService) as jasmine.SpyObj<ProjectService>;
      demiApi.list.calls.reset();
      projectService.getNative.calls.reset();
      component.myForm.patchValue({ type: 'Public Comment Period' });
      component.updateType(true);
      expect(demiApi.list).not.toHaveBeenCalled();
      expect(projectService.getNative).not.toHaveBeenCalled();
    });

    it('searches again when a type change switches the document source', () => {
      const component = create(null);
      fillNews(component);
      demiApi.list.calls.reset();
      component.myForm.patchValue({ type: 'Project Notification News' });
      component.updateType(true);
      expect(searchedSources()).toEqual(['PROJECT-NOTIFICATION']);
    });
  });
  describe('DEMI reads', () => {
    const pcpRow = { _id: 'a1', type: 'Public Comment Period', project: 'p9', pcp: 'c1', dateAdded: '2026-09-01T00:00:00Z' };

    it('saves to the loaded row\'s DEMI id, not the route id', () => {
      const component = create('a1', { ...pcpRow, id: 'demi-a1' }, [{ id: 'c1', eagleId: 'c1' }]);
      expect(recentActivityService.getNative).toHaveBeenCalledWith('a1');
      component.save('draft');
      expect(sentBody(recentActivityService.save).id).toBe('demi-a1');
    });

    it('leaves projectId out of an edit that keeps the parent, so a parent DEMI lacks cannot refuse it', () => {
      const component = create('a1', pcpRow, [{ id: 'c1', eagleId: 'c1' }]);
      component.save('draft');
      // The service leaves undefined keys off the wire.
      expect(sentBody(recentActivityService.save).projectId).toBeUndefined();
    });

    it('sends the new parent\'s Eagle id when an edit moves the Update', () => {
      const component = create('a1', { _id: 'a1', type: 'News', project: 'p1', category: 'Engagement', headline: 'H', content: '<p>B</p>' });
      component.myForm.patchValue({ project: 'p2' });
      component.save('draft');
      expect(sentBody(recentActivityService.save).projectId).toBe('p2');
    });

    it('shows Date Added as text on edit and sends no dateAdded, which DEMI stamps itself', () => {
      const component = render('a1', { _id: 'a1', type: 'News', project: 'p1', category: 'Engagement', headline: 'H', content: '<p>B</p>',
        dateAdded: '2026-09-01T12:00:00Z' });
      expect(query('#dateAdded').textContent.trim()).toBe('2026-09-01');
      expect(query('input[name=dateAdded]')).toBeNull();
      expect(component.myForm.valid).toBeTrue();
      component.save('draft');
      expect('dateAdded' in sentBody(recentActivityService.save)).toBeFalse();
    });

    it('sends DEMI document ids for images and attachments, not Eagle ids', () => {
      const native = (id: string, name: string) =>
        legacyDocumentRow({ id, eagleId: `eagle-${id}`, displayName: name, documentFileName: name, documentSource: 'PROJECT', isPublished: true });
      const component = render(null);
      demiApi.list.and.returnValue(docs([native('demi-d2', 'Report.pdf')]));
      fillNews(component);
      component.addFeaturedImage([{ doc: native('demi-f1', 'top.jpg') }]);
      component.addPhotos([{ doc: native('demi-i1', 'site.jpg') }]);
      component.myForm.patchValue({ featuredImageAlt: 'Top' });
      component.images.at(0).patchValue({ alt: 'Site' });
      fixture.detectChanges();
      const picker = fixture.debugElement.query(By.directive(NgSelectComponent)).componentInstance as NgSelectComponent;
      picker.select(picker.itemsList.items[0]);
      component.save('draft');
      const body = sentBody(recentActivityService.add);
      expect(body.featuredImage.document).toBe('demi-f1');
      expect(body.images[0].document).toBe('demi-i1');
      expect(body.attachments).toEqual(['demi-d2']);
    });

    it('lists comment periods by the DEMI project id, resolving a project missing from the list by its Eagle id', () => {
      create('a1', pcpRow, [{ id: 'c1', eagleId: 'c1' }]);
      const projectService = TestBed.inject(ProjectService) as jasmine.SpyObj<ProjectService>;
      expect(projectService.getNative).toHaveBeenCalledWith('p9');
      expect(commentPeriodService.listByProject.calls.mostRecent().args[0]).toBe('track-p9');
    });

    it('offers every comment period and keeps a stored Eagle-id pcp selected under its DEMI id', () => {
      const component = create('a1', pcpRow, [{ id: 'engage-1' }, { id: 'demi-c1', eagleId: 'c1' }]);
      expect(component.periods.map(period => period.id)).toEqual(['engage-1', 'demi-c1']);
      expect(component.myForm.get('pcp')!.value).toBe('demi-c1');
    });

    it('sends the comment period\'s DEMI id as pcp on a new Update', () => {
      const component = create(null, null, [{ id: 'demi-c1', eagleId: 'c1' }]);
      fixture.detectChanges();
      component.myForm.patchValue({ type: 'Public Comment Period', category: 'Engagement', headline: 'H', content: '<p>B</p>' });
      component.updateType();
      component.myForm.patchValue({ project: 'p1' });
      component.updateProject();
      fixture.detectChanges();
      const select = query('select[formControlName="pcp"]') as HTMLSelectElement;
      select.value = select.options[select.options.length - 1].value;
      select.dispatchEvent(new Event('change'));
      component.save('draft');
      expect(sentBody(recentActivityService.add).pcp).toBe('demi-c1');
    });

    it('resends a stored Eagle document id as the document\'s DEMI id', () => {
      listedDocs = [{
        id: 'demi-d2', eagleId: 'eagle-d2', displayName: 'Report.pdf', documentFileName: 'Report.pdf', documentSource: 'PROJECT', isPublished: true
      }];
      const component = create('a1', { _id: 'a1', type: 'News', project: 'p1', category: 'Engagement', headline: 'H', content: '<p>B</p>',
        attachments: ['eagle-d2'] });
      component.save('draft');
      expect(sentBody(recentActivityService.save).attachments).toEqual(['demi-d2']);
    });

    it('searches project documents by the DEMI project id', () => {
      const component = create(null);
      fillNews(component);
      expect(documentSearches().map(filters => filters.project)).toEqual(['track-p1']);
    });

    it('searches project notification documents by the notification id', () => {
      create('a1', { _id: 'a1', type: 'Project Notification News', project: 'pn1', dateAdded: '2026-09-01T00:00:00Z' });
      expect(documentSearches().map(filters => filters.project)).toEqual(['pn1']);
    });

    it('offers project notifications from DEMI under their Eagle id', () => {
      const component = create(null);
      demiApi.list.and.returnValue(docs([{ id: 'pn1', name: 'Altares' }]));
      // create() ran ngOnInit against an empty stub; load again with the row.
      component.ngOnInit();
      expect(demiApi.list).toHaveBeenCalledWith('notifications', { pageSize: 1000, sort: 'name' });
      expect(component.projectNotifications).toEqual([{ _id: 'pn1', name: 'Altares' }]);
    });

    it('fills the project location from the DEMI project', () => {
      const component = create('a1', pcpRow);
      expect(component.myForm.get('projectLocation')!.value).toBe('Kamloops');
    });

    it('leaves the C&E flag out of an edit, so the stored value stays', () => {
      const component = create('a1', pcpRow, [{ id: 'c1', eagleId: 'c1' }]);
      component.myForm.patchValue({ complianceAndEnforcement: true });
      component.save('draft');
      expect('complianceAndEnforcement' in sentBody(recentActivityService.save)).toBeFalse();
    });
  });
});
