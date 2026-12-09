import { Component, forwardRef, input, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ControlValueAccessor, NG_VALUE_ACCESSOR } from '@angular/forms';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { EditorModule } from '@tinymce/tinymce-angular';
import { of, throwError } from 'rxjs';
import { AddEditCommentPeriodComponent } from './add-edit-comment-period.component';
import { CommentPeriod } from 'src/app/models/commentPeriod';
import { CommentPeriodService } from 'src/app/services/commentperiod.service';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { toLegacyCommentPeriod } from '../comment-period-legacy';
import { nativeCommentPeriod } from 'src/app/models/demi/comment-period.fixture';

// Real TinyMCE boots an editor per field and fetches plugins; the form only needs a value accessor here.
@Component({
  selector: 'editor',
  template: '',
  providers: [{ provide: NG_VALUE_ACCESSOR, useExisting: forwardRef(() => EditorStubComponent), multi: true }]
})
class EditorStubComponent implements ControlValueAccessor {
  init = input<object>();
  onKeyUp = output<void>();
  writeValue(): void {}
  registerOnChange(): void {}
  registerOnTouched(): void {}
}

describe('AddEditCommentPeriodComponent', () => {
  let commentPeriodService: jasmine.SpyObj<CommentPeriodService>;
  let documentService: jasmine.SpyObj<DocumentService>;
  let storage: { state: any };

  function create(
    params: Record<string, string>, path: string, project: object, period?: CommentPeriod, lists: object[] = []
  ): ComponentFixture<AddEditCommentPeriodComponent> {
    commentPeriodService = jasmine.createSpyObj('CommentPeriodService', ['save', 'add']);
    commentPeriodService.save.and.returnValue(of(nativeCommentPeriod()));
    commentPeriodService.add.and.returnValue(of(nativeCommentPeriod()));
    documentService = jasmine.createSpyObj('DocumentService', ['byIdsNative']);
    documentService.byIdsNative.and.returnValue(of([
      { id: '5c0a6c1b2e3f4a5b6c7d8e01', eagleId: '5c0a6c1b2e3f4a5b6c7d8e01', projectId: 'track-1', displayName: 'Notice', documentFileName: 'notice.pdf' }
    ]));
    storage = { state: {} };

    TestBed.configureTestingModule({
      imports: [AddEditCommentPeriodComponent],
      providers: [
        // First, so the ActivatedRoute stub below wins over the router's own.
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { paramMap: convertToParamMap(params) },
            url: of([{ path }])
          }
        },
        { provide: CommentPeriodService, useValue: commentPeriodService },
        { provide: ConfigService, useValue: { lists } },
        { provide: DocumentService, useValue: documentService },
        { provide: StorageService, useValue: storage },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['success', 'error']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['warn', 'error', 'info', 'debug']) }
      ]
    });
    TestBed.overrideComponent(AddEditCommentPeriodComponent, { remove: { imports: [EditorModule] }, add: { imports: [EditorStubComponent] } });
    spyOn(TestBed.inject(Router), 'navigate');
    const fixture = TestBed.createComponent(AddEditCommentPeriodComponent);
    fixture.componentRef.setInput('project', project);
    fixture.componentRef.setInput('commentPeriod', period);
    return fixture;
  }

  // Form-logic specs call ngOnInit by hand and skip rendering.
  function open(
    params: Record<string, string>, path: string, project: object, period?: CommentPeriod, lists: object[] = []
  ): AddEditCommentPeriodComponent {
    const fixture = create(params, path, project, period, lists);
    fixture.componentInstance.ngOnInit();
    return fixture.componentInstance;
  }

  const EDIT_PARAMS = { projId: 'p1', commentPeriodId: 'cp1' };
  const EDIT_PROJECT = { _id: 'p1', name: 'Site C', legislationYear: 2018 };

  function openForEdit(period: CommentPeriod): AddEditCommentPeriodComponent {
    return open(EDIT_PARAMS, 'edit', EDIT_PROJECT, period);
  }

  function renderForEdit(period: CommentPeriod): HTMLElement {
    const fixture = create(EDIT_PARAMS, 'edit', EDIT_PROJECT, period);
    fixture.detectChanges();
    return fixture.nativeElement;
  }

  function submitNew(component: AddEditCommentPeriodComponent) {
    component.commentPeriodForm.patchValue({
      startDate: { year: 2026, month: 3, day: 1 }, endDate: { year: 2026, month: 4, day: 1 }, infoForCommentText: 'Application'
    });
    component.onSubmit();
  }

  it('offers a 1996 project the 2002 milestones', () => {
    const lists = [
      { _id: 'm02', type: 'label', legislation: 2002 },
      { _id: 'm18', type: 'label', legislation: 2018 }
    ];
    const component = open({ projId: 'p1' }, 'add', { _id: 'p1', legislationYear: 1996 }, undefined, lists);

    expect(component.milestones.map(milestone => milestone._id)).toEqual(['m02']);
  });

  it('add under /p POSTs projectId = project demiId and returns to the route parent', () => {
    // A DEMI-minted project has no Eagle _id; the route carries its DEMI id.
    const component = open({ projId: 'demi-p1' }, 'add', { _id: null, demiId: 'demi-p1', name: 'Site C' });

    submitNew(component);

    expect(commentPeriodService.add).toHaveBeenCalledOnceWith(jasmine.any(Object), 'demi-p1');
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/p', 'demi-p1', 'comment-periods']);
  });

  it('add under /pn POSTs projectId = notification demiId', () => {
    const notification = { _id: '5f0a6c1b2e3f4a5b6c7d8e01', demiId: '7c1d2e3f-0a1b-4c5d-8e9f-0a1b2c3d4e5f', name: 'Notice' };
    const component = open({ notificationProjectId: notification._id }, 'add', notification);

    submitNew(component);

    expect(commentPeriodService.add).toHaveBeenCalledOnceWith(jasmine.any(Object), notification.demiId);
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/pn', notification._id, 'comment-periods']);
  });

  it('stays on the form when the add is refused', () => {
    const component = open({ projId: 'p1' }, 'add', { _id: 'p1', demiId: 'demi-p1', name: 'Site C' });
    commentPeriodService.add.and.returnValue(throwError(() => new Error('refused')));

    submitNew(component);

    expect(component.loading).toBeFalse();
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  });

  it('keeps a legacy public period published when it is saved unchanged', () => {
    const component = openForEdit(new CommentPeriod({
      _id: 'cp1',
      dateStarted: '2026-01-05T17:00:00Z',
      dateCompleted: '2026-02-05T17:00:00Z',
      instructions: '<h4>Comment Period on the Application for Site C Project.</h4> Details',
      read: ['public', 'staff', 'sysadmin'],
      isPublished: null
    }));

    component.onSubmit();

    // No published state to set: the form showed the legacy period as published.
    expect(commentPeriodService.save.calls.mostRecent().args[1]).toBeUndefined();
  });

  describe('published state on save', () => {
    function editStaffPeriod(isPublished: boolean) {
      const period = toLegacyCommentPeriod(nativeCommentPeriod({ isPublished }), ['sysadmin']);
      return { period, component: openForEdit(period) };
    }

    it('asks to publish when the form turns a hidden period published', () => {
      const { period, component } = editStaffPeriod(false);
      component.commentPeriodForm.patchValue({ publishedStateSel: 'published' });

      component.onSubmit();

      expect(commentPeriodService.save).toHaveBeenCalledOnceWith(jasmine.objectContaining({ demiId: period.demiId }), true);
    });

    it('asks to un-publish when the form hides a published period', () => {
      const { component } = editStaffPeriod(true);
      component.commentPeriodForm.patchValue({ publishedStateSel: 'unpublished' });

      component.onSubmit();

      expect(commentPeriodService.save.calls.mostRecent().args[1]).toBeFalse();
    });

    it('copies the saved form values onto the loaded period', () => {
      const { period, component } = editStaffPeriod(false);
      component.commentPeriodForm.patchValue({ commentTipText: 'New tip' });

      component.onSubmit();

      expect(period.commentTip).toBe('New tip');
    });

    it('keeps the saved fields but not the published state when only publishing is refused', () => {
      const { period, component } = editStaffPeriod(false);
      commentPeriodService.save.and.returnValue(throwError(() => Object.assign(new Error('refused'), { saved: true })));
      component.commentPeriodForm.patchValue({ publishedStateSel: 'published', commentTipText: 'New tip' });

      component.onSubmit();

      expect(period.commentTip).toBe('New tip');
      expect(period.isPublished).toBeFalse();
    });

    it('leaves the loaded period unchanged when the save is refused', () => {
      const { period, component } = editStaffPeriod(false);
      commentPeriodService.save.and.returnValue(throwError(() => new Error('refused')));
      component.commentPeriodForm.patchValue({ publishedStateSel: 'published', commentTipText: 'New tip' });

      component.onSubmit();

      expect(period.isPublished).toBeFalse();
      expect(period.commentTip).not.toBe('New tip');
      expect(component.loading).toBeFalse();
    });
  });

  describe('open houses', () => {
    const DATE = { year: 2026, month: 3, day: 10 };

    function openWithRow(row: { description: string | null; eventDate: unknown }) {
      const component = open({ projId: 'p1' }, 'add', { _id: 'p1', demiId: 'demi-p1', name: 'Site C' });
      component.commentPeriodForm.get('openHouses').setValue([row]);
      return component;
    }

    for (const [label, row] of [
      ['a blank description', { description: '   ', eventDate: DATE }],
      ['no date', { description: 'Town hall', eventDate: null }],
      ['a date that does not parse', { description: 'Town hall', eventDate: '31/02/20x6' }]
    ] as const) {
      it(`stops the submit and sends nothing for a row with ${label}`, () => {
        const component = openWithRow(row);

        submitNew(component);

        expect(TestBed.inject(ToastService).error).toHaveBeenCalledWith('Each open house needs a description and a valid event date.');
        expect(commentPeriodService.add).not.toHaveBeenCalled();
        expect(component.loading).toBeFalse();
      });
    }

    it('drops a row left blank', () => {
      submitNew(openWithRow({ description: '', eventDate: null }));

      expect(commentPeriodService.add.calls.mostRecent().args[0].openHouses).toEqual([]);
    });

    it('lets the last row be removed', () => {
      const component = openWithRow({ description: '', eventDate: null });

      component.removeOpenHouseRow(0);

      expect(component.commentPeriodForm.get('openHouses').value).toEqual([]);
    });
  });

  it('sends a read-only period back to its details page without opening the form', () => {
    const period = toLegacyCommentPeriod(nativeCommentPeriod({ sourceSystem: 'engage' }), ['sysadmin']);
    const component = openForEdit(period);

    expect(TestBed.inject(ToastService).error).toHaveBeenCalledWith('This comment period cannot be edited here.');
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/p', 'p1', 'cp', period._id]);
    expect(component.commentPeriodForm).toBeUndefined();
    expect(commentPeriodService.save).not.toHaveBeenCalled();
  });

  it('renders only the breadcrumb for a read-only period while it redirects', () => {
    const period = toLegacyCommentPeriod(nativeCommentPeriod({ sourceSystem: 'engage' }), ['sysadmin']);

    const page = renderForEdit(period);

    expect(page.querySelector('nav[aria-label="breadcrumb"]')).not.toBeNull();
    expect(page.querySelector('form')).toBeNull();
  });

  it('renders the edit form with the period values', () => {
    const period = toLegacyCommentPeriod(nativeCommentPeriod({
      instructions: '<h4>Comment Period on the Application for Site C Project.</h4> Details', isPublished: true
    }), ['sysadmin']);

    const page = renderForEdit(period);

    expect(page.querySelector<HTMLSelectElement>('#publishedState').value).toBe('published');
    expect(page.querySelector<HTMLTextAreaElement>('#infoForComment').value).toBe('Application');
  });

  it('reads the related documents from DEMI by id as rows keyed on the Eagle id', () => {
    openForEdit(new CommentPeriod({ _id: 'cp1', relatedDocuments: ['5c0a6c1b2e3f4a5b6c7d8e01'], read: ['staff'] }));

    expect(documentService.byIdsNative).toHaveBeenCalledWith(['5c0a6c1b2e3f4a5b6c7d8e01']);
    const [doc] = storage.state.selectedDocumentsForCP.data;
    expect(doc._id).toBe('5c0a6c1b2e3f4a5b6c7d8e01');
    expect(doc.documentFileName).toBe('notice.pdf');
  });
});
