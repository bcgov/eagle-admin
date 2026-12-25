import { Component, OnInit, ChangeDetectorRef, DestroyRef, inject, ChangeDetectionStrategy} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, RouterModule } from '@angular/router';
import { Observable, forkJoin, from } from 'rxjs';
import { defaultIfEmpty, filter, finalize, map, switchMap, take, tap } from 'rxjs/operators';
import { ConfirmComponent } from 'src/app/confirm/confirm.component';
import { DemiDocumentListParams, DemiUploadSource } from 'src/app/models/demi/document';
import { DemiNotification, LegacyNotification, legacyNotification } from 'src/app/models/demi/notification';
import { legacyDocumentRow, sourceFilters } from 'src/app/project/project-documents/document-edit/legacy-document-row';
import { DocumentService } from 'src/app/services/document.service';
import { NotificationProjectService } from 'src/app/services/notification-project.service';
import { StorageService } from 'src/app/services/storage.service';
import { ToastService } from 'src/app/services/toast.service';
import { DatePipe } from '@angular/common';
import { NgbDropdownModule, NgbModal } from '@ng-bootstrap/ng-bootstrap';

const DOCUMENT_SOURCE: DemiUploadSource = 'PROJECT-NOTIFICATION';

const CHECK_FAILED = 'The check of this notification\'s files did not work. A file that is still being scanned, or was added a short time ago, '
  + 'may not be published with the rest. It then stays hidden from the public until someone publishes it.'
  + '<br><br>Click Cancel and try again. If you publish now, open the Documents page afterwards, select any file that is not published, '
  + 'and use Actions > Publish.';

function scanningMessage(count: number): string {
  const files = count === 1
    ? '1 file in this notification is still being scanned for viruses. It will not be published with the rest, '
      + 'and it stays hidden from the public until someone publishes it.'
    : `${count} files in this notification are still being scanned for viruses. They will not be published with the rest, `
      + 'and they stay hidden from the public until someone publishes them.';
  return `${files}<br><br>To publish everything together, click Cancel. Wait until no file on the Documents page shows the scan icon, `
    + 'then publish. If you publish now, go to the Documents page once the scan icon is gone, select the file, and use Actions > Publish.';
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
    selector: 'app-notification-project',
    imports: [RouterModule, DatePipe, NgbDropdownModule],
    templateUrl: './project-notification-detail.component.html',
    styleUrl: './project-notification-detail.component.css',
    
})

export class ProjectNotificationDetailComponent implements OnInit {
  private router = inject(Router);
  notificationProjectService = inject(NotificationProjectService);
  documentService = inject(DocumentService);
  private storageService = inject(StorageService);
  private toast = inject(ToastService);
  private modalService = inject(NgbModal);
  private destroyRef = inject(DestroyRef);
  private _cdr = inject(ChangeDetectorRef);

  public projectNotification: LegacyNotification = null;
  public loading = false;
  public isPublished = false;
  public documents = [];

  ngOnInit() {
    // ProjectNotificationComponent sets storageService.state.currentProject before
    // rendering this outlet, so no resolver is needed.
    const stored = this.storageService.state.currentProject;
    if (!stored?.data) {
      this.router.navigate(['/project-notifications']);
      return;
    }

    this.projectNotification = stored.data;
    this.storageService.state.currentProject = { type: 'currentProjectNotification', data: this.projectNotification };
    if (this.projectNotification.read?.includes('public')) {
      this.isPublished = true;
    }

    this.loading = true;
    // Notification documents store the notification's DEMI id as their project, intake uploads included.
    this.documentService.listNative({ ...this.documentQuery(), sort: '-datePosted' }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.documents = res.rows.map(legacyDocumentRow);
        this.loading = false;
        this._cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        this._cdr.markForCheck();
      }
    });
  }

  private documentQuery(): DemiDocumentListParams {
    return { pageSize: 100, filters: sourceFilters(this.projectNotification.demiId, DOCUMENT_SOURCE) };
  }

  edit() {
    this.router.navigate(['pn', this.projectNotification._id, 'edit']);
  }

  publish() {
    this.loading = true;
    this.documentService.watchUploads(this.projectNotification.demiId).pipe(
      take(1),
      map(uploads => uploads.filter(upload => upload.scanStatus === 'pending' && upload.documentSource === DOCUMENT_SOURCE).length),
      defaultIfEmpty(null),
      // No `sort`: DEMI then answers from Cosmos, not the search index, which can lag a file the scan just cleared.
      switchMap(scanning => this.documentService.listNative({ ...this.documentQuery(), count: true }, { fresh: true }).pipe(
        map(list => ({ scanning, list }))
      )),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(({ scanning, list }) => {
      this.loading = false;
      this._cdr.markForCheck();
      // `listNative` answers a failed read with no rows and no total.
      const listed = list.total !== undefined;
      if (listed) {
        this.documents = list.rows.map(legacyDocumentRow);
      }
      if (scanning === null || !listed) {
        this.confirmPublish('File check did not work', CHECK_FAILED);
      } else if (scanning > 0) {
        this.confirmPublish('Files still being scanned', scanningMessage(scanning));
      } else {
        this.publishAll();
      }
    });
  }

  private confirmPublish(title: string, message: string) {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static',
      centered: true,
      backdropClass: 'custom-backdrop'
    });
    modalRef.componentInstance.title = title;
    modalRef.componentInstance.message = message;
    modalRef.componentInstance.okLabel = 'Publish anyway';
    modalRef.componentInstance.cancelLabel = 'Cancel';

    from(modalRef.result.catch(() => false)).pipe(
      filter(Boolean),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => this.publishAll());
  }

  private publishAll() {
    this.setPublished('publish', this.notificationProjectService.publish(this.projectNotification.demiId),
      () => this.documents.map(item => this.documentService.publish(item.id)));
  }

  unPublish() {
    this.setPublished('unpublish', this.notificationProjectService.unpublish(this.projectNotification.demiId),
      () => this.documents.map(item => this.documentService.unPublish(item.id)));
  }

  /**
   * The notification first, its documents only once DEMI accepts it. A refused notification
   * completes empty and keeps the badge; a failed document toasts after the badge moves.
   */
  private setPublished(action: 'publish' | 'unpublish', notification: Observable<DemiNotification>,
    documents: () => Observable<unknown>[]) {
    this.loading = true;
    notification
      .pipe(
        tap(row => {
          this.projectNotification = legacyNotification(row);
          this.isPublished = row.isPublished;
          // The edit screen reads the publish state from here.
          this.storageService.state.currentProject = { type: 'currentProjectNotification', data: this.projectNotification };
        }),
        // forkJoin of no documents completes at once, with the badge already set.
        switchMap(() => forkJoin(documents())),
        takeUntilDestroyed(this.destroyRef),
        finalize(() => {
          this.loading = false;
          this._cdr.markForCheck();
        })
      )
      .subscribe({
        error: (error: Error) =>
          this.toast.error(`The notification was ${action}ed, but its documents were not. ${error.message}`)
      });
  }

  public downloadDocument(document: { id: string }) {
    return this.documentService.downloadNative(document.id);
  }

}
