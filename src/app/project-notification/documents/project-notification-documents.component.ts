import { Component, OnInit, ChangeDetectionStrategy, DestroyRef, ViewEncapsulation, inject, signal } from '@angular/core';
import { Router, ActivatedRoute, RouterModule } from '@angular/router';
import { ToastService } from 'src/app/services/toast.service';
import { NgbModal, NgbDropdownModule } from '@ng-bootstrap/ng-bootstrap';
import { forkJoin, firstValueFrom } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReactiveFormsModule } from '@angular/forms';
import { ConfirmComponent } from 'src/app/confirm/confirm.component';
import { DocumentService, documentFetchUrl } from 'src/app/services/document.service';
import { NotificationProjectService } from 'src/app/services/notification-project.service';
import { StorageService } from 'src/app/services/storage.service';
import { TableObject, TableColumn } from 'src/app/shared/components/table-template/table-object';
import { TableParamsObject } from 'src/app/shared/components/table-template/table-params-object';
import { Constants } from 'src/app/shared/utils/constants';
import { PnDocumentTableRowsComponent } from './project-notification-document-table-rows/project-notification-document-table-rows.component';
import { legacyDocumentRow, nativeDocumentSort, sourceFilters } from 'src/app/project/project-documents/document-edit/legacy-document-row';
import { TableTemplateComponent } from 'src/app/shared/components/table-template/table-template.component';
import { LoggingService } from 'src/app/services/logging.service';
import { nextSortBy } from 'src/app/shared/utils/table-template-utils';
import { legacyNotification } from 'src/app/models/demi/notification';
import { DemiDocument, DemiDocumentListParams } from 'src/app/models/demi/document';
import { DemiList } from 'src/app/models/demi/demi-list';
import { UploadRows } from 'src/app/shared/utils/upload-rows';

@Component({
  selector: 'app-project-notification-documents',
  imports: [
    RouterModule,
    TableTemplateComponent,
    NgbDropdownModule,
    ReactiveFormsModule
  ],
  templateUrl: './project-notification-documents.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  encapsulation: ViewEncapsulation.None,
  styleUrl: './project-notification-documents.component.css',
})
export class ProjectNotificationDocumentsComponent implements OnInit {
  private documentService = inject(DocumentService);
  private modalService = inject(NgbModal);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private notificationService = inject(NotificationProjectService);
  private toastService = inject(ToastService);
  private storageService = inject(StorageService);
  private logger = inject(LoggingService);
  private destroyRef = inject(DestroyRef);

  public readonly constants = Constants;

  private docs: any[] = [];

  public readonly uploads = new UploadRows('PROJECT-NOTIFICATION');

  // Signals — OnPush tracks these automatically, no detectChanges() needed
  public loading = signal(true);
  public documentTableData = signal<TableObject | null>(null);
  public selectedCount = signal({ categorized: 0, total: 0 });
  public canPublish = signal(false);
  public canUnpublish = signal(false);
  public currentProject = signal<any>(null);

  public tableParams: TableParamsObject = new TableParamsObject();

  public documentTableColumns: TableColumn[] = [
    { name: 'select_all_box', value: 'select_all_box', width: '5%', nosort: true },
    { name: 'Name', value: 'displayName', width: '30%' },
    { name: 'Date', value: 'datePosted', width: '26%' },
    { name: 'Document Author', value: 'documentAuthor', width: '29%' },
    { name: 'status', value: 'status', width: '10%' },
  ];

  ngOnInit(): void {
    // Read project from storage (set by parent component) — no resolver dependency
    const stored = this.storageService.currentProjectData;
    if (stored) {
      this.currentProject.set(stored);
    } else {
      // Fallback: load project id from route param (parent route owns :notificationProjectId)
      const notificationProjectId = this.route.parent?.snapshot.paramMap.get('notificationProjectId');
      if (!notificationProjectId) {
        alert('Uh-oh, couldn\'t load documents');
        this.router.navigate(['/search']);
        return;
      }
      // Load the project before fetching docs
      this.notificationService.getNative(notificationProjectId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: row => {
            if (row) {
              const notification = legacyNotification(row);
              this.storageService.state.currentProject = { type: 'currentProjectNotification', data: notification, docTotal: 0 };
              this.currentProject.set(notification);
              this.initTable();
            } else {
              alert('Uh-oh, couldn\'t load documents');
              this.router.navigate(['/search']);
            }
          },
          error: () => {
            alert('Uh-oh, couldn\'t load documents');
            this.router.navigate(['/search']);
          }
        });
      return;
    }

    this.initTable();
  }

  private initTable(): void {
    this.tableParams.sortBy = '-datePosted';
    this.tableParams.pageSize = 10;
    this.tableParams.currentPage = 1;
    this.refreshDocuments();

    const notificationId = this.currentProject()?.demiId;
    if (notificationId) {
      this.uploads.watch(
        this.documentService.watchUploads(notificationId),
        () => this.documentService.listNative(this.listParams(notificationId), { fresh: true })
      )
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(list => list ? this.showDocuments(list, true) : this.setRowData(true));
    }
  }

  /** Pending uploads count toward the 20-document cap; rejected ones do not. */
  public canUpload(): boolean {
    return this.tableParams.totalListItems + this.uploads.arriving() < 20;
  }

  public selectAction(action) {
    const promises = [];

    // select all documents
    switch (action) {
      case 'copyLink':

        if (this.documentTableData()) {
          this.documentTableData().data.map(item => {
            if (item.checkbox === true) {
              this.createRowCopy(item);
              this.toastService.info(
                'A  PUBLIC  link to this document has been copied.'
              );
            }
          });
        }
        break;
      case 'selectAll':
        let someSelected = false;

        const tableData = this.documentTableData();
        if (tableData) {
          tableData.data.forEach(item => {
            if (item.checkbox === true) { someSelected = true; }
          });
          tableData.data.filter(item => item.selectable).forEach(item => {
            item.checkbox = !someSelected;
          });
        }

        this.selectedCount.set({ ...this.selectedCount(), total: someSelected ? 0 : (tableData?.data.filter(item => item.selectable).length ?? 0) });
        this.setPublishUnpublish();
        break;
      case 'delete':
        this.deleteDocument();
        break;
      case 'download':
        if (this.documentTableData()) {
          this.documentTableData().data.map(item => {
            if (item.checkbox === true) {
              promises.push(this.documentService.downloadNative(item.id));
            }
          });
        }

        return Promise.all(promises).then(() => {
          this.logger.debug('Download initiated for file(s)', 'ProjectNotificationDocumentsComponent');
        });
      case 'publish':
        this.publishDocument();
        break;
      case 'unpublish':
        this.unpublishDocument();
        break;
    }
  }

  navSearchHelp() {
    this.router.navigate(['/search-help']);
  }

  publishDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static',
      centered: true,
      backdropClass: 'custom-backdrop',
    });

    modalRef.componentInstance.title = 'Publish Document(s)';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to publish the selected Documents or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false;

    modalRef.result
      .then((isConfirmed) => {
        if (isConfirmed) {
          this.loading.set(true);
          const observables = [];

          const tableData = this.documentTableData();
          if (tableData) {
            tableData.data.forEach(item => {
              if (item.checkbox && !item.isPublished) {
                observables.push(this.documentService.publish(item.id));
              }
            });
          }

          forkJoin(observables).subscribe({
            error: err => {
              this.logger.error('publish documents failed', 'ProjectNotificationDocumentsComponent', err);
              this.toastService.error('Failed to publish document(s).');
              this.loading.set(false);
            },
            complete: () => {
              this.loading.set(false);
              this.canUnpublish.set(false);
              this.canPublish.set(false);
              this.toastService.success('Document(s) published successfully.');
              this.refreshDocuments();
            }
          });
        } else {
          this.loading.set(false);
        }
      })
      .catch(() => {
        this.loading.set(false);
      });
  }

  unpublishDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static',
      centered: true,
      backdropClass: 'custom-backdrop'
    });

    modalRef.componentInstance.title = 'Unpublish Document(s)';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to unpublish the selected Documents or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false;

    modalRef.result
      .then((isConfirmed) => {
        if (isConfirmed) {
          this.loading.set(true);
          const observables = [];

          const tableData = this.documentTableData();
          if (tableData) {
            tableData.data.forEach(item => {
              if (item.checkbox && item.isPublished) {
                observables.push(this.documentService.unPublish(item.id));
              }
            });
          }

          forkJoin(observables).subscribe({
            error: err => {
              this.logger.error('unpublish documents failed', 'ProjectNotificationDocumentsComponent', err);
              this.toastService.error('Failed to unpublish document(s).');
              this.loading.set(false);
            },
            complete: () => {
              this.loading.set(false);
              this.canUnpublish.set(false);
              this.canPublish.set(false);
              this.toastService.success('Document(s) unpublished successfully.');
              this.refreshDocuments();
            }
          });
        } else {
          this.loading.set(false);
        }
      })
      .catch(() => {
        this.loading.set(false);
      });
  }

  deleteDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static',
      centered: true,
      backdropClass: 'custom-backdrop'
    });

    modalRef.componentInstance.title = 'Delete Document';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to delete this Document or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false;

    modalRef.result
      .then(async (isConfirmed) => {
        if (isConfirmed) {
          this.loading.set(true);
          const itemsToDelete = [];

          const tableData = this.documentTableData();
          if (tableData) {
            tableData.data.forEach(item => {
              if (item.checkbox === true) {
                itemsToDelete.push(firstValueFrom(this.documentService.delete(item.id)));
              }
            });
          }

          try {
            await Promise.all(itemsToDelete);
            this.toastService.success('Document(s) deleted successfully.');
            this.refreshDocuments();
          } catch (err) {
            this.logger.error('delete documents failed', 'ProjectNotificationDocumentsComponent', err);
            this.toastService.error('Failed to delete document(s).');
            this.loading.set(false);
          }
        }
      })
      .catch(() => {
        this.loading.set(false);
      });
  }

  private refreshDocuments(): void {
    this.loading.set(true);
    const project = this.currentProject();
    if (!project?.demiId) { return; }

    this.loadDocuments(project.demiId, () => {
      this.selectedCount.set({ categorized: 0, total: 0 });
      this.canPublish.set(false);
      this.canUnpublish.set(false);
    });
  }

  /** Notification documents store the notification's DEMI id as their project, intake uploads included. */
  private listParams(notificationId: string): DemiDocumentListParams {
    return {
      page: this.tableParams.currentPage,
      pageSize: this.tableParams.pageSize,
      count: true,
      sort: nativeDocumentSort(this.tableParams.sortBy) ?? '-datePosted',
      filters: sourceFilters(notificationId, 'PROJECT-NOTIFICATION')
    };
  }

  private loadDocuments(notificationId: string, onLoaded?: () => void): void {
    this.documentService.listNative(this.listParams(notificationId))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(res => {
        this.showDocuments(res);
        onLoaded?.();
        this.loading.set(false);
      });
  }

  private showDocuments(res: DemiList<DemiDocument>, keepChecks = false): void {
    this.docs = res.rows.map(legacyDocumentRow);
    this.tableParams.totalListItems = res.total ?? 0;
    this.setRowData(keepChecks);
  }

  /** Upload rows go first on page 1 only. `keepChecks` keeps the checked rows when only the upload rows changed. */
  setRowData(keepChecks = false) {
    const docs = this.docs ?? [];
    const uploadRows = this.tableParams.currentPage === 1 ? this.uploads.rowsBeside(docs.map(document => document.id)) : [];
    if (docs.length > 0 || uploadRows.length > 0) {
      const checked = new Set(keepChecks ? this.documentTableData()?.data.filter(row => row.checkbox).map(row => row.id) : []);
      const documentList = [...uploadRows, ...docs.map((document) => {
        return {
          checkbox: checked.has(document.id),
          selectable: document.documentSource === 'PROJECT-NOTIFICATION',
          displayName: document.displayName,
          documentFileName: document.documentFileName,
          documentAuthor: document.documentAuthor,
          datePosted: document.datePosted,
          isPublished: !!document.isPublished,
          type: '',
          milestone: '',
          legislation: 2018,
          id: document.id,
          _id: document._id,
          project: document.project,
          isFeatured: false,
          sortOrder: 0,
        };
      })];

      this.documentTableData.set(new TableObject(
        PnDocumentTableRowsComponent,
        documentList,
        this.tableParams
      ));
    } else {
      this.documentTableData.set(null);
    }
  }

  setColumnSort(column) {
    this.tableParams.sortBy = nextSortBy(this.tableParams.sortBy, column);

    this.getPaginatedDocs(1);
  }

  getPaginatedDocs(page) {
    this.loading.set(true);
    this.tableParams.currentPage = page;
    const project = this.currentProject();
    if (!project?.demiId) { return; }

    this.loadDocuments(project.demiId);
  }

  isEnabled(button) {
    const total = this.selectedCount().total;
    switch (button) {
      case 'copyLink':
        return total === 1;
      case 'publish':
        return total > 0 && this.canPublish();
      case 'unpublish':
        return total > 0 && this.canUnpublish();
      default:
        return total > 0;
    }
  }

  updateSelectedRow(changeEvent) {
    this.selectedCount.set({ ...this.selectedCount(), total: changeEvent.count });
    this.setPublishUnpublish();
  }

  setPublishUnpublish() {
    let canPub = false;
    let canUnpub = false;

    const tableData = this.documentTableData();
    if (tableData) {
      for (const document of tableData.data) {
        if (document.checkbox) {
          if (document.isPublished) {
            canUnpub = true;
          } else {
            canPub = true;
          }
        }
        if (canPub && canUnpub) { break; }
      }
    }

    this.canPublish.set(canPub);
    this.canUnpublish.set(canUnpub);
  }

  isNGBDate(date) {
    return date && date.year && date.month && date.day;
  }

  // Compares selected options when a dropdown is grouped by legislation.
  compareDropdownOptions(optionA: any, optionB: any) {
    if ((optionA.name === optionB.name) && (optionA.legislation === optionB.legislation)) {
      return true;
    }

    return false;
  }

  private createRowCopy(item): void {
    const selBox = document.createElement('textarea');
    selBox.style.position = 'fixed';
    selBox.style.left = '0';
    selBox.style.top = '0';
    selBox.style.opacity = '0';
    selBox.value = window.location.origin + documentFetchUrl(item);
    document.body.appendChild(selBox);
    selBox.focus();
    selBox.select();
    document.execCommand('copy');
    document.body.removeChild(selBox);
  }

  public filterCompareWith(filter: any, filterToCompare: any) {
    if (filter.hasOwnProperty('code')) {
      return filter && filterToCompare
        ? filter.code === filterToCompare.code
        : filter === filterToCompare;
    } else if (filter.hasOwnProperty('_id')) {
      return filter && filterToCompare
        ? filter._id === filterToCompare._id
        : filter === filterToCompare;
    }
  }

  public getResultTerm(count) {
    if (count === 1) {
      return 'result';
    } else {
      return 'results';
    }
  }
}
