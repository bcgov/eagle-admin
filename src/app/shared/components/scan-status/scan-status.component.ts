import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { DemiScanStatus, NO_UPLOAD_REASON } from 'src/app/models/demi/document';

/**
 * Virus scan state of an upload row: an icon with the same words for screen readers and as a tooltip.
 * `clean` is a row the scan cleared that the document list does not hold yet.
 */
@Component({
  selector: 'app-scan-status',
  templateUrl: './scan-status.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class ScanStatusComponent {
  readonly scanStatus = input.required<DemiScanStatus>();
  readonly scanRejectReason = input<string | null | undefined>();
  readonly publishOnRelease = input<boolean | undefined>();

  readonly state = computed(() => {
    if (this.scanStatus() === 'clean') {
      return { icon: 'access_time', text: 'Cleared by the virus scan. Loading.' };
    }
    if (this.scanStatus() === 'pending') {
      return {
        icon: 'access_time',
        text: this.publishOnRelease() ? 'Virus scan in progress. Will be published when cleared.' : 'Virus scan in progress'
      };
    }
    const reason = this.scanRejectReason();
    return reason === NO_UPLOAD_REASON
      ? { icon: 'warning', text: 'Upload did not finish. Upload the file again.' }
      : { icon: 'error', text: `Blocked by the virus scan: ${reason || 'no reason given'}. Upload a clean copy.` };
  });
}
