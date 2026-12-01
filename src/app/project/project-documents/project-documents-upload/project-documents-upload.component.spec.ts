import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { DemiUploadEvent } from 'src/app/models/demi/document';
import { ProjectDocumentsUploadComponent } from './project-documents-upload.component';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService, UPLOAD_TOO_LARGE } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';

describe('ProjectDocumentsUploadComponent', () => {
  let documents: jasmine.SpyObj<DocumentService>;
  let toast: jasmine.SpyObj<ToastService>;

  beforeEach(async () => {
    const configService = jasmine.createSpyObj('ConfigService', ['ensureListsLoaded']);
    Object.defineProperty(configService, 'listsSignal', { value: signal([]) });
    documents = jasmine.createSpyObj('DocumentService', ['upload']);
    documents.upload.and.returnValue(of({ kind: 'done', document: { id: 'demi-doc-1', documentSource: 'PROJECT' } }));
    toast = jasmine.createSpyObj('ToastService', ['error', 'success']);

    await TestBed.configureTestingModule({
      imports: [ProjectDocumentsUploadComponent],
      providers: [
        provideRouter([]),
        { provide: ConfigService, useValue: configService },
        {
          provide: StorageService,
          useValue: { currentProjectData: { _id: '5c3f7b9e8b7a2b0024a5e1d2', demiId: '1234', name: 'Test Project' }, state: {} }
        },
        { provide: DocumentService, useValue: documents },
        { provide: ToastService, useValue: toast },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['debug', 'error']) }
      ]
    }).compileComponents();
  });

  function create() {
    const fixture = TestBed.createComponent(ProjectDocumentsUploadComponent);
    fixture.detectChanges();
    return fixture;
  }

  function fileOf(name: string, megabytes = 0): File {
    const file = new File(['x'], name);
    Object.defineProperty(file, 'size', { value: megabytes * 1024 ** 2 });
    return file;
  }

  // Two picked files and the required selects filled, so both upload buttons are enabled.
  function createReady() {
    const fixture = create();
    fixture.componentInstance.addDocuments([fileOf('a.pdf'), fileOf('b.pdf')]);
    fixture.componentInstance.myForm.patchValue({
      doctypesel: 'type-1', authorsel: 'author-1', labelsel: 'milestone-1', projectphasesel: 'phase-1'
    });
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();
    return fixture;
  }

  function button(fixture: ComponentFixture<ProjectDocumentsUploadComponent>, text: string): HTMLButtonElement | undefined {
    return Array.from(fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(each => each.textContent.trim() === text);
  }

  it('renders the file picker browse button', () => {
    const fixture = create();

    const browse: HTMLButtonElement = fixture.nativeElement.querySelector('app-file-upload button.browse');
    expect(browse).not.toBeNull();
    expect(browse.type).toBe('button');
    expect(browse.textContent).toContain('browse');
  });

  it('sends one intake upload per file with every form field, under the DEMI project id', () => {
    const fixture = create();
    const component = fixture.componentInstance;
    const file = fileOf('report.pdf');
    component.addDocuments([file]);
    // Typed, as staff do: validateChars reads the form value, which a programmatic set has not updated yet.
    const name: HTMLTextAreaElement = fixture.nativeElement.querySelector('textarea[name="displayName"]');
    name.value = 'Annual report';
    name.dispatchEvent(new Event('input'));
    component.myForm.patchValue({
      doctypesel: 'type-1',
      authorsel: 'author-1',
      labelsel: 'milestone-1',
      projectphasesel: 'phase-1',
      description: 'Year one',
      datePosted: { year: 2026, month: 11, day: 4 },
      dateUploaded: { year: 2026, month: 11, day: 3 }
    });
    component.legislationYear = '2002';

    component.uploadDocuments();

    expect(documents.upload).toHaveBeenCalledOnceWith(file, {
      projectId: '1234',
      publishOnRelease: false,
      fields: {
        documentFileName: 'report.pdf',
        documentSource: 'PROJECT',
        displayName: 'Annual report',
        milestoneId: 'milestone-1',
        dateUploaded: new Date(2026, 10, 3).toISOString(),
        datePosted: new Date(2026, 10, 4).toISOString(),
        typeId: 'type-1',
        description: 'Year one',
        documentAuthorTypeId: 'author-1',
        projectPhaseId: 'phase-1',
        legislation: 2002
      }
    });
  });

  it('publishes on release from Upload & Publish only, and a later Upload after it failed does not', () => {
    const fixture = createReady();
    const published = () => documents.upload.calls.allArgs().map(([, request]) => request.publishOnRelease);
    documents.upload.and.returnValue(throwError(() => new Error('intake unavailable')));

    button(fixture, 'Upload & Publish').click();
    expect(published()).toEqual([true, true]);

    documents.upload.calls.reset();
    button(fixture, 'Upload').click();
    expect(published()).toEqual([false, false]);
  });

  it('hides both upload buttons while an upload runs and brings them back when it fails', () => {
    const fixture = createReady();
    const intake = new Subject<DemiUploadEvent>();
    documents.upload.and.returnValue(intake);

    button(fixture, 'Upload').click();
    fixture.detectChanges();
    expect(button(fixture, 'Upload')).toBeUndefined();
    expect(button(fixture, 'Upload & Publish')).toBeUndefined();

    intake.error(new Error('intake unavailable'));
    fixture.detectChanges();
    expect(button(fixture, 'Upload').disabled).toBeFalse();
    expect(button(fixture, 'Upload & Publish').disabled).toBeFalse();
  });

  it('refuses a file over 2 GB before any upload and keeps the other files', () => {
    const component = create().componentInstance;
    const small = fileOf('small.pdf', 1);
    component.addDocuments([fileOf('huge.mp4', 2049), small]);

    component.uploadDocuments();

    expect(toast.error).toHaveBeenCalledWith(`huge.mp4: ${UPLOAD_TOO_LARGE}`);
    expect(documents.upload.calls.allArgs().map(([file]) => file)).toEqual([small]);
  });
});
