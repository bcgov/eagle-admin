import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { DemiPendingUpload } from 'src/app/models/demi/document';
import { DocumentService } from 'src/app/services/document.service';

// DEMI's reason for an upload link that was never used or was abandoned: no file reached the scan.
const NO_UPLOAD = 'no-upload';

/** Lists a project's uploads still in the virus scan, and those that did not finish or were blocked in the last 30 days. */
@Component({
  selector: 'app-intake-status',
  templateUrl: './intake-status.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class IntakeStatusComponent {
  private documentService = inject(DocumentService);

  /** DEMI project id. */
  readonly projectId = input<string | null | undefined>();

  private uploads = toSignal(
    toObservable(this.projectId).pipe(switchMap(id => id ? this.documentService.pendingFor(id) : of([] as DemiPendingUpload[]))),
    { initialValue: [] as DemiPendingUpload[] }
  );

  readonly scanning = computed(() => this.uploads().filter(row => row.scanStatus === 'pending'));
  private rejected = computed(() => this.uploads().filter(row => row.scanStatus === 'rejected'));
  readonly notFinished = computed(() => this.rejected().filter(row => row.scanRejectReason === NO_UPLOAD));
  readonly blocked = computed(() => this.rejected().filter(row => row.scanRejectReason !== NO_UPLOAD));
}
