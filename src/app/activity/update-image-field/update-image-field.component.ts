import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { outputFromObservable, toObservable } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { EMPTY, Observable, Subscription, catchError, distinctUntilChanged, interval, of, startWith, switchMap, takeWhile } from 'rxjs';
import { isEagleId } from 'src/app/models/demi/demi-ids';
import { DemiUploadStatus } from 'src/app/models/demi/document';
import { FileUploadComponent } from 'src/app/file-upload/file-upload.component';
import { DocumentService } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { UpdateImagePickerComponent } from '../update-image-picker/update-image-picker.component';
import { IMAGE_CAPTION_MAX, IMAGE_CREDIT_MAX } from '../update-rules';
import {
  IMAGE_MAX_MB, IMAGE_TYPES, UPDATE_IMAGE_SOURCE, blocksPublish, documentName, imageSrc, imageType, isPublicDocument
} from './update-images';

export interface ImageRow {
  document: FormControl;
  alt: FormControl;
  caption: FormControl;
  credit: FormControl;
}

export interface AddedImage {
  doc: any;
  /** Local preview of a file just uploaded. */
  src?: string;
}

type ImageStatus = 'scanning' | 'notPublic' | 'goesPublic' | null;

/** How often an image in the virus scan is checked again. */
export const SCAN_POLL_MS = 15000;

interface Blocked {
  name: string;
  reason: string;
}

interface Upload {
  file: File;
  src: string | null;
  progress: number;
  error: string | null;
  sub?: Subscription;
  reader?: FileReader;
}

@Component({
  selector: 'app-update-image-field',
  templateUrl: './update-image-field.component.html',
  styleUrl: './update-image-field.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ReactiveFormsModule, FileUploadComponent]
})
export class UpdateImageFieldComponent {
  private documentService = inject(DocumentService);
  private logger = inject(LoggingService);
  private modalService = inject(NgbModal);
  private host: HTMLElement = inject(ElementRef).nativeElement;

  idPrefix = input.required<string>();
  heading = input.required<string>();
  help = input('');
  max = input(1);
  rows = input<ImageRow[]>([]);
  docs = input(new Map<string, any>());
  srcs = input(new Map<string, string>());
  /** Project image documents staff can pick. */
  choices = input<any[]>([]);
  choicesLoading = input(false);
  choicesFailed = input(false);
  /** DEMI id of the Update's project or project notification; uploads go under it. */
  projectId = input<string | null>(null);

  added = output<AddedImage[]>();
  removed = output<number>();
  moved = output<{ index: number; step: -1 | 1 }>();

  readonly uploads = signal<Upload[]>([]);
  readonly status = signal('');
  /** Image ids still in the virus scan. DEMI refuses to publish an Update that shows one. */
  readonly scanning = signal<ReadonlySet<string>>(new Set());
  /** Images the virus scan blocked; each was taken off the Update. */
  readonly blocked = signal<Blocked[]>([]);
  /** True while any image of this field is in the virus scan. */
  readonly scanningChange = outputFromObservable(toObservable(computed(() => this.scanning().size > 0)).pipe(distinctUntilChanged()));
  readonly multiple = computed(() => this.max() > 1);
  readonly remaining = computed(() => this.max() - this.rows().length - this.uploads().filter(u => !u.error).length);
  readonly attachedIds = computed(() => new Set(this.rows().map(row => row.document.value)));
  /** Help text ids for the add buttons. */
  readonly addHelpIds = computed(() => [this.help() ? `${this.idPrefix()}Help` : '', `${this.idPrefix()}ChooseHelp`].join(' ').trim());
  readonly accept = [...new Set(IMAGE_TYPES.values())].join(',');
  readonly captionMax = IMAGE_CAPTION_MAX;
  readonly creditMax = IMAGE_CREDIT_MAX;
  public pending: File[] = [];
  private readonly scans = new Map<string, Subscription>();
  /** Ids checked once already; a settled or unreadable image is not checked again. */
  private readonly watched = new Set<string>();
  /** Ids this field uploaded; the form knows their documents, but DEMI does not serve them until the scan clears them. */
  private readonly uploadedIds = new Set<string>();

  constructor() {
    // Uploads in flight belong to the project they started on.
    effect(() => {
      this.projectId();
      untracked(() => this.clearUploads());
    });
    // A row whose document DEMI does not return may still be in the scan, as may one this field just uploaded.
    effect(() => {
      const ids = new Set(this.rows().map(row => row.document.value as string | null).filter((id): id is string => !!id));
      const unknown = (id: string) => !this.choicesLoading() && !this.docs().has(id) && !isEagleId(id);
      untracked(() => {
        [...this.scans.keys()].filter(id => !ids.has(id)).forEach(id => this.unwatch(id));
        [...ids].filter(id => !this.watched.has(id) && (this.uploadedIds.has(id) || unknown(id))).forEach(id => this.watch(id));
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.clearUploads();
      [...this.scans.keys()].forEach(id => this.unwatch(id));
    });
  }

  id(index: number, part: string): string {
    return this.multiple() ? `${this.idPrefix()}${index}${part}` : `${this.idPrefix()}${part}`;
  }

  docOf(row: ImageRow): any {
    return this.docs().get(row.document.value);
  }

  src(row: ImageRow): string | null {
    return imageSrc(row.document.value, this.docs(), this.srcs());
  }

  name(doc: any): string {
    return documentName(doc) || 'Image';
  }

  /** Publish status note for a row's document, if it needs one. */
  statusOf(row: ImageRow): ImageStatus {
    if (this.scanning().has(row.document.value)) {
      return 'scanning';
    }
    const doc = this.docOf(row);
    if (blocksPublish(doc)) {
      return 'notPublic';
    }
    return doc?.documentSource === UPDATE_IMAGE_SOURCE && !isPublicDocument(doc) ? 'goesPublic' : null;
  }

  altMissing(row: ImageRow): boolean {
    return !!row.document.value && !(row.alt.value || '').trim() && (row.alt.touched || row.alt.dirty);
  }

  altDescribedBy(row: ImageRow, index: number, status: ImageStatus): string | null {
    const ids = [
      status ? this.id(index, 'Status') : '',
      this.altMissing(row) ? this.id(index, 'AltError') : ''
    ].filter(Boolean);
    return ids.length ? ids.join(' ') : null;
  }

  onFiles(files: File[]) {
    const picked = [...files];
    this.pending = [];
    const project = this.projectId();
    if (!project) {
      return;
    }
    const started: Upload[] = picked.map(file => {
      const error = imageType(file.name) !== file.type ? 'Not a JPG, PNG, WebP or GIF image, or its name does not match its type.'
        : file.size > IMAGE_MAX_MB * 1024 * 1024 ? `Larger than ${IMAGE_MAX_MB} MB.` : null;
      return { file, error, progress: 0, src: null };
    });
    this.uploads.update(list => [...list, ...started]);
    started.filter(item => !item.error).forEach(item => {
      this.preview(item);
      this.upload(item, project);
    });
    const failed = started.filter(item => item.error);
    const uploading = started.length - failed.length;
    this.status.set([
      uploading ? `Uploading ${uploading} ${uploading === 1 ? 'file' : 'files'}.` : '',
      ...failed.map(item => `${item.file.name}: ${item.error}`)
    ].join(' ').trim());
  }

  /**
   * Reads the file as a data: URL; the deployed CSP allows data: images but not blob: ones.
   * Removing the upload aborts the read; a failed read keeps the placeholder.
   */
  private preview(item: Upload) {
    const reader = item.reader = new FileReader();
    reader.onload = () => typeof reader.result === 'string' && this.patch(item, { src: reader.result });
    reader.onerror = () => this.logger.warn(`Could not preview ${item.file.name}`, 'UpdateImageFieldComponent', reader.error);
    reader.readAsDataURL(item.file);
  }

  private upload(item: Upload, projectId: string) {
    const now = new Date().toISOString();
    const fields = {
      documentFileName: item.file.name, documentSource: UPDATE_IMAGE_SOURCE, displayName: item.file.name, dateUploaded: now, datePosted: now
    } as const;
    item.sub = this.documentService.upload(item.file, { projectId, fields }).subscribe({
      next: event => event.kind === 'progress' ? this.patch(item, { progress: event.percent }) : this.uploaded(item, event.document),
      error: (e: Error) => this.failed(item, e.message)
    });
  }

  /** Checks the image until the scan settles it. A blocked image leaves the Update with its reason shown. */
  private watch(id: string) {
    this.watched.add(id);
    this.scanning.update(ids => new Set(ids).add(id));
    const sub = interval(SCAN_POLL_MS).pipe(
      startWith(0),
      switchMap(() => this.documentService.statusOf(id).pipe(catchError(error => this.unread(error)))),
      takeWhile(scan => scan?.scanStatus === 'pending', true)
    ).subscribe(scan => {
      if (scan?.scanStatus !== 'pending') {
        this.settled(id, scan);
      }
    });
    if (!sub.closed) {
      this.scans.set(id, sub);
    }
  }

  // 404: not an intake upload, so nothing to wait for. Any other failure (ApiService logged it) skips this check; the next one retries.
  private unread(error: { status?: number }): Observable<null> {
    return error?.status === 404 ? of(null) : EMPTY;
  }

  private settled(id: string, scan: DemiUploadStatus | null) {
    this.unwatch(id);
    if (scan?.scanStatus !== 'rejected') {
      return;
    }
    const index = this.rows().findIndex(row => row.document.value === id);
    const name = this.name(this.docs().get(id));
    this.blocked.update(list => [...list, { name, reason: scan.scanRejectReason || 'no reason given' }]);
    this.status.set(`${name} was blocked by the virus scan and taken off this Update.`);
    if (index >= 0) {
      this.removed.emit(index);
    }
  }

  private unwatch(id: string) {
    this.scans.get(id)?.unsubscribe();
    this.scans.delete(id);
    this.uploadedIds.delete(id);
    if (this.scanning().has(id)) {
      this.scanning.update(ids => new Set([...ids].filter(other => other !== id)));
    }
  }

  private uploaded(item: Upload, doc: any) {
    const index = this.rows().length;
    // A read still running loses the race; the form then previews the saved document instead.
    this.drop(item);
    this.uploads.update(list => list.filter(u => u !== item));
    this.status.set(`Uploaded ${item.file.name}. Add its alt text.`);
    this.uploadedIds.add(doc.id);
    this.added.emit([{ doc: { documentSource: UPDATE_IMAGE_SOURCE, read: [], ...doc }, src: item.src ?? undefined }]);
    // Leave focus alone while staff work elsewhere on the page.
    const active = document.activeElement;
    if (!active || active === document.body || this.host.contains(active)) {
      this.focusLater(this.id(index, 'Alt'));
    }
  }

  private failed(item: Upload, reason: string) {
    this.patch(item, { error: `Upload failed. ${reason}` });
    this.status.set(`${item.file.name}: upload failed.`);
  }

  private patch(item: Upload, change: Partial<Upload>) {
    Object.assign(item, change);
    this.uploads.update(list => [...list]);
  }

  dismiss(item: Upload) {
    this.drop(item);
    this.uploads.update(list => list.filter(u => u !== item));
    // With no slots left the upload area is not rendered; fall back to the last Remove button, else the heading.
    const rows = this.rows().length;
    this.focusLater(this.remaining() > 0 ? this.addFocusTarget() : rows ? this.id(rows - 1, 'Remove') : `${this.idPrefix()}Heading`);
  }

  private drop(item: Upload) {
    item.sub?.unsubscribe();
    item.reader?.abort();
  }

  private clearUploads() {
    this.uploads().forEach(item => this.drop(item));
    this.uploads.set([]);
  }

  choose() {
    const titleId = `${this.idPrefix()}PickerTitle`;
    const ref = this.modalService.open(UpdateImagePickerComponent, { size: 'lg', scrollable: true, ariaLabelledBy: titleId });
    Object.assign(ref.componentInstance, {
      titleId,
      heading: this.multiple() ? 'Choose photos from project documents' : 'Choose an image from project documents',
      docs: this.choices(),
      max: this.remaining(),
      multiple: this.multiple(),
      attached: this.attachedIds()
    });
    ref.result.then((docs: any[]) => {
      if (docs?.length) {
        const first = this.rows().length;
        this.added.emit(docs.map(doc => ({ doc })));
        this.focusLater(this.id(first, 'Alt'));
      }
    }, () => { /* dismissed: NgbModal returns focus to the button */ });
  }

  move(index: number, step: -1 | 1) {
    this.moved.emit({ index, step });
    const to = index + step;
    // Moving re-renders the row; refocus the pressed button, or its sibling once that one is disabled at the edge.
    const [pressed, other] = step === -1 ? ['Up', 'Down'] : ['Down', 'Up'];
    const atEdge = step === -1 ? to === 0 : to === this.rows().length - 1;
    this.focusLater(this.id(to, atEdge ? other : pressed));
  }

  remove(index: number) {
    const left = this.rows().length - 1;
    this.removed.emit(index);
    this.focusLater(left > 0 ? this.id(Math.min(index, left - 1), 'Remove') : this.addFocusTarget());
  }

  /** First enabled button in the add area: the upload button. */
  private addFocusTarget(): string {
    return `${this.idPrefix()}Add`;
  }

  private focusLater(id: string) {
    setTimeout(() => {
      const el = document.getElementById(id);
      const target = el?.matches('button, input, [tabindex]') ? el : el?.querySelector<HTMLElement>('button:not([disabled])');
      target?.focus();
    });
  }
}
