import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { DemiPendingUpload } from 'src/app/models/demi/document';
import { DocumentService } from 'src/app/services/document.service';
import { IntakeStatusComponent } from './intake-status.component';

function upload(row: Partial<DemiPendingUpload>): DemiPendingUpload {
  return { id: 'u1', displayName: 'file.pdf', scanStatus: 'pending', scanRejectReason: null, createdAt: '2026-11-27T10:00:00Z', scannedAt: null, ...row };
}

describe('IntakeStatusComponent', () => {
  let documentService: jasmine.SpyObj<DocumentService>;

  function render(rows: DemiPendingUpload[], projectId: string | null = 'p1'): HTMLElement {
    documentService.pendingFor.and.returnValue(of(rows));
    const fixture = TestBed.createComponent(IntakeStatusComponent);
    fixture.componentRef.setInput('projectId', projectId);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    documentService = jasmine.createSpyObj('DocumentService', ['pendingFor']);
    TestBed.configureTestingModule({
      imports: [IntakeStatusComponent],
      providers: [{ provide: DocumentService, useValue: documentService }]
    });
  });

  it('shows a scanning file by name inside a status region', () => {
    const el = render([upload({ displayName: 'Report.pdf' })]);
    expect(el.querySelector('[role="status"] li')?.textContent).toContain('Report.pdf: Scanning');
  });

  it('says a scanning file asked to publish will be published when cleared', () => {
    const el = render([upload({ displayName: 'Notice.pdf', publishOnRelease: true })]);
    expect(el.querySelector('li')?.textContent).toContain('Notice.pdf: Will be published when cleared');
  });

  it('shows a blocked file with the reason the scan gave', () => {
    const el = render([upload({ displayName: 'Bad.pdf', scanStatus: 'rejected', scanRejectReason: 'timeout' })]);
    expect(el.querySelector('li')?.textContent).toContain('Bad.pdf: Blocked by the virus scan: timeout');
  });

  it('lists an upload that never arrived as unfinished, apart from the files the scan blocked', () => {
    const el = render([
      upload({ id: 'u1', displayName: 'Lost.pdf', scanStatus: 'rejected', scanRejectReason: 'no-upload' }),
      upload({ id: 'u2', displayName: 'Bad.pdf', scanStatus: 'rejected', scanRejectReason: 'timeout' })
    ]);
    const unfinished = el.querySelector('.alert-warning')?.textContent ?? '';
    const blocked = el.querySelector('.alert-danger')?.textContent ?? '';
    expect(unfinished).toContain('These uploads did not finish');
    expect(unfinished).toContain('Lost.pdf: Upload did not finish.');
    expect(blocked).toContain('Bad.pdf: Blocked by the virus scan: timeout');
    expect(el.textContent).not.toContain('Lost.pdf: Blocked by the virus scan');
  });

  it('shows nothing when no upload waits or was blocked', () => {
    const el = render([]);
    expect(el.querySelector('.alert')).toBeNull();
  });

  it('asks nothing until the project id is known', () => {
    render([], null);
    expect(documentService.pendingFor).not.toHaveBeenCalled();
  });
});
