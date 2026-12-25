import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { NgbModal, NgbModalRef } from '@ng-bootstrap/ng-bootstrap';
import { EMPTY, of, throwError, timer } from 'rxjs';
import { map, tap } from 'rxjs/operators';

import { ProjectNotificationDetailComponent } from './project-notification-detail.component';
import { ConfirmComponent } from 'src/app/confirm/confirm.component';
import { DemiPendingUpload } from 'src/app/models/demi/document';
import { DemiNotification, LegacyNotification } from 'src/app/models/demi/notification';
import { DocumentService, UPLOAD_POLL_MS } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { NotificationProjectService } from 'src/app/services/notification-project.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';

const NOTIFICATION = { _id: 'pn-eagle-1', demiId: 'pn-demi-1', name: 'Lynn Valley Coal Mine PN', centroid: [], read: ['staff'] } as LegacyNotification;
const ROW = { id: 'pn-demi-1', eagleId: 'pn-eagle-1', name: 'Lynn Valley Coal Mine PN', centroid: [] } as DemiNotification;

// Native rows from DEMI: one with an Eagle record, one with none.
const LINKED = { id: 'demi-doc-1', eagleId: 'eagle-doc-1', projectEagleId: 'pn-eagle-1', displayName: 'Letter' };
const UNLINKED = { id: 'demi-doc-2', displayName: 'No Eagle record' };
const SCANNING = { id: 'upload-1', displayName: 'Map', scanStatus: 'pending', documentSource: 'PROJECT-NOTIFICATION' } as DemiPendingUpload;

describe('ProjectNotificationDetailComponent', () => {
  let fixture: ComponentFixture<ProjectNotificationDetailComponent>;
  let component: ProjectNotificationDetailComponent;
  let documents: jasmine.SpyObj<DocumentService>;
  let notifications: jasmine.SpyObj<NotificationProjectService>;
  let storage: { state: any };
  let toast: jasmine.SpyObj<ToastService>;
  let modal: jasmine.SpyObj<NgbModal>;
  let dialog: Partial<ConfirmComponent>;
  let closeDialog: (confirmed: boolean) => void;
  let dismissDialog: () => void;

  function create(notification: LegacyNotification | null = NOTIFICATION) {
    storage.state = { currentProject: notification ? { type: 'currentProjectNotification', data: notification } : null };
    fixture = TestBed.createComponent(ProjectNotificationDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  function expectNothingPublished() {
    expect(notifications.publish).not.toHaveBeenCalled();
    expect(documents.publish).not.toHaveBeenCalled();
    expect(component.isPublished).toBeFalse();
  }

  beforeEach(() => {
    documents = jasmine.createSpyObj('DocumentService', ['listNative', 'watchUploads', 'publish', 'unPublish', 'downloadNative']);
    documents.watchUploads.and.returnValue(of([]));
    documents.listNative.and.returnValue(of({ rows: [LINKED, UNLINKED] as any[], total: 2 }));
    documents.publish.and.returnValue(of({} as any));
    documents.unPublish.and.returnValue(of({} as any));
    notifications = jasmine.createSpyObj('NotificationProjectService', ['publish', 'unpublish']);
    notifications.publish.and.returnValue(of({ ...ROW, isPublished: true, read: ['staff', 'public'] }));
    notifications.unpublish.and.returnValue(of({ ...ROW, isPublished: false, read: ['staff'] }));
    storage = { state: {} };
    toast = jasmine.createSpyObj('ToastService', ['error', 'success']);
    dialog = {};
    const result = new Promise<boolean>((resolve, reject) => {
      closeDialog = resolve;
      dismissDialog = reject;
    });
    modal = jasmine.createSpyObj('NgbModal', ['open']);
    modal.open.and.returnValue({ componentInstance: dialog, result } as NgbModalRef);

    TestBed.configureTestingModule({
      imports: [ProjectNotificationDetailComponent],
      providers: [
        provideRouter([]),
        { provide: DocumentService, useValue: documents },
        { provide: NotificationProjectService, useValue: notifications },
        { provide: StorageService, useValue: storage },
        { provide: ToastService, useValue: toast },
        { provide: NgbModal, useValue: modal },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['debug', 'error']) }
      ]
    });
  });

  it('reads the notification documents from DEMI by its DEMI id, not its Eagle id, newest first', () => {
    create();

    expect(documents.listNative).toHaveBeenCalledOnceWith({
      pageSize: 100,
      sort: '-datePosted',
      filters: { project: 'pn-demi-1', documentSource: 'PROJECT-NOTIFICATION' } as any
    });
    expect(component.documents.map(d => d._id)).toEqual(['eagle-doc-1', null]);
    expect(component.loading).toBeFalse();
  });

  it('publishes every document and the notification by their DEMI ids', () => {
    create();

    component.publish();

    expect(documents.publish.calls.allArgs()).toEqual([['demi-doc-1'], ['demi-doc-2']]);
    expect(notifications.publish).toHaveBeenCalledOnceWith('pn-demi-1');
    expect(component.isPublished).toBeTrue();
    expect(storage.state.currentProject.data.read).toContain('public');
  });

  it('keeps the badge and publishes no document when DEMI refuses the publish', () => {
    notifications.publish.and.returnValue(EMPTY);
    create();

    component.publish();

    expect(documents.publish).not.toHaveBeenCalled();
    expect(component.isPublished).toBeFalse();
    expect(component.loading).toBeFalse();
  });

  it('shows the notification published and toasts when a document publish fails', () => {
    documents.publish.and.returnValue(throwError(() => new Error('Document is locked')));
    create();

    component.publish();

    expect(component.isPublished).toBeTrue();
    expect(storage.state.currentProject.data.read).toContain('public');
    expect(toast.error).toHaveBeenCalledOnceWith('The notification was published, but its documents were not. Document is locked');
    expect(component.loading).toBeFalse();
  });

  describe('checks for files still being scanned', () => {
    it('publishes with no dialog when nothing is scanning', () => {
      create();

      component.publish();

      expect(modal.open).not.toHaveBeenCalled();
      expect(notifications.publish).toHaveBeenCalledOnceWith('pn-demi-1');
    });

    it('asks before anything is published when one file is scanning', () => {
      documents.watchUploads.and.returnValue(of([SCANNING]));
      create();

      component.publish();

      expect(documents.watchUploads).toHaveBeenCalledOnceWith('pn-demi-1');
      expect(modal.open).toHaveBeenCalledOnceWith(ConfirmComponent, jasmine.any(Object));
      expect(dialog.title).toBe('Files still being scanned');
      expect(dialog.message).toContain('1 file in this notification is still being scanned for viruses. It will not be published with the rest,');
      expect(dialog.message).toContain('To publish everything together, click Cancel.');
      expect(dialog.okLabel).toBe('Publish anyway');
      expect(dialog.cancelLabel).toBe('Cancel');
      expectNothingPublished();
    });

    it('counts the files when several are scanning', () => {
      documents.watchUploads.and.returnValue(of([SCANNING, { ...SCANNING, id: 'upload-2' }]));
      create();

      component.publish();

      expect(dialog.message).toContain('2 files in this notification are still being scanned for viruses. They will not be published with the rest,');
    });

    it('publishes the notification and the listed files on Publish anyway', fakeAsync(() => {
      documents.watchUploads.and.returnValue(of([SCANNING]));
      create();

      component.publish();
      expectNothingPublished();
      closeDialog(true);
      flush();

      expect(notifications.publish).toHaveBeenCalledOnceWith('pn-demi-1');
      expect(documents.publish.calls.allArgs()).toEqual([['demi-doc-1'], ['demi-doc-2']]);
      expect(component.isPublished).toBeTrue();
      expect(component.loading).toBeFalse();
    }));

    it('publishes nothing on Cancel', fakeAsync(() => {
      documents.watchUploads.and.returnValue(of([SCANNING]));
      create();

      component.publish();
      dismissDialog();
      flush();

      expect(modal.open).toHaveBeenCalledTimes(1);
      expectNothingPublished();
      expect(component.loading).toBeFalse();
    }));

    it('does not ask about a rejected upload or an image of an Update', () => {
      documents.watchUploads.and.returnValue(of([
        { ...SCANNING, scanStatus: 'rejected' },
        { ...SCANNING, id: 'upload-2', documentSource: 'UPDATE' }
      ]));
      create();

      component.publish();

      expect(modal.open).not.toHaveBeenCalled();
      expect(notifications.publish).toHaveBeenCalledOnceWith('pn-demi-1');
    });

    it('publishes a file that was cleared after the page opened', () => {
      documents.listNative.and.returnValues(
        of({ rows: [LINKED] as any[], total: 1 }),
        of({ rows: [LINKED, UNLINKED] as any[], total: 2 })
      );
      create();

      component.publish();

      expect(documents.publish.calls.allArgs()).toEqual([['demi-doc-1'], ['demi-doc-2']]);
    });

    it('reads the documents past the cache, counted and with no sort', () => {
      create();
      documents.listNative.calls.reset();

      component.publish();

      expect(documents.listNative).toHaveBeenCalledOnceWith({
        pageSize: 100,
        count: true,
        filters: { project: 'pn-demi-1', documentSource: 'PROJECT-NOTIFICATION' }
      }, { fresh: true });
    });

    it('publishes only the notification when its documents are gone', () => {
      create();
      documents.listNative.and.returnValue(of({ rows: [], total: 0 }));

      component.publish();

      expect(modal.open).not.toHaveBeenCalled();
      expect(component.isPublished).toBeTrue();
      expect(documents.publish).not.toHaveBeenCalled();
    });

    it('asks when the document read fails, and Publish anyway publishes the files read at opening', fakeAsync(() => {
      create();
      documents.listNative.and.returnValue(of({ rows: [] }));

      component.publish();

      expect(dialog.title).toBe('File check did not work');
      expect(dialog.message).toContain('The check of this notification\'s files did not work.');
      expect(dialog.message).toContain('Click Cancel and try again.');
      expectNothingPublished();

      closeDialog(true);
      flush();

      expect(notifications.publish).toHaveBeenCalledOnceWith('pn-demi-1');
      expect(documents.publish.calls.allArgs()).toEqual([['demi-doc-1'], ['demi-doc-2']]);
    }));

    it('asks when the uploads read ends with no answer', () => {
      documents.watchUploads.and.returnValue(EMPTY);
      create();

      component.publish();

      expect(dialog.title).toBe('File check did not work');
      expect(dialog.message).toContain('The check of this notification\'s files did not work.');
      expectNothingPublished();
    });

    it('reads the uploads once per click, before the documents', fakeAsync(() => {
      const reads: string[] = [];
      create();
      documents.watchUploads.and.returnValue(timer(100, UPLOAD_POLL_MS).pipe(
        tap(() => reads.push('uploads')),
        map(() => [SCANNING])
      ));
      documents.listNative.and.callFake(() => {
        reads.push('documents');
        return of({ rows: [LINKED] as any[], total: 1 });
      });

      component.publish();
      tick(100 + 3 * UPLOAD_POLL_MS);

      expect(reads).toEqual(['uploads', 'documents']);
    }));
  });

  it('unpublishes every document and the notification by their DEMI ids', () => {
    create({ ...NOTIFICATION, read: ['staff', 'public'] });
    expect(component.isPublished).toBeTrue();

    component.unPublish();

    expect(documents.unPublish.calls.allArgs()).toEqual([['demi-doc-1'], ['demi-doc-2']]);
    expect(notifications.unpublish).toHaveBeenCalledOnceWith('pn-demi-1');
    expect(component.isPublished).toBeFalse();
  });

  it('goes back to the list when no notification is loaded', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    create(null);

    expect(navigate).toHaveBeenCalledWith(['/project-notifications']);
    expect(documents.listNative).not.toHaveBeenCalled();
  });
});
