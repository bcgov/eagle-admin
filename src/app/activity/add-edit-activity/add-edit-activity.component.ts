import { ChangeDetectionStrategy, ChangeDetectorRef, Component, OnInit, DestroyRef, TemplateRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subject, catchError, distinctUntilChanged, finalize, forkJoin, map, of, shareReplay, switchMap, tap } from 'rxjs';
import { DatePipe } from '@angular/common';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { Router, RouterModule, ActivatedRoute } from '@angular/router';
import { EditorModule } from '@tinymce/tinymce-angular';
import { NgbDatepickerModule, NgbModal, NgbTimepickerModule } from '@ng-bootstrap/ng-bootstrap';
import { NgSelectModule } from '@ng-select/ng-select';
import { AbstractControl, UntypedFormArray, UntypedFormGroup, UntypedFormControl, Validators } from '@angular/forms';
import { ToastService } from 'src/app/services/toast.service';
import { UpdateImage } from 'src/app/models/recentActivity';
import { CommentPeriodService } from 'src/app/services/commentperiod.service';
import { DemiApiService } from 'src/app/services/demi-api.service';
import { DocumentService } from 'src/app/services/document.service';
import { ConfigService } from 'src/app/services/config.service';
import { LoggingService } from 'src/app/services/logging.service';
import { ProjectService } from 'src/app/services/project.service';
import { RecentActivityService, UpdateWrite } from 'src/app/services/recent-activity';
import { DEMI_INDEX_MAX_PAGE_SIZE, DEMI_MAX_PAGE_SIZE } from 'src/app/models/demi/demi-list';
import { DemiDocument } from 'src/app/models/demi/document';
import { DemiCommentPeriod } from 'src/app/models/demi/comment-period';
import { eagleWriteId } from 'src/app/models/demi/demi-ids';
import { LegacyProject, toLegacyProject } from 'src/app/models/demi/project-legacy';
import { updateParentId } from 'src/app/models/demi/update';
import { legacyDocumentRow, sourceFilters } from 'src/app/project/project-documents/document-edit/legacy-document-row';
import { Constants } from 'src/app/shared/utils/constants';
import { convertJSDateToNGBDate, convertFormGroupNGBDateToJSDate } from 'src/app/shared/utils/utils';
import { ConfirmComponent } from 'src/app/confirm/confirm.component';
import {
  CORPORATE_CATEGORY, IMAGES_MAX, PublishAction, SHORT_HEADLINE_MAX, SUMMARY_MAX, StatusFields, StatusLabel, UPDATE_CONFLICT_MESSAGE,
  documentId, httpUrlValidator, imageRowValidator, isConflict, keepStatusFields, listNames, publishFields, statusLabel, summaryOrFallback,
  updateRulesValidator
} from '../update-rules';
import { AddedImage, ImageRow, UpdateImageFieldComponent } from '../update-image-field/update-image-field.component';
import {
  IMAGE_MAX_MB, blocksPublish, captionLine, documentName, imageSrc, imageType, isPublicDocument, toUpdateImage
} from '../update-image-field/update-images';

const NO_FEATURED_TEXT = { featuredImageAlt: '', featuredImageCaption: '', featuredImageCredit: '' };

// DEMI checks an Update's images and attachments by document `id`, which differs from the Eagle `_id` on a
// DEMI-owned document. A fresh eagle-api upload has only `_id`, and its DEMI mirror takes that id.
const docKey = (doc: any): string => doc.id ?? doc._id;
// An older Update may store the Eagle id.
const isDocument = (doc: any, id: string | null): boolean => !!id && (docKey(doc) === id || doc._id === id);

interface PreviewImage { url: string; alt: string; caption: string }

interface ToDraft { label: string; message: string; keep: string }

/** Label and confirm text for moving a live Update back to draft. */
const TO_DRAFT: Partial<Record<StatusLabel, ToDraft>> = {
  Published: { label: 'Unpublish', message: 'It will be removed from the public site and moved to draft.', keep: 'Keep published' },
  Scheduled: { label: 'Unschedule', message: 'It will move to draft and will not go live on its date.', keep: 'Keep scheduled' }
};

@Component({
  selector: 'app-add-edit-activity',
  templateUrl: './add-edit-activity.component.html',
  styleUrl: './add-edit-activity.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe,
    FormsModule,
    ReactiveFormsModule,
    RouterModule,
    EditorModule,
    NgbDatepickerModule,
    NgbTimepickerModule,
    NgSelectModule,
    UpdateImageFieldComponent
  ]
})
export class AddEditActivityComponent implements OnInit {
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private toastService = inject(ToastService);
  private recentActivityService = inject(RecentActivityService);
  private projectService = inject(ProjectService);
  private commentPeriodService = inject(CommentPeriodService);
  private demiApi = inject(DemiApiService);
  private documentService = inject(DocumentService);
  private configService = inject(ConfigService);
  private logger = inject(LoggingService);
  private modalService = inject(NgbModal);
  private destroyRef = inject(DestroyRef);
  private _cdr = inject(ChangeDetectorRef);

  public myForm!: UntypedFormGroup;
  public isEditing = false;
  // private subscriptions: Subscription[] = [];
  public loading = true;
  /** Projects an update can point at: those with an Eagle id. */
  public projects: LegacyProject[] = [];
  public projectNotifications = [];
  public types = [];
  public activityTypes = Constants.activityTypes.map(type => type.name);
  public periods: DemiCommentPeriod[] = [];
  public activity: any;
  public typeIsPCP = false;
  public typeIsNotification = false;
  public typeIsProjectNotificationNews = false;
  public projectIsSelected = false;
  public statusText: StatusLabel = 'Draft';
  public documents: any[] = [];
  /** Public documents, plus non-public ones already attached so staff can still remove them. */
  public attachmentChoices: any[] = [];
  public imageDocuments: any[] = [];
  public documentsLoading = false;
  public documentsFailed = false;
  /** Every image document an image row may point at: project images, Update uploads, fresh uploads. */
  public readonly imageDocs = signal(new Map<string, any>());
  /** Previews that the public fetch URL cannot serve: fresh uploads and non-public documents. */
  public readonly imageSrcs = signal(new Map<string, string>());
  /** Ids whose private thumbnail is downloading. */
  private readonly srcsLoading = new Set<string>();
  private destroyed = false;
  public featuredRows: ImageRow[] = [];
  public photoRows: ImageRow[] = [];
  /** DEMI parent the image fields upload under; null until the project's DEMI id is known. */
  public readonly imageParent = signal<string | null>(null);
  public readonly featuredScanning = signal(false);
  public readonly photosScanning = signal(false);
  private readonly documentsFor = new Subject<{ projectId: string; source: string } | null>();

  public readonly shortHeadlineMax = SHORT_HEADLINE_MAX;
  public readonly summaryMax = SUMMARY_MAX;
  public readonly imagesMax = IMAGES_MAX;
  public readonly imageMaxMb = IMAGE_MAX_MB;
  public readonly corporate = CORPORATE_CATEGORY;
  public readonly categories = computed(() => listNames(this.configService.listsSignal(), 'updateCategory'));
  public readonly subjects = computed(() => listNames(this.configService.listsSignal(), 'updateSubject'));
  public minPublishDate = convertJSDateToNGBDate(new Date());
  public saving = false;
  private loadedProjectId: string | null = null;

  public get regionOptions(): string[] {
    return this.configService.regions;
  }

  public tinyMceSettings = {
    license_key: 'gpl',
    skin: false,
    browser_spellcheck: true,
    promotion: false,
    height: 240,
    plugins: ['lists', 'advlist', 'link'],
    toolbar: ['undo redo | formatselect | ' +
      ' bold italic backcolor | alignleft aligncenter ' +
      ' alignright alignjustify | bullist numlist outdent indent |' +
      ' removeformat | help'],
    // Pasted Word/Office markup keeps paragraphs, links, emphasis and lists,
    // but loses inline styles, mso-* and SCXW/BCX class noise.
    valid_styles: {},
    extended_valid_elements: 'span',
    invalid_elements: 'style,script',
    paste_preprocess: (_plugin: any, args: any) => {
      // Strip all inline style attributes from pasted content
      args.content = args.content
        .replace(/ style="[^"]*"/gi, '')
        .replace(/ style='[^']*'/gi, '')
        // Remove Word Online wrapper classes (SCXW*, BCX*, OutlineElement, MsoNormal, etc.)
        .replace(/ class="[^"]*"/gi, '')
        .replace(/ class='[^']*'/gi, '')
        // Remove lang and xml:lang attributes
        .replace(/ (lang|xml:lang)="[^"]*"/gi, '')
        // Remove data-contrast and other Word Online data attributes
        .replace(/ data-[a-zA-Z-]+="[^"]*"/gi, '')
        // Flatten Word Online wrappers: OutlineElement divs, TextRun spans, NormalTextRun spans
        // by unwrapping <div> and <span> tags that have no remaining attributes
        .replace(/<(div|span)(\s*\/?)>/gi, '')
        .replace(/<\/(div|span)>/gi, '');
    }
  };

  ngOnInit() {
    this.destroyRef.onDestroy(() => this.destroyed = true);
    this.watchProjectDocuments();
    this.configService.ensureListsLoaded();
    const activityId = this.route.snapshot.paramMap.get('activityId');
    if (activityId) {
      this.recentActivityService.getNative(activityId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(row => {
        this.isEditing = true;
        const data = { ...row, project: updateParentId(row) };
        this.buildForm(data);
        this.activity = data;
        this.statusText = statusLabel(data);
        // Type first: it decides which document source updateProject() loads from.
        this.updateType();
        this.updateProject();
      });
    } else {
      this.buildForm({
        'headline': '',
        'content': '',
        'project': '',
        'projectLocation': '',
        'pinned': false,
        'notificationName': '',
        'type': '',
        'pcp': '',
        'contentUrl': '',
        'documentUrl': '',
        'complianceAndEnforcement': false,
        'regions': [],
        'attachments': []
      });
    }

    this.projectService.list({ pageSize: DEMI_MAX_PAGE_SIZE }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.projects = page.rows.filter(row => row.eagleId).map(toLegacyProject);
        this.loading = false;
        this._cdr.markForCheck();
      },
      error: () => { this.loading = false; this._cdr.markForCheck(); }
    });

    // A project notification's DEMI id is its Eagle id.
    this.demiApi.list<{ id: string; name: string }>('notifications', { pageSize: DEMI_MAX_PAGE_SIZE, sort: 'name' })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => { this.projectNotifications = page.rows.map(row => ({ _id: row.id, name: row.name })); },
        error: error => this.logger.warn('Project notification list failed', 'AddEditActivityComponent', error)
      });
  }

  onCancel() {
    this.router.navigate(['/activity']);
  }

  public canSchedule(): boolean {
    const scheduled = this.myForm && this.scheduledDate();
    return !!scheduled && scheduled > new Date();
  }

  public get publishLater(): boolean {
    return this.myForm.get('publishWhen')!.value === 'later';
  }

  /** Drafts and scheduled Updates pick when to go live; published and archived ones keep their date. */
  public get choosesPublishTime(): boolean {
    return this.statusText === 'Draft' || this.statusText === 'Scheduled';
  }

  public get primaryAction(): { label: string; action: PublishAction | 'keep' } {
    if (this.statusText === 'Published') {
      return { label: 'Update', action: 'keep' };
    }
    if (this.statusText === 'Archived') {
      return { label: 'Save', action: 'keep' };
    }
    return this.publishLater ? { label: 'Schedule', action: 'schedule' } : { label: 'Publish', action: 'publish' };
  }

  /** Set when saving as a draft takes a live Update off its schedule or the public site. */
  public get toDraft(): ToDraft | undefined {
    return TO_DRAFT[this.statusText];
  }

  /** Null unless scheduling with a full date and time; a cleared timepicker is null too. */
  private scheduledDate(): Date | null {
    const date = this.myForm.get('publishDate')!.value;
    const time = this.myForm.get('publishTime')!.value;
    if (!this.publishLater || !date || !time) {
      return null;
    }
    const picked = convertFormGroupNGBDateToJSDate(date, time);
    const stored = this.activity?.publishDate ? new Date(this.activity.publishDate) : null;
    // The timepicker has no seconds; an unchanged minute keeps the stored instant.
    return stored && Math.floor(stored.getTime() / 60000) * 60000 === picked.getTime() ? stored : picked;
  }

  public save(action: PublishAction | 'keep') {
    const toDraft = this.toDraft;
    if (action === 'draft' && toDraft) {
      const modalRef = this.modalService.open(ConfirmComponent, { backdrop: 'static' });
      modalRef.componentInstance.title = `${toDraft.label} this Update?`;
      modalRef.componentInstance.message = toDraft.message;
      modalRef.componentInstance.okOnly = false;
      modalRef.componentInstance.okLabel = toDraft.label;
      modalRef.componentInstance.cancelLabel = toDraft.keep;
      modalRef.result.then(ok => ok && this.send(action)).catch(() => { /* dismissed */ });
      return;
    }
    this.send(action);
  }

  private send(action: PublishAction | 'keep') {
    const form = this.myForm.controls;
    const type = form.type.value;
    const imageDoc = form.featuredImageDocument.value;
    const scheduled = this.scheduledDate();
    let statusFields: StatusFields;
    try {
      statusFields = action === 'keep' ? keepStatusFields(this.activity, scheduled) : publishFields(action, scheduled);
    } catch (e) {
      this.toastService.error((e as Error).message);
      return;
    }
    const projectId = form.project.value || null;
    const activity: UpdateWrite = {
      id: this.isEditing ? this.activity.id : undefined,
      _etag: this.isEditing ? this.activity._etag : undefined,
      headline: form.headline.value,
      content: form.content.value,
      // An unchanged parent stays out: DEMI refuses a projectId it does not hold, which an old row may carry.
      projectId: !this.isEditing || projectId !== this.activity.project ? projectId : undefined,
      type,
      pcp: form.pcp.value || null,
      notificationName: type === 'Project Notification Public Comment Period' ? form.notificationName.value : null,
      contentUrl: form.contentUrl.value,
      documentUrl: form.documentUrl.value,
      complianceAndEnforcement: form.complianceAndEnforcement.value,
      category: form.category.value,
      shortHeadline: form.shortHeadline.value,
      summary: form.summary.value,
      featuredImage: imageDoc ? toUpdateImage({
        document: imageDoc, alt: form.featuredImageAlt.value, caption: form.featuredImageCaption.value, credit: form.featuredImageCredit.value
      }) : null,
      images: this.images.getRawValue().map(toUpdateImage),
      attachments: form.attachments.value || [],
      regions: form.regions.value || [],
      location: form.location.value,
      engagementUrl: form.engagementUrl.value?.trim() || null,
      subject: form.category.value === CORPORATE_CATEGORY ? form.subject.value : null,
      ...statusFields
    };
    // The flag is set only when an Update is added; an edit leaves the stored value alone.
    if (this.isEditing) {
      delete activity.complianceAndEnforcement;
    }

    this.saving = true;
    const request = this.isEditing ? this.recentActivityService.save(activity) : this.recentActivityService.add(activity);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.toastService.success('Update saved.');
        this.router.navigate(['/activity']);
      },
      error: (error: Error) => {
        this.saving = false;
        this.toastService.error(isConflict(error) ? UPDATE_CONFLICT_MESSAGE : `Update not saved: ${error.message}`);
        this._cdr.markForCheck();
      }
    });
  }

  public openPreview(template: TemplateRef<unknown>) {
    this.modalService.open(template, { size: 'lg', scrollable: true, ariaLabelledBy: 'updatePreviewTitle' });
  }

  public get previewSummary(): string {
    return summaryOrFallback(this.myForm.get('summary')!.value, this.myForm.get('content')!.value);
  }

  public get previewImage(): PreviewImage | null {
    const form = this.myForm.controls;
    const url = this.imageUrl(form.featuredImageDocument.value);
    return url ? {
      url, alt: form.featuredImageAlt.value,
      caption: captionLine({ caption: form.featuredImageCaption.value, credit: form.featuredImageCredit.value })
    } : null;
  }

  public get previewImages(): PreviewImage[] {
    return this.images.getRawValue()
      .map(row => ({ url: this.imageUrl(row.document), alt: row.alt, caption: captionLine(row) }))
      .filter((row): row is PreviewImage => !!row.url);
  }

  private imageUrl(id: string | null): string | null {
    return imageSrc(id, this.imageDocs(), this.imageSrcs());
  }

  /** Picked images and attachments the public cannot see. The API refuses to publish an Update that shows them. */
  public get nonPublicImages(): string[] {
    const attachments = this.attachedIds().map(id => this.documents.find(doc => isDocument(doc, id)));
    return [...this.pickedImageIds().map(id => this.imageDocs().get(id)), ...attachments].filter(blocksPublish).map(documentName);
  }

  /** nonPublicImages cannot vouch for an attachment missing from the loaded documents: still loading, failed, or past the newest 500. */
  public get attachmentsUnchecked(): boolean {
    const ids = this.attachedIds();
    return ids.length > 0 && (this.documentsLoading || ids.some(id => !this.documents.some(doc => isDocument(doc, id))));
  }

  private attachedIds(): string[] {
    return (this.myForm.get('attachments')!.value || []).map(documentId);
  }

  private pickedImageIds(): string[] {
    return [this.myForm.get('featuredImageDocument')!.value, ...this.images.getRawValue().map(row => row.document)].filter(Boolean);
  }

  /** Some picked image has no alt text, so the form is invalid until it gets one. */
  public get altNeeded(): boolean {
    return this.myForm.hasError('altRequired') || this.images.controls.some(row => row.hasError('altRequired'));
  }

  /** The primary action leaves the Update live, so its images must be public. */
  public get primaryGoesLive(): boolean {
    const action = this.primaryAction.action;
    return action === 'publish' || action === 'schedule' || this.statusText === 'Published' || this.statusText === 'Scheduled';
  }

  /** Rebuild the row arrays the image fields show. Call after every change to the picked images. */
  private syncImageRows() {
    const form = this.myForm.controls;
    const row = (control: (name: string) => AbstractControl, prefix = '') => ({
      document: control(prefix ? `${prefix}Document` : 'document') as UntypedFormControl,
      alt: control(prefix ? `${prefix}Alt` : 'alt') as UntypedFormControl,
      caption: control(prefix ? `${prefix}Caption` : 'caption') as UntypedFormControl,
      credit: control(prefix ? `${prefix}Credit` : 'credit') as UntypedFormControl
    });
    this.featuredRows = form.featuredImageDocument.value ? [row(name => form[name], 'featuredImage')] : [];
    this.photoRows = this.images.controls.map(group => row(name => group.get(name)!));
    this.releaseImageSrcs();
    this._cdr.markForCheck();
  }

  public get images(): UntypedFormArray {
    return this.myForm.get('images') as UntypedFormArray;
  }

  private imageRow(image?: Partial<UpdateImage>): UntypedFormGroup {
    return new UntypedFormGroup({
      'document': new UntypedFormControl(documentId(image?.document)),
      'alt': new UntypedFormControl(image?.alt || ''),
      'caption': new UntypedFormControl(image?.caption || ''),
      'credit': new UntypedFormControl(image?.credit || '')
    }, { validators: imageRowValidator });
  }

  public addFeaturedImage([image]: AddedImage[]) {
    this.addImageDocs([image]);
    this.myForm.patchValue({ featuredImageDocument: docKey(image.doc), ...NO_FEATURED_TEXT });
    this.syncImageRows();
    this.loadPrivateThumbnails([docKey(image.doc)]);
  }

  public removeFeaturedImage() {
    this.myForm.patchValue({ featuredImageDocument: null, ...NO_FEATURED_TEXT });
    this.syncImageRows();
  }

  public addPhotos(added: AddedImage[]) {
    // Never drops in practice: the field caps adds at remaining(), which counts uploads in flight.
    const room = added.slice(0, IMAGES_MAX - this.images.length);
    this.addImageDocs(room);
    room.forEach(({ doc }) => this.images.push(this.imageRow({ document: docKey(doc) })));
    this.syncImageRows();
    this.loadPrivateThumbnails(room.map(({ doc }) => docKey(doc)));
  }

  public moveImage({ index, step }: { index: number; step: -1 | 1 }) {
    const row = this.images.at(index);
    this.images.removeAt(index, { emitEvent: false });
    this.images.insert(index + step, row);
    this.syncImageRows();
  }

  public removeImage(index: number) {
    this.images.removeAt(index);
    this.syncImageRows();
  }

  private addImageDocs(added: AddedImage[]) {
    this.rememberDocs(added.map(({ doc }) => doc));
    added.forEach(({ doc, src }) => src && this.setImageSrc(docKey(doc), src));
  }

  private setImageSrc(id: string, url: string) {
    this.imageSrcs.update(current => new Map(current).set(id, url));
  }

  /** Drop previews no row shows any more. */
  private releaseImageSrcs() {
    const picked = new Set(this.pickedImageIds());
    if ([...this.imageSrcs().keys()].some(id => !picked.has(id))) {
      this.imageSrcs.update(current => new Map([...current].filter(([id]) => picked.has(id))));
    }
  }

  private rememberDocs(docs: any[]) {
    if (docs.length) {
      this.imageDocs.update(current => new Map([...current, ...docs.map(doc => [docKey(doc), doc] as [string, any])]));
    }
  }

  /** The admin fetch URL needs no token only for public documents; the rest show from a presigned DEMI URL. */
  private loadPrivateThumbnails(ids = this.pickedImageIds()) {
    ids
      .filter(id => !this.imageSrcs().has(id) && !this.srcsLoading.has(id) && !isPublicDocument(this.imageDocs().get(id)))
      .forEach(id => {
        this.srcsLoading.add(id);
        this.documentService.downloadUrlNative(id)
          .pipe(finalize(() => this.srcsLoading.delete(id)))
          .subscribe(url => {
            // The form may be gone or the image removed while the URL loaded; with no URL the row shows the placeholder.
            if (url && !this.destroyed && this.pickedImageIds().includes(id)) {
              this.setImageSrc(id, url);
              this._cdr.markForCheck();
            }
          });
      });
  }

  public updateCategory() {
    this.myForm.updateValueAndValidity();
    this._cdr.markForCheck();
  }

  public updateType(userChange = false) {
    // Loading a saved row keeps its project and pcp; only a user's type change clears them.
    const off = (name: string) => userChange
      ? this.myForm.controls[name].reset({ value: '', disabled: true })
      : this.myForm.controls[name].disable();
    // Clear all conditional validators before applying new ones for current type
    ['project', 'pcp', 'documentUrl', 'notificationName'].forEach(field => {
      this.myForm.get(field)!.clearValidators();
      this.myForm.get(field)!.updateValueAndValidity();
    });

    if (this.myForm.get('type')!.value === this.activityTypes[0]) { // PCP
      this.typeIsPCP = true;
      this.typeIsNotification = false;
      this.typeIsProjectNotificationNews = false;
      // pcp stays disabled until periods load — prevents black bar on empty select
      off('pcp');
      this.myForm.get('project')!.enable();
      this.myForm.get('project')!.setValidators(Validators.required);
      this.myForm.get('pcp')!.setValidators(Validators.required);
      this.myForm.get('project')!.updateValueAndValidity();
      this.myForm.get('pcp')!.updateValueAndValidity();
    } else if (this.myForm.get('type')!.value === this.activityTypes[1]) { // Notification
      this.typeIsNotification = true;
      this.typeIsPCP = false;
      this.typeIsProjectNotificationNews = false;
      off('project');
      off('pcp');
      this.myForm.get('documentUrl')!.setValidators(Validators.required);
      this.myForm.get('notificationName')!.setValidators(Validators.required);
      this.myForm.get('documentUrl')!.updateValueAndValidity();
      this.myForm.get('notificationName')!.updateValueAndValidity();
    } else if (this.myForm.get('type')!.value === this.activityTypes[3]) { //  projectNotificationNews
      this.typeIsNotification = false;
      this.typeIsPCP = false;
      this.typeIsProjectNotificationNews = true;
      this.myForm.get('project')!.enable();
      off('pcp');
      this.myForm.get('project')!.setValidators(Validators.required);
      this.myForm.get('project')!.updateValueAndValidity();
    } else { // News
      this.typeIsPCP = false;
      this.typeIsNotification = false;
      this.typeIsProjectNotificationNews = false;
      this.myForm.get('project')!.enable();
      off('pcp');
    }
    this.myForm.updateValueAndValidity();
    // A type change can reset the project or its document source; updateProject() owns both.
    if (userChange) {
      this.updateProject();
    }
    this._cdr.markForCheck();
  }

  public updateProject() {
    const currentProjectId = this.myForm.get('project')!.value || null;
    const projectChanged = currentProjectId !== this.loadedProjectId;
    if (this.loadedProjectId && projectChanged) {
      // Picked documents belong to the previous project.
      this.myForm.patchValue({ featuredImageDocument: null, ...NO_FEATURED_TEXT, attachments: [] });
      this.images.clear();
      this.syncImageRows();
    }
    this.loadedProjectId = currentProjectId;
    if (!currentProjectId) {
      this.projectIsSelected = false;
      this.documentsFor.next(null);
      this._cdr.markForCheck();
    } else {
      this.projectIsSelected = true;
      this._cdr.markForCheck();
      if (this.typeIsPCP) {
        this.loadPcpsForProject(currentProjectId);
      }
      if (projectChanged) {
        this.loadProjectLocation(currentProjectId);
      }
      this.loadProjectDocuments(currentProjectId);
    }
  }

  public loadProjectDocuments(projectId: string) {
    this.documentsFor.next({ projectId, source: this.typeIsProjectNotificationNews ? 'PROJECT-NOTIFICATION' : 'PROJECT' });
  }

  /** Loads documents for the latest project only; a newer pick cancels the older search. */
  private watchProjectDocuments() {
    // Newest 500 of the parent's documents of one source: DEMI sorts in its search index, which pages at most 500. Null marks a failed search.
    const search = (parentId: string | null, source: string): Observable<any[] | null> => parentId
      ? this.demiApi.list<DemiDocument>('documents', { pageSize: DEMI_INDEX_MAX_PAGE_SIZE, sort: '-datePosted', filters: sourceFilters(parentId, source) })
        .pipe(
          map(page => page.rows.map(legacyDocumentRow)),
          catchError(error => {
            this.logger.warn(`Project ${source} document search failed`, 'AddEditActivityComponent', error);
            return of(null);
          })
        )
      : of(null);
    this.documentsFor.pipe(
      // A type change keeps the project; search again only when the project or document source changes.
      distinctUntilChanged((a, b) => a?.projectId === b?.projectId && a?.source === b?.source),
      switchMap(request => {
        this.documentsLoading = !!request;
        this.documentsFailed = false;
        this.imageParent.set(null);
        this._cdr.markForCheck();
        // The list leaves out Update-form images and stops at 500, so picks the form does not know yet are read by id.
        const unknown = [...this.pickedImageIds().filter(id => !this.imageDocs().has(id)), ...this.attachedIds()];
        return request
          ? forkJoin([
            this.documentParent(request.projectId, request.source).pipe(
              tap(parentId => this.imageParent.set(parentId)),
              switchMap(parentId => search(parentId, request.source))
            ),
            this.documentService.byIdsNative(unknown).pipe(map(rows => rows.map(legacyDocumentRow)))
          ])
          : of([[], []]);
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(([docs, picked]) => {
      this.documentsFailed = docs === null;
      const listed = docs ?? [];
      const attached = this.attachedIds();
      const olderAttachments = picked.filter(row =>
        attached.some(id => isDocument(row, id)) && !listed.some(doc => isDocument(doc, docKey(row))));
      this.setDocuments(listed, olderAttachments);
      this.rememberDocs([...this.imageDocuments, ...picked]);
      this.toDemiDocumentIds();
      this.documentsLoading = false;
      this.loadPrivateThumbnails();
      this._cdr.markForCheck();
    });
  }

  /** Rewrites picked ids that name a loaded document by its Eagle id to its DEMI id, the one DEMI checks. */
  private toDemiDocumentIds() {
    const known = [...this.documents, ...this.imageDocs().values()];
    const demiId = (id: string | null) => (id && known.find(doc => doc.id && doc._id === id)?.id) || id;
    const form = this.myForm.controls;
    form.attachments.setValue((form.attachments.value || []).map((id: any) => demiId(documentId(id))), { emitEvent: false });
    form.featuredImageDocument.setValue(demiId(form.featuredImageDocument.value), { emitEvent: false });
    this.images.controls.forEach(row => row.get('document')!.setValue(demiId(row.get('document')!.value), { emitEvent: false }));
    this.syncImageRows();
  }

  /** Older attachments, read by id, are offered as attachments only, not as images to pick. */
  private setDocuments(listed: any[], olderAttachments: any[]) {
    this.documents = [...listed, ...olderAttachments];
    const attached = this.attachedIds();
    this.attachmentChoices = this.documents.filter(doc => isPublicDocument(doc) || attached.some(id => isDocument(doc, id)));
    this.imageDocuments = listed.filter(d =>
      d.internalMime ? d.internalMime.startsWith('image/') : !!imageType(d.documentFileName || ''));
  }

  /** DEMI parent id for a document search: a project notification's id is the same in both; a project has its own. */
  private documentParent(eagleId: string, source: string): Observable<string | null> {
    return source === 'PROJECT-NOTIFICATION' ? of(eagleId) : this.demiProject(eagleId).pipe(map(project => project?.demiId ?? null));
  }

  private readonly demiProjects = new Map<string, Observable<LegacyProject | null>>();

  /** The DEMI project for an Eagle project id: from the loaded list, else `GET /projects/<eagleId>`; null when there is none. */
  private demiProject(eagleId: string): Observable<LegacyProject | null> {
    const listed = this.projects.find(project => project._id === eagleId);
    if (listed) {
      return of(listed);
    }
    if (!this.demiProjects.has(eagleId)) {
      this.demiProjects.set(eagleId, this.projectService.getNative(eagleId).pipe(
        map(toLegacyProject),
        catchError(() => of(null)),
        shareReplay(1)
      ));
    }
    return this.demiProjects.get(eagleId)!;
  }

  public loadProjectLocation(projectId: string) {
    this.demiProject(projectId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(project => {
        if (project) {
          this.myForm.controls['projectLocation'].setValue(project.location);
          this._cdr.markForCheck();
        }
      });
  }

  public loadPcpsForProject(projectId: string) {
    this.demiProject(projectId)
      .pipe(
        switchMap(project => project ? this.commentPeriodService.listByProject(project.demiId, { pageSize: DEMI_MAX_PAGE_SIZE }) : of({ rows: [] })),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(page => {
        // DEMI matches an update's pcp against the period's DEMI id.
        this.periods = page.rows;
        // Keep the PCP selection when the loaded periods still hold it (a project switch clears it).
        // An older row may store the period's Eagle id instead.
        const currentPcp = this.myForm.controls['pcp'].value || (this.isEditing ? this.activity?.pcp : '');
        const kept = this.periods.find(p => p.id === currentPcp) ?? this.periods.find(p => currentPcp && eagleWriteId(p) === currentPcp);
        this.myForm.controls['pcp'].setValue(kept ? kept.id : '');
        // Enable pcp select only when periods exist — prevents black bar on empty select
        if (this.typeIsPCP && this.periods.length > 0) {
          this.myForm.get('pcp')!.enable();
        } else {
          this.myForm.controls['pcp'].reset({ value: '', disabled: true });
        }
        this._cdr.markForCheck();
      });
  }

  buildForm(data: any) {
    const published = data.publishDate ? new Date(data.publishDate) : null;
    const today = new Date();
    // A stored date before today must not fail the picker's minDate check, or the row cannot be saved.
    this.minPublishDate = convertJSDateToNGBDate(published && published < today ? published : today);
    this.myForm = new UntypedFormGroup({
      'headline': new UntypedFormControl(data.headline, Validators.required),
      'content': new UntypedFormControl(data.content, Validators.required),
      'project': new UntypedFormControl(data.project),
      'projectLocation': new UntypedFormControl({ value: data.projectLocation, disabled: true }),
      'type': new UntypedFormControl(data.type, Validators.required),
      'pcp': new UntypedFormControl({ value: data.pcp, disabled: true }),
      'notificationName': new UntypedFormControl(data.notificationName),
      'contentUrl': new UntypedFormControl(data.contentUrl),
      // For project notification this is the url
      'documentUrl': new UntypedFormControl(data.documentUrl),
      'complianceAndEnforcement': new UntypedFormControl(data.complianceAndEnforcement ? true : false),
      // Rows from before categories existed stay editable without one.
      'category': new UntypedFormControl(data.category || null, this.isEditing ? null : Validators.required),
      'shortHeadline': new UntypedFormControl(data.shortHeadline || '', Validators.maxLength(SHORT_HEADLINE_MAX)),
      'summary': new UntypedFormControl(data.summary || '', Validators.maxLength(SUMMARY_MAX)),
      'featuredImageDocument': new UntypedFormControl(documentId(data.featuredImage?.document)),
      'featuredImageAlt': new UntypedFormControl(data.featuredImage?.alt || ''),
      'featuredImageCaption': new UntypedFormControl(data.featuredImage?.caption || ''),
      'featuredImageCredit': new UntypedFormControl(data.featuredImage?.credit || ''),
      'images': new UntypedFormArray((data.images || []).map((image: UpdateImage) => this.imageRow(image)),
        Validators.maxLength(IMAGES_MAX)),
      'attachments': new UntypedFormControl(data.attachments || []),
      'regions': new UntypedFormControl(data.regions || []),
      'location': new UntypedFormControl(data.location || ''),
      'engagementUrl': new UntypedFormControl(data.engagementUrl || '', httpUrlValidator),
      'subject': new UntypedFormControl(data.subject || null),
      'publishWhen': new UntypedFormControl(published && published > today ? 'later' : 'now'),
      'publishDate': new UntypedFormControl(published ? convertJSDateToNGBDate(published) : null),
      'publishTime': new UntypedFormControl(
        published ? { hour: published.getHours(), minute: published.getMinutes() } : { hour: 9, minute: 0 }),
    }, { validators: updateRulesValidator });
    this.syncImageRows();
  }
}
