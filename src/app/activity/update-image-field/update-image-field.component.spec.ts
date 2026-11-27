import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { NgbModal } from '@ng-bootstrap/ng-bootstrap';
import { Subject, throwError } from 'rxjs';
import { DemiUploadEvent, DemiUploadStatus } from 'src/app/models/demi/document';
import { DocumentService } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { AddedImage, ImageRow, SCAN_POLL_MS, UpdateImageFieldComponent } from './update-image-field.component';

const MB = 1024 * 1024;
const image = (name = 'dam.jpg', type = 'image/jpeg', size = 1) => new File([new Uint8Array(size)], name, { type });
const row = (document: string): ImageRow => ({
  document: new FormControl(document), alt: new FormControl(''), caption: new FormControl(''), credit: new FormControl('')
});

describe('UpdateImageFieldComponent', () => {
  let fixture: ComponentFixture<UpdateImageFieldComponent>;
  let documentService: jasmine.SpyObj<DocumentService>;
  let server: Subject<DemiUploadEvent>;
  let scan: Subject<DemiUploadStatus>;
  let removed: number[];
  let scanning: boolean[];
  let added: AddedImage[][];
  let outside: HTMLInputElement | null;
  // Preview reads the field started; every spec waits for them so none finishes during the next spec.
  let reads: Promise<unknown>[];

  beforeEach(() => {
    reads = [];
    const read = FileReader.prototype.readAsDataURL;
    spyOn(FileReader.prototype, 'readAsDataURL').and.callFake(function (this: FileReader, file: Blob) {
      reads.push(new Promise(resolve => this.addEventListener('loadend', resolve)));
      read.call(this, file);
    });
    server = new Subject();
    scan = new Subject();
    documentService = jasmine.createSpyObj('DocumentService', ['upload', 'statusOf']);
    documentService.upload.and.returnValue(server);
    documentService.statusOf.and.callFake(() => scan);
    TestBed.configureTestingModule({
      imports: [UpdateImageFieldComponent],
      providers: [
        { provide: DocumentService, useValue: documentService },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['warn']) },
        { provide: NgbModal, useValue: jasmine.createSpyObj('NgbModal', ['open']) }
      ]
    });
    fixture = TestBed.createComponent(UpdateImageFieldComponent);
    const inputs = { idPrefix: 'image', heading: 'Photos', max: 5, projectId: 'demi-p1' };
    Object.entries(inputs).forEach(([name, value]) => fixture.componentRef.setInput(name, value));
    added = [];
    removed = [];
    scanning = [];
    fixture.componentInstance.removed.subscribe(index => removed.push(index));
    fixture.componentInstance.scanningChange.subscribe(value => scanning.push(value));
    // Add the row the way the Update form does, so focus has somewhere to go.
    fixture.componentInstance.added.subscribe(images => {
      added.push(images);
      fixture.componentRef.setInput('rows', [...fixture.componentInstance.rows(), ...images.map(({ doc }) => row(doc.id))]);
      fixture.detectChanges();
    });
    fixture.detectChanges();
    outside = null;
  });

  afterEach(async () => {
    outside?.remove();
    await Promise.all(reads);
  });

  const text = (): string => fixture.nativeElement.textContent;
  const query = (selector: string) => fixture.nativeElement.querySelector(selector);
  const sent = () => documentService.upload.calls.mostRecent().args;

  function choose(...files: File[]) {
    const input: HTMLInputElement = query('input[type=file]');
    const transfer = new DataTransfer();
    files.forEach(file => transfer.items.add(file));
    input.files = transfer.files;
    input.dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  function respond(event: DemiUploadEvent) {
    server.next(event);
    fixture.detectChanges();
  }

  async function previewsRead() {
    await Promise.all(reads);
    fixture.detectChanges();
  }

  describe('checking the file', () => {
    it('uploads a picked image to DEMI intake under the parent as an Update image', () => {
      choose(image('dam.jpg'));
      const [file, request] = sent();
      expect(file.name).toBe('dam.jpg');
      expect(request.projectId).toBe('demi-p1');
      expect(request.fields).toEqual(jasmine.objectContaining({ documentSource: 'UPDATE', documentFileName: 'dam.jpg', displayName: 'dam.jpg' }));
    });

    it('refuses a file whose name does not match its type, without uploading it', () => {
      choose(image('dam.png', 'image/jpeg'));
      expect(text()).toContain('Not a JPG, PNG, WebP or GIF image, or its name does not match its type.');
      expect(documentService.upload).not.toHaveBeenCalled();
    });

    it('refuses a file that is not an image', () => {
      choose(image('notes.txt', 'text/plain'));
      expect(text()).toContain('Not a JPG, PNG, WebP or GIF image');
      expect(documentService.upload).not.toHaveBeenCalled();
    });

    it('refuses an image over 10 MB', () => {
      choose(image('big.jpg', 'image/jpeg', 10 * MB + 1));
      expect(text()).toContain('Larger than 10 MB.');
      expect(documentService.upload).not.toHaveBeenCalled();
    });

    it('accepts an image of exactly 10 MB', () => {
      choose(image('big.jpg', 'image/jpeg', 10 * MB));
      expect(documentService.upload).toHaveBeenCalledTimes(1);
    });

    it('does nothing until a project is picked', () => {
      fixture.componentRef.setInput('projectId', null);
      fixture.detectChanges();
      expect(query('input[type=file]')).toBeNull();
      expect(text()).toContain('Select a project to add photos.');
    });

    it('says the project failed to load instead of asking for one', () => {
      fixture.componentRef.setInput('projectId', null);
      fixture.componentRef.setInput('choicesFailed', true);
      fixture.detectChanges();
      expect(text()).toContain('Could not load the project.');
    });
  });

  describe('while uploading', () => {
    it('shows upload progress', () => {
      choose(image());
      respond({ kind: 'progress', percent: 25 });
      expect(text()).toContain('Uploading, 25%');
      expect(query('[role=progressbar]').getAttribute('aria-valuenow')).toBe('25');
    });

    it('shows why an upload failed', () => {
      choose(image());
      server.error(new Error('Network down'));
      fixture.detectChanges();
      expect(text()).toContain('Upload failed. Network down');
    });

    it('removes a failed upload when dismissed', () => {
      choose(image());
      server.error(new Error('Network down'));
      fixture.detectChanges();
      query('button[aria-label="Dismiss dam.jpg"]').click();
      fixture.detectChanges();
      expect(text()).not.toContain('Upload failed');
    });

    // The deployed CSP allows `img-src 'self' data: https:`, so a blob: preview shows blank there.
    it('shows the picked file as a data: URL thumbnail while it uploads', async () => {
      choose(image());
      await previewsRead();
      expect(query('.image-frame img').getAttribute('src')).toMatch(/^data:image\/jpeg;base64,/);
    });

    it('hands the saved document to the form as an Update image with its data: URL preview', async () => {
      choose(image());
      await previewsRead();
      respond({ kind: 'done', document: { id: 'n1', displayName: 'dam.jpg', documentSource: 'UPDATE' } });
      expect(added.length).toBe(1);
      expect(added[0][0].doc).toEqual({ id: 'n1', displayName: 'dam.jpg', documentSource: 'UPDATE', read: [] });
      expect(added[0][0].src).toMatch(/^data:image\/jpeg;base64,/);
      expect(query('[role=progressbar]')).toBeNull();
    });
  });

  describe('focus after an upload', () => {
    const saved = () => respond({ kind: 'done', document: { id: 'n1', displayName: 'dam.jpg', documentSource: 'UPDATE' } });
    const focusedId = () => (document.activeElement as HTMLElement).id;

    it('moves to the new row alt text when nothing else has focus', fakeAsync(() => {
      choose(image());
      (document.activeElement as HTMLElement).blur();
      saved();
      flush();
      expect(focusedId()).toBe('image0Alt');
    }));

    it('moves to the new row alt text when focus is inside the field', fakeAsync(() => {
      choose(image());
      (query('button.browse') as HTMLButtonElement).focus();
      saved();
      flush();
      expect(focusedId()).toBe('image0Alt');
    }));

    it('stays put while staff work elsewhere on the page', fakeAsync(() => {
      choose(image());
      outside = document.body.appendChild(document.createElement('input'));
      outside.focus();
      saved();
      flush();
      expect(document.activeElement).toBe(outside);
    }));

    it('moves to the upload button after a failed upload is dismissed', fakeAsync(() => {
      choose(image());
      server.error(new Error('Network down'));
      fixture.detectChanges();
      query('button[aria-label="Dismiss dam.jpg"]').click();
      fixture.detectChanges();
      flush();
      expect(document.activeElement).toBe(query('button.browse'));
    }));

    it('moves to the last Remove button after a dismiss when no slots are left', fakeAsync(() => {
      fixture.componentRef.setInput('max', 2);
      fixture.componentRef.setInput('rows', [row('d1')]);
      fixture.detectChanges();
      choose(image('notes.txt', 'text/plain'));
      choose(image());
      saved();
      flush();
      expect(query('button.browse')).toBeNull();
      query('button[aria-label="Dismiss notes.txt"]').click();
      fixture.detectChanges();
      flush();
      expect(focusedId()).toBe('image1Remove');
    }));

    it('moves to the heading after a dismiss when uploads fill every slot and no rows exist', fakeAsync(() => {
      fixture.componentRef.setInput('max', 1);
      fixture.detectChanges();
      choose(image('notes.txt', 'text/plain'));
      choose(image());
      query('button[aria-label="Dismiss notes.txt"]').click();
      fixture.detectChanges();
      flush();
      expect(focusedId()).toBe('imageHeading');
    }));
  });

  describe('virus scan', () => {
    const scanState = (scanStatus: DemiUploadStatus['scanStatus'], scanRejectReason: string | null = null): DemiUploadStatus =>
      ({ documentId: 'n1', scanStatus, scanRejectReason, scannedAt: null, createdAt: '2026-11-27T00:00:00.000Z' });

    function uploadOne() {
      choose(image());
      fixture.componentRef.setInput('docs', new Map([['n1', { id: 'n1', displayName: 'dam.jpg', documentSource: 'UPDATE', read: [] }]]));
      respond({ kind: 'done', document: { id: 'n1', displayName: 'dam.jpg', documentSource: 'UPDATE' } });
    }

    it('marks a fresh upload as scanning until the scan clears it', () => {
      uploadOne();
      expect(query('#image0Status').textContent).toContain('Scanning');
      expect(scanning).toEqual([false, true]);

      scan.next(scanState('clean'));
      fixture.detectChanges();

      expect(query('#image0Status').textContent).toContain('Goes public');
      expect(scanning).toEqual([false, true, false]);
    });

    it('checks a scanning image again until the scan settles it', fakeAsync(() => {
      uploadOne();
      scan.next(scanState('pending'));
      tick(SCAN_POLL_MS);
      expect(documentService.statusOf).toHaveBeenCalledTimes(2);
      discardPeriodicTasks();
      flush();
    }));

    it('takes a blocked image off the Update and says why', () => {
      uploadOne();

      scan.next(scanState('rejected', 'malware'));
      fixture.detectChanges();

      expect(removed).toEqual([0]);
      expect(text()).toContain('dam.jpg: Blocked by the virus scan: malware');
      expect(scanning).toEqual([false, true, false]);
    });

    it('keeps an image scanning when its scan state cannot be read', () => {
      documentService.statusOf.and.returnValue(throwError(() => Object.assign(new Error('500 - Server error'), { status: 500 })));
      uploadOne();
      expect(query('#image0Status').textContent).toContain('Scanning');
    });

    it('stops scanning an image DEMI has no scan state for', () => {
      documentService.statusOf.and.returnValue(throwError(() => Object.assign(new Error('404 - Not Found'), { status: 404 })));
      uploadOne();
      expect(query('#image0Status').textContent).toContain('Goes public');
    });

    it('checks a saved image DEMI does not return, and leaves Eagle ids alone', () => {
      fixture.componentRef.setInput('rows', [row('n1'), row('5a0000000000000000000001')]);
      fixture.detectChanges();
      expect(documentService.statusOf.calls.allArgs()).toEqual([['n1']]);
    });
  });

  describe('alt text description', () => {
    const altDescribedBy = () => query('#image0Alt').getAttribute('aria-describedby');

    function showRow(doc: any) {
      fixture.componentRef.setInput('docs', new Map([['d1', { _id: 'd1', ...doc }]]));
      fixture.componentRef.setInput('rows', [row('d1')]);
      fixture.detectChanges();
    }

    it('points at the Not public note', () => {
      showRow({ read: ['staff'], documentSource: 'PROJECT' });
      expect(query('#image0Status').textContent).toContain('Not public');
      expect(altDescribedBy()).toBe('image0Status');
    });

    it('points at the Goes public note', () => {
      showRow({ read: [], documentSource: 'UPDATE' });
      expect(query('#image0Status').textContent).toContain('Goes public');
      expect(altDescribedBy()).toBe('image0Status');
    });

    it('points at both the status note and the alt error once alt text is left empty', () => {
      showRow({ read: ['staff'], documentSource: 'PROJECT' });
      fixture.componentInstance.rows()[0].alt.markAsTouched();
      fixture.componentRef.setInput('rows', [...fixture.componentInstance.rows()]);
      fixture.detectChanges();
      expect(altDescribedBy()).toBe('image0Status image0AltError');
    });

    it('has no description for a public image with alt text missing but untouched', () => {
      showRow({ read: ['public'], documentSource: 'PROJECT' });
      expect(altDescribedBy()).toBeNull();
    });
  });

  describe('choosing from project documents', () => {
    function openPicker(): any {
      const picker = { componentInstance: {} as any, result: new Promise(() => { /* left open */ }) };
      (TestBed.inject(NgbModal).open as jasmine.Spy).and.returnValue(picker);
      fixture.componentRef.setInput('choices', [{ _id: 'c1', read: ['public'] }]);
      fixture.detectChanges();
      query('#imageChoose').click();
      return picker.componentInstance;
    }

    it('opens the picker in multiple mode for Photos with one slot left', () => {
      fixture.componentRef.setInput('rows', ['d1', 'd2', 'd3', 'd4'].map(row));
      const picker = openPicker();
      expect(picker.max).toBe(1);
      expect(picker.multiple).toBeTrue();
    });

    it('opens the picker in single mode for a one-image field', () => {
      fixture.componentRef.setInput('max', 1);
      expect(openPicker().multiple).toBeFalse();
    });
  });
});
