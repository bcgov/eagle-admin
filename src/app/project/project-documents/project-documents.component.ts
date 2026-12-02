import { Component, OnInit, inject, DestroyRef, ChangeDetectionStrategy, ChangeDetectorRef, signal, computed } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, ActivatedRoute } from '@angular/router';
import { ToastService } from 'src/app/services/toast.service';
import { NgbModal, NgbDropdownModule, NgbTooltipModule, NgbDatepickerModule } from '@ng-bootstrap/ng-bootstrap';
import { forkJoin, firstValueFrom } from 'rxjs';
import { finalize, switchMap } from 'rxjs/operators';
import { DateTime } from 'luxon';
import { ConfirmComponent } from 'src/app/confirm/confirm.component';
import { SearchTerms } from 'src/app/models/search';
import { DocumentService, documentFetchUrl } from 'src/app/services/document.service';
import { ConfigService } from 'src/app/services/config.service';
import { StorageService } from 'src/app/services/storage.service';
import { TableDocumentParamsObject } from 'src/app/shared/components/table-template/table-document-params-object';
import { TableObject, TableColumn } from 'src/app/shared/components/table-template/table-object';
import { TableParamsObject } from 'src/app/shared/components/table-template/table-params-object';
import { Constants } from 'src/app/shared/utils/constants';
import { TableDocumentTemplateUtils } from 'src/app/shared/utils/table-document-template-utils';
import { encodeParams, filterCompareWith } from 'src/app/shared/utils/utils';
import { DocumentTableRowsComponent } from './project-document-table-rows/project-document-table-rows.component';
import { DemiDocument, DemiDocumentFilters, DemiDocumentListParams } from 'src/app/models/demi/document';
import { DemiList } from 'src/app/models/demi/demi-list';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { TableTemplateComponent } from 'src/app/shared/components/table-template/table-template.component';
import { LoggingService } from 'src/app/services/logging.service';
import { LoadingStateService } from 'src/app/services/loading-state.service';
import { NgSelectModule } from '@ng-select/ng-select';
import { nextSortBy } from 'src/app/shared/utils/table-template-utils';
import { nativeDocumentSort } from './document-edit/legacy-document-row';
import { UploadRows } from 'src/app/shared/utils/upload-rows';


class DocumentFilterObject {
  constructor(
    public milestone: Array<string> = [],
    public datePostedStart: object = {},
    public datePostedEnd: object = {},
    public type: Array<string> = [],
    public documentAuthorType: Array<string> = [],
    public projectPhase: Array<string> = []
  ) { }
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-project-documents',
  imports: [
    FormsModule,
    RouterModule,
    NgbDropdownModule,
    NgbTooltipModule,
    TableTemplateComponent,
    NgSelectModule,
    NgbDatepickerModule
  ],
  templateUrl: './project-documents.component.html',
  styleUrl: './project-documents.component.css',
  providers: [TableDocumentTemplateUtils]
})
export class ProjectDocumentsComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private modalService = inject(NgbModal);
  private documentService = inject(DocumentService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private toastService = inject(ToastService);
  private configService = inject(ConfigService);
  private storageService = inject(StorageService);
  private tableDocumentTemplateUtils = inject(TableDocumentTemplateUtils);
  private logger = inject(LoggingService);
  private loadingState = inject(LoadingStateService);
  private changeDetector = inject(ChangeDetectorRef);

  public readonly uploads = new UploadRows('PROJECT');

  // Must do this to expose the constants to the template,
  public readonly constants = Constants;

  private activeLegislationYear: number;

  public categorizedDocsCount = 0;
  public categorizedDocs: DemiDocument[] = [];

  public milestones: any[] = [];
  public authors: any[] = [];
  public types: any[] = [];
  public projectPhases: any[] = [];
  public legislations: any[] = [];

  private listsLoading = this.loadingState.getOperationState('lists');
  private listLoading = signal(false);
  private actionLoading = signal(false);
  public loading = computed(() => this.listsLoading() || this.listLoading() || this.actionLoading());

  public tableParams: TableDocumentParamsObject = new TableDocumentParamsObject();
  public terms = new SearchTerms();

  public filterForURL: object = {};
  public filterForAPI: object = {};

  public filterForUI: DocumentFilterObject = new DocumentFilterObject();

  public showAdvancedSearch = true;

  public currentTab = Constants.documentTypes.CATEGORIZED;

  public showFilters = {
    milestone: false,
    date: false,
    documentAuthorType: false,
    projectPhase: false,
    type: false
  };

  public numFilters = {
    milestone: 0,
    date: 0,
    documentAuthorType: 0,
    projectPhase: 0,
    type: 0
  };

  public categorizedDocumentTableData: TableObject;
  public documentTableColumns: TableColumn[] = [
    {
      name: 'select_all_box',
      value: 'select_all_box',
      width: '5%',
      nosort: true
    },
    {
      name: 'Name',
      value: 'displayName',
      width: '30%'
    },
    {
      name: 'Status',
      value: 'status',
      width: '7%'
    },
    {
      name: 'Date',
      value: 'datePosted',
      width: '14%'
    },
    {
      name: 'Type',
      value: 'type',
      width: '14%'
    },
    {
      name: 'Milestone',
      value: 'milestone',
      width: '14%'
    },
    {
      name: 'Legislation',
      value: 'legislation',
      width: '10%'
    },
    {
      name: 'Feature',
      value: 'isFeatured',
      width: '6%'
    }
  ];


  public selectedCount = {
    categorized: 0,
    total: 0,
  };
  public currentProject;
  public canPublish;
  public canUnpublish;

  ngOnInit() {
    this.initLists();
  }

  async initLists() {
    await this.configService.ensureListsLoaded();

    // Filter options cover only the project's legislation year; the resolver fills storageService before ngOnInit.
    const projectLegislation: number = this.storageService.currentProjectData?.legislationYear;

    if (this.milestones.length === 0) {
      this.milestones = this.configService.lists
        .filter(item => item.type === 'label' && (!projectLegislation || item.legislation === projectLegislation))
        .sort((a, b) => (a.listOrder || 0) - (b.listOrder || 0));
    }

    if (this.authors.length === 0) {
      this.authors = this.configService.lists
        .filter(item => item.type === 'author' && (!projectLegislation || item.legislation === projectLegislation))
        .sort((a, b) => (a.listOrder || 0) - (b.listOrder || 0));
    }

    if (this.types.length === 0) {
      this.types = this.configService.lists
        .filter(item => item.type === 'doctype' && (!projectLegislation || item.legislation === projectLegislation))
        .sort((a, b) => (a.listOrder || 0) - (b.listOrder || 0));
    }

    if (this.projectPhases.length === 0) {
      this.projectPhases = this.configService.lists
        .filter(item => item.type === 'projectPhase' && (!projectLegislation || item.legislation === projectLegislation))
        .sort((a, b) => (a.listOrder || 0) - (b.listOrder || 0));
    }
      this.route.params
        .pipe(
          takeUntilDestroyed(this.destroyRef),
          switchMap((res: any) => {
            const params = { ...res };

            this.setFiltersFromParams(params);

            this.updateCounts();

            this.tableParams = this.tableDocumentTemplateUtils.getParamsFromUrl(
              params,
              this.filterForURL
            );

            // A URL sort DEMI cannot run becomes newest first, so the header arrow matches the list.
            if (!nativeDocumentSort(this.tableParams.sortByCategorized)) {
              this.tableParams.sortByCategorized = '-datePosted';
            }

            this.tableParams.keywords = params.keywords
              ? decodeURIComponent(params.keywords)
              : '';

            this.currentProject = this.storageService.currentProjectData;
            this.storageService.state.labels = null;

            this.listLoading.set(true);
            return this.documentService.listNative(this.listParams()).pipe(
              finalize(() => this.listLoading.set(false))
            );
          })
        )
        .subscribe(res => this.showList(res));

    const projectId = this.storageService.currentProjectData?.demiId;
    if (projectId) {
      this.uploads.watch(
        this.documentService.watchUploads(projectId),
        () => this.documentService.listNative(this.listParams(), { fresh: true })
      )
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(list => {
          if (list) {
            this.showList(list, true);
          } else {
            this.setRowData(true);
          }
          this.changeDetector.markForCheck();
        });
    }
  }

  private showList(res: DemiList<DemiDocument>, keepChecks = false) {
    this.tableParams.totalListItemsCategorized = res.total ?? 0;
    this.categorizedDocs = res.rows;
    this.setRowData(keepChecks);
  }

  /** Upload rows show on page 1 of the plain list only, not under a keyword or a filter. */
  private showsUploads(): boolean {
    return (this.tableParams.currentPageCategorized || 1) === 1
      && !this.tableParams.keywords
      && Object.keys(this.filterForAPI).length === 0;
  }

  /** Native list query for the current URL state. Documents carry the DEMI project id, not the Eagle one. */
  listParams(): DemiDocumentListParams {
    const ids = (name: string) => this.filterForAPI[name]?.split(',');
    // Comment attachments stay out, as the old search did.
    const filters: DemiDocumentFilters = {
      project: this.currentProject.demiId,
      documentSource: 'PROJECT',
      milestoneId: ids('milestone'),
      typeId: ids('type'),
      documentAuthorTypeId: ids('documentAuthorType'),
      projectPhaseId: ids('projectPhase'),
      datePostedStart: this.filterForAPI['datePostedStart'],
      datePostedEnd: this.filterForAPI['datePostedEnd']
    };
    return {
      page: this.tableParams.currentPageCategorized || 1,
      pageSize: this.tableParams.pageSizeCategorized || 10,
      count: true,
      sort: nativeDocumentSort(this.tableParams.sortByCategorized),
      q: this.tableParams.keywords || undefined,
      filters
    };
  }

  public selectAction(action) {
    const promises = [];

    // select all documents
    switch (action) {
      case 'copyLink':

        if (this.categorizedDocumentTableData) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox === true) {
              this.createRowCopy(item);
              this.toastService.info('A  PUBLIC  link to this document has been copied.');
            }
          });
        }
        break;
      case 'selectAll':
        let someSelected = false;

        if (this.categorizedDocumentTableData && this.currentTab === Constants.documentTypes.CATEGORIZED) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox === true) {
              someSelected = true;
            }
          });
          this.categorizedDocumentTableData.data.filter(item => item.selectable !== false).forEach(item => {
            item.checkbox = !someSelected;
          });
        }

        this.selectedCount.total = someSelected
          ? 0
          : this.categorizedDocumentTableData.data.filter(item => item.selectable !== false).length;

        this.setPublishUnpublish();
        break;
      case 'edit':
        const selectedDocs = [];

        if (this.categorizedDocumentTableData) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox === true) {
              selectedDocs.push(this.categorizedDocs.find(d => d.id === item.id));
            }
          });
        }
        // Store and send to the edit page.
        this.storageService.state.selectedDocs = selectedDocs;

        this.router.navigate([
          'p',
          this.currentProject._id,
          'project-documents',
          'edit'
        ]);
        break;
      case 'delete':
        this.deleteDocument();
        break;
      case 'download':
        if (this.categorizedDocumentTableData && this.currentTab === Constants.documentTypes.CATEGORIZED) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox === true) {
              promises.push(this.documentService.downloadNative(item.id));
            }
          });
        }


        return Promise.all(promises).then(() => {
          this.logger.debug('Download initiated for file(s)', 'ProjectDocumentsComponent');
        });
      case 'publish':
        this.publishDocument();
        break;
      case 'unpublish':
        this.unpublishDocument();
        break;
    }
  }

  public publishDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static', // Prevent closing when clicking outside the modal
      centered: true, // Center the modal on the screen
    });
    modalRef.componentInstance.title = 'Publish Document(s)';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to publish the selected Documents or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false; // Set okOnly to false for both OK and Cancel buttons

    modalRef.result.then((isConfirmed) => {
      if (isConfirmed) {
        this.actionLoading.set(true);
        const observables = [];

        if (this.categorizedDocumentTableData) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox && !item.isPublished) {
              observables.push(this.documentService.publish(item.id));
            }
          });
        }

        forkJoin(observables).subscribe({
          error: err => {
            this.logger.error('publish documents failed', 'ProjectDocumentsComponent', err);
            this.toastService.error('Failed to publish document(s).');
            this.actionLoading.set(false);
          },
          complete: () => {
            this.actionLoading.set(false);
            this.canUnpublish = false;
            this.canPublish = false;
            this.toastService.success('Document(s) published successfully.');
            this.onSubmit(this.tableParams.currentPageCategorized);
          }
        });
      }
    }).catch(() => {
      // Handle error
    });
  }

  public unpublishDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static', // Prevent closing when clicking outside
      centered: true, // Center the modal
    });
    modalRef.componentInstance.title = 'Unpublish Document(s)';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to unpublish the selected Documents or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false;

    modalRef.result.then((isConfirmed) => {
      if (isConfirmed) {
        this.actionLoading.set(true);
        const observables = [];

        if (this.categorizedDocumentTableData) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox && item.isPublished) {
              observables.push(this.documentService.unPublish(item.id));
            }
          });
        }

        forkJoin(observables).subscribe({
          error: err => {
            this.logger.error('unpublish documents failed', 'ProjectDocumentsComponent', err);
            this.toastService.error('Failed to unpublish document(s).');
            this.actionLoading.set(false);
          },
          complete: () => {
            this.actionLoading.set(false);
            this.canUnpublish = false;
            this.canPublish = false;
            this.toastService.success('Document(s) unpublished successfully.');
            this.onSubmit(this.tableParams.currentPageCategorized);
          }
        });
      }
    }).catch(() => {
      // Handle error
    });
  }

  public deleteDocument() {
    const modalRef = this.modalService.open(ConfirmComponent, {
      backdrop: 'static', // Prevent closing when clicking outside
      centered: true, // Center the modal
    });
    modalRef.componentInstance.title = 'Delete Document';
    modalRef.componentInstance.message =
      'Click <strong>OK</strong> to delete this Document or <strong>Cancel</strong> to return to the list.';
    modalRef.componentInstance.okOnly = false;

    modalRef.result.then(async (isConfirmed) => {
      if (isConfirmed) {
        this.actionLoading.set(true);
        const itemsToDelete = [];

        if (this.categorizedDocumentTableData) {
          this.categorizedDocumentTableData.data.map(item => {
            if (item.checkbox === true) {
              itemsToDelete.push(firstValueFrom(this.documentService.delete(item.id)));
            }
          });
        }

        try {
          await Promise.all(itemsToDelete);
          this.actionLoading.set(false);
          this.toastService.success('Document(s) deleted successfully.');
          // Step back when the delete empties the last page.
          const { currentPageCategorized, totalListItemsCategorized, pageSizeCategorized } = this.tableParams;
          const lastPage = Math.max(1, Math.ceil((totalListItemsCategorized - itemsToDelete.length) / pageSizeCategorized));
          this.onSubmit(Math.min(currentPageCategorized, lastPage));
        } catch (err) {
          this.logger.error('delete documents failed', 'ProjectDocumentsComponent', err);
          this.toastService.error('Failed to delete document(s).');
          this.actionLoading.set(false);
        }
      }
    }).catch(() => {
      // Modal dismissed
    });
  }

  public onSubmit(pageNumber = 1) {
    // Angular Router ignores navigation to the current URL;
    // the `ms` param changes the URL so the list reloads.

    const params = this.terms.getParams();
    params['ms'] = new Date().getMilliseconds();
    params['dataset'] = this.terms.dataset;
    params['currentPageCategorized'] = this.tableParams.currentPageCategorized = pageNumber;
    params['sortByCategorized'] = this.tableParams.sortByCategorized;
    params['keywords'] = encodeParams(
      (this.tableParams.keywords = this.tableParams.keywords || '')
    );
    params['pageSizeCategorized'] = this.tableParams.pageSizeCategorized;

    this.setParamsFromFilters(params);

    this.router.navigate([
      'p',
      this.currentProject._id,
      'project-documents',
      params
    ]);
  }

  /** `keepChecks` keeps the checked rows when only the upload rows changed. */
  setRowData(keepChecks = false) {
    const docs = this.categorizedDocs ?? [];
    const uploadRows = this.showsUploads() ? this.uploads.rowsBeside(docs.map(document => document.id)) : [];
    if (docs.length === 0 && uploadRows.length === 0) {
      this.categorizedDocumentTableData = null;
      return;
    }
    const checked = new Set(keepChecks
      ? this.categorizedDocumentTableData?.data.filter(row => row.checkbox).map(row => row.id)
      : []);
    const documentList = [...uploadRows, ...docs.map(document => ({
      checkbox: checked.has(document.id),
      id: document.id,
      eagleId: document.eagleId,
      projectEagleId: document.projectEagleId || this.currentProject._id,
      displayName: document.displayName,
      documentFileName: document.documentFileName,
      datePosted: document.datePosted,
      status: document.isPublished ? 'Published' : 'Not Published',
      isPublished: document.isPublished,
      type: document.type,
      milestone: document.milestone,
      legislation: document.legislation,
      isFeatured: document.isFeatured
    }))];

    const categorizedTableParams: TableParamsObject = new TableParamsObject(
      this.tableParams.pageSizeCategorized,
      this.tableParams.currentPageCategorized,
      this.tableParams.totalListItemsCategorized,
      this.tableParams.sortByCategorized,
      this.tableParams.keywords,
      this.tableParams.filter
    );

    this.categorizedDocumentTableData = new TableObject(
      DocumentTableRowsComponent,
      documentList,
      categorizedTableParams,
      this.activeLegislationYear,
    );
  }

  setColumnSort(docType, column) {
    if (docType === Constants.documentTypes.CATEGORIZED) {
      this.tableParams.sortByCategorized = nextSortBy(this.tableParams.sortByCategorized, column);
    }
    this.onPageChange(1);
  }

  isEnabled(button) {
    switch (button) {
      case 'copyLink':
        return this.selectedCount.total === 1;
      case 'publish':
        return this.selectedCount.total > 0 && this.canPublish;
      case 'unpublish':
        return this.selectedCount.total > 0 && this.canUnpublish;
      default:
        return this.selectedCount.total > 0;
    }
  }

  updateSelectedRow(documentType, changeEvent) {
    this.activeLegislationYear = changeEvent.activeLegislationYear;
    this.selectedCount[documentType] = changeEvent.count;
    // Accessing on a keyed index so that the constants can be used.
    this.selectedCount.total = this.selectedCount[Constants.documentTypes.CATEGORIZED];
    this.setPublishUnpublish();
  }

  setPublishUnpublish() {
    this.canPublish = false;
    this.canUnpublish = false;

    for (const document of this.categorizedDocumentTableData.data) {
      if (document.checkbox) {
        if (document.isPublished) {
          this.canUnpublish = true;
        } else {
          this.canPublish = true;
        }
      }

      if (this.canPublish && this.canUnpublish) {
        return;
      }
    }

  }

  paramsToCollectionFilters(params, name, collection, identifyBy) {
    delete this.filterForURL[name];
    delete this.filterForAPI[name];

    if (params[name] && collection) {
      const confirmedValues = [];
      // look up each value in collection
      const values = params[name].split(',');
      values.forEach(value => {
        const record = collection.find(item => item[identifyBy] === value);
        if (record) {
          confirmedValues.push(value);
        }
      });
      if (confirmedValues.length) {
        this.filterForURL[name] = confirmedValues.join(',');
        this.filterForAPI[name] = confirmedValues.join(',');
      }
    }
  }

  paramsToDateFilters(params, name) {
    this.filterForUI[name] = null;
    delete this.filterForURL[name];
    delete this.filterForAPI[name];

    if (params[name]) {
      this.filterForURL[name] = params[name];
      this.filterForAPI[name] = params[name];
      // NGB Date
      const date = DateTime.fromISO(params[name]).toJSDate();
      this.filterForUI[name] = {
        year: date.getFullYear(),
        month: date.getMonth() + 1,
        day: date.getDate()
      };
    }
  }

  setFiltersFromParams(params) {
    this.paramsToCollectionFilters(params, 'milestone', this.milestones, 'id');
    this.paramsToCollectionFilters(params, 'documentAuthorType', this.authors, 'id');
    this.paramsToCollectionFilters(params, 'type', this.types, 'id');
    this.paramsToCollectionFilters(params, 'projectPhase', this.projectPhases, 'id');

    this.paramsToDateFilters(params, 'datePostedStart');
    this.paramsToDateFilters(params, 'datePostedEnd');
  }

  collectionFilterToParams(params, name, identifyBy) {
    if (this.filterForUI[name].length) {
      const values = this.filterForUI[name].map(record => {
        return record[identifyBy];
      });
      params[name] = values.join(',');
    }
  }

  isNGBDate(date) {
    return date && date.year && date.month && date.day;
  }

  dateFilterToParams(params, name) {
    if (this.isNGBDate(this.filterForUI[name])) {
      const date = new Date(
        this.filterForUI[name].year,
        this.filterForUI[name].month - 1,
        this.filterForUI[name].day
      );
      params[name] = DateTime.fromJSDate(date).toISODate();
    }
  }

  setParamsFromFilters(params) {
    this.collectionFilterToParams(params, 'milestone', 'id');
    this.collectionFilterToParams(params, 'documentAuthorType', 'id');
    this.collectionFilterToParams(params, 'type', 'id');
    this.collectionFilterToParams(params, 'projectPhase', 'id');

    this.dateFilterToParams(params, 'datePostedStart');
    this.dateFilterToParams(params, 'datePostedEnd');
  }

  toggleFilter(name) {
    if (this.showFilters[name]) {
      this.updateCount(name);
      this.showFilters[name] = false;
    } else {
      Object.keys(this.showFilters).forEach(key => {
        if (this.showFilters[key]) {
          this.updateCount(key);
          this.showFilters[key] = false;
        }
      });
      this.showFilters[name] = true;
    }
  }

  isShowingFilter() {
    return Object.keys(this.showFilters).some(key => {
      return this.showFilters[key];
    });
  }

  clearAll() {
    Object.keys(this.filterForUI).forEach(key => {
      if (this.filterForUI[key]) {
        if (Array.isArray(this.filterForUI[key])) {
          this.filterForUI[key] = [];
        } else if (typeof this.filterForUI[key] === 'object') {
          this.filterForUI[key] = {};
        } else {
          this.filterForUI[key] = '';
        }
      }
    });
    this.updateCounts();
  }

  updateCount(name) {
    const getCount = n => {
      return Object.keys(this.filterForUI[n]).filter(
        k => this.filterForUI[n][k]
      ).length;
    };

    let num = 0;
    if (name === 'date') {
      num += this.isNGBDate(this.filterForUI.datePostedStart) ? 1 : 0;
      num += this.isNGBDate(this.filterForUI.datePostedEnd) ? 1 : 0;
    } else {
      num = getCount(name);
    }
    this.numFilters[name] = num;
  }

  updateCounts() {
    this.updateCount('milestone');
    this.updateCount('date');
    this.updateCount('documentAuthorType');
    this.updateCount('type');
    this.updateCount('projectPhase');
  }

  onPageChange(pageNumber: number) {
    window.scrollTo(0, 0);
    const params = this.terms.getParams();
    params['ms'] = new Date().getMilliseconds();
    params['dataset'] = this.terms.dataset;
    params['currentPageCategorized'] = pageNumber;
    params['sortByCategorized'] = this.tableParams.sortByCategorized;
    params['keywords'] = this.tableParams.keywords;
    params['pageSizeCategorized'] = this.categorizedDocumentTableData
      ? this.categorizedDocumentTableData.paginationData.pageSize
      : this.tableParams.pageSizeCategorized;
    this.setParamsFromFilters(params);

    this.router.navigate(['p', this.currentProject._id, 'project-documents', params]);
  }

  clearSelectedItem(filter: string, item: any) {
    this.filterForUI[filter] = this.filterForUI[filter].filter(option => option.id !== item.id);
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

  public readonly filterCompareWith = filterCompareWith;

}
