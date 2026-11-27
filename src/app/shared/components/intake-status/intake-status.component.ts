import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { of, switchMap } from 'rxjs';
import { DemiPendingUpload } from 'src/app/models/demi/document';
import { DocumentService } from 'src/app/services/document.service';

/** Lists a project's uploads still in the virus scan, and those it blocked in the last 30 days. */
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
  readonly blocked = computed(() => this.uploads().filter(row => row.scanStatus === 'rejected'));
}
