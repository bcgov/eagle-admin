import { TestBed } from '@angular/core/testing';
import { DemiScanStatus } from 'src/app/models/demi/document';
import { ScanStatusComponent } from './scan-status.component';

interface Shown {
  icon: string;
  hiddenIcon: string | null;
  text: string;
  title: string | null;
}

function render(scanStatus: DemiScanStatus, scanRejectReason: string | null = null, publishOnRelease = false): Shown {
  const fixture = TestBed.createComponent(ScanStatusComponent);
  fixture.componentRef.setInput('scanStatus', scanStatus);
  fixture.componentRef.setInput('scanRejectReason', scanRejectReason);
  fixture.componentRef.setInput('publishOnRelease', publishOnRelease);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const icon = el.querySelector('i.material-icons');
  return {
    icon: icon?.textContent.trim() ?? '',
    hiddenIcon: icon?.getAttribute('aria-hidden') ?? null,
    text: el.querySelector('.visually-hidden')?.textContent.trim() ?? '',
    title: el.querySelector('.scan-status')?.getAttribute('title') ?? null
  };
}

describe('ScanStatusComponent', () => {
  beforeEach(() => TestBed.configureTestingModule({ imports: [ScanStatusComponent] }));

  it('shows a clock for a file in the scan', () => {
    expect(render('pending')).toEqual({ icon: 'access_time', hiddenIcon: 'true', text: 'Virus scan in progress', title: 'Virus scan in progress' });
  });

  it('says a scanning file asked to publish will be published when cleared', () => {
    expect(render('pending', null, true).text).toBe('Virus scan in progress. Will be published when cleared.');
  });

  it('shows a warning for an upload that never reached the scan', () => {
    const shown = render('rejected', 'no-upload');
    expect(shown.icon).toBe('warning');
    expect(shown.text).toBe('Upload did not finish. Upload the file again.');
  });

  it('shows an error with the reason for a file the scan blocked', () => {
    const shown = render('rejected', 'malicious');
    expect(shown.icon).toBe('error');
    expect(shown.text).toBe('Blocked by the virus scan: malicious. Upload a clean copy.');
  });

  it('shows a clock for a cleared file the list does not hold yet', () => {
    const shown = render('clean');
    expect(shown.icon).toBe('access_time');
    expect(shown.text).toBe('Cleared by the virus scan. Loading.');
  });
});
