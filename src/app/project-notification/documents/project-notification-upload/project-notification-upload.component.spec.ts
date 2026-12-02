import { TestBed } from '@angular/core/testing';
import { ChangeDetectorRef, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { of, Subject, throwError } from 'rxjs';
import { DemiUploadEvent } from 'src/app/models/demi/document';
import { ProjectNotificationUploadComponent } from './project-notification-upload.component';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService, UPLOAD_TOO_LARGE } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { Document } from 'src/app/models/document';

describe('ProjectNotificationUploadComponent', () => {
  let toast: jasmine.SpyObj<ToastService>;
  let documents: jasmine.SpyObj<DocumentService>;

  beforeEach(async () => {
    const configService = jasmine.createSpyObj('ConfigService', ['ensureListsLoaded']);
    Object.defineProperty(configService, 'listsSignal', { value: signal([
      { name: 'Proponent/Certificate Holder', legislation: 2018, id: 'author-1' },
      { name: 'Project Notification', legislation: 2018, id: 'milestone-1' },
      { name: 'Project Designation', legislation: 2018, id: 'phase-1' }
    ]) });
    // A DEMI-created notification that sync-out gave an Eagle id: the two ids differ.
    const project = {
      _id: '6a3c4c034e547e4250daf03b', demiId: '0b0f3c9e-5d0a-4a8e-9a43-0c1d2e3f4a5b', name: 'Test Notification', docTotal: 0
    };
    toast = jasmine.createSpyObj('ToastService', ['error', 'success', 'warning']);
    documents = jasmine.createSpyObj('DocumentService', ['upload']);
    documents.upload.and.returnValue(of({ kind: 'done', document: { id: 'demi-doc-1', documentSource: 'PROJECT-NOTIFICATION' } }));

    await TestBed.configureTestingModule({
      imports: [ProjectNotificationUploadComponent],
      providers: [
        provideRouter([]),
        { provide: ConfigService, useValue: configService },
        { provide: StorageService, useValue: { currentProjectData: project, state: { currentProject: project } } },
        { provide: DocumentService, useValue: documents },
        { provide: ToastService, useValue: toast },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['debug', 'error']) }
      ]
    }).compileComponents();
  });

  it('renders the file picker browse button', () => {
    const fixture = TestBed.createComponent(ProjectNotificationUploadComponent);
    fixture.detectChanges();

    const browse: HTMLButtonElement = fixture.nativeElement.querySelector('app-file-upload button.browse');
    expect(browse).not.toBeNull();
    expect(browse.type).toBe('button');
    expect(browse.textContent).toContain('browse');
  });

  // One picked file and a filled form, so the Upload button is enabled.
  function createWithFile() {
    const fixture = TestBed.createComponent(ProjectNotificationUploadComponent);
    const file = new File(['x'], 'letter.pdf');
    fixture.componentInstance.documents = [{ documentFileName: 'letter.pdf', upfile: file } as Document];
    fixture.detectChanges();
    // The template marks these required; OnPush needs a mark to show the change.
    fixture.componentInstance.myForm.patchValue({ type: 'doctype-1', author: 'Proponent', date: { year: 2026, month: 11, day: 4 } });
    fixture.componentRef.injector.get(ChangeDetectorRef).markForCheck();
    fixture.detectChanges();
    const upload = Array.from(fixture.nativeElement.querySelectorAll('button[type="submit"]') as NodeListOf<HTMLButtonElement>)
      .find(button => button.textContent.trim() === 'Upload');
    return { fixture, upload, file };
  }

  it('sends each file to intake with the notification fields, under the notification DEMI id', () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-11-05T17:00:00.000Z'));
    const { upload, file } = createWithFile();

    upload.click();
    jasmine.clock().uninstall();

    expect(documents.upload).toHaveBeenCalledOnceWith(file, {
      projectId: '0b0f3c9e-5d0a-4a8e-9a43-0c1d2e3f4a5b',
      publishOnRelease: false,
      fields: {
        documentFileName: 'letter.pdf',
        documentSource: 'PROJECT-NOTIFICATION',
        displayName: 'letter.pdf',
        dateUploaded: '2026-11-05T17:00:00.000Z',
        datePosted: new Date(2026, 10, 4).toISOString(),
        milestoneId: 'milestone-1',
        typeId: 'doctype-1',
        description: 'Project Notification Document',
        documentAuthorTypeId: null,
        documentAuthor: 'author-1',
        projectPhaseId: 'phase-1',
        legislation: 2018
      }
    });
  });

  it('does not publish an Upload after a failed upload and publish', () => {
    const { fixture, upload } = createWithFile();
    const published = () => documents.upload.calls.allArgs().map(([, request]) => request.publishOnRelease);
    documents.upload.and.returnValue(throwError(() => new Error('intake unavailable')));

    fixture.componentInstance.uploadAndPublish();
    expect(published()).toEqual([true]);

    documents.upload.calls.reset();
    upload.click();
    expect(published()).toEqual([false]);
  });

  it('disables the Upload button while an upload runs and enables it when it fails', () => {
    const { fixture, upload } = createWithFile();
    const intake = new Subject<DemiUploadEvent>();
    documents.upload.and.returnValue(intake);

    upload.click();
    fixture.detectChanges();
    expect(upload.disabled).toBeTrue();

    intake.error(new Error('intake unavailable'));
    fixture.detectChanges();
    expect(upload.disabled).toBeFalse();
  });

  it('refuses a file over 2 GB before any upload', () => {
    const fixture = TestBed.createComponent(ProjectNotificationUploadComponent);
    fixture.detectChanges();
    const huge = new File(['x'], 'huge.mp4');
    Object.defineProperty(huge, 'size', { value: 2049 * 1024 ** 2 });

    fixture.componentInstance.addDocuments([huge]);
    fixture.componentInstance.uploadDocuments();

    expect(toast.error).toHaveBeenCalledWith(`huge.mp4: ${UPLOAD_TOO_LARGE}`);
    expect(documents.upload).not.toHaveBeenCalled();
  });
});
