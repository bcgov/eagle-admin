import { Component, OnInit, inject, computed, DestroyRef, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { UntypedFormGroup, UntypedFormControl, ReactiveFormsModule } from '@angular/forms';
import { NgbDateStruct, NgbDate, NgbDatepickerModule } from '@ng-bootstrap/ng-bootstrap';
import { forkJoin } from 'rxjs';
import { Router, RouterModule } from '@angular/router';
import { DateTime } from 'luxon';
import { ToastService } from 'src/app/services/toast.service';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService } from 'src/app/services/document.service';
import { StorageService } from 'src/app/services/storage.service';
import { convertJSDateToNGBDate, convertFormGroupNGBDateToJSDate } from 'src/app/shared/utils/utils';
import { LoggingService } from 'src/app/services/logging.service';
import { List } from 'src/app/models/demi/list';
import { isEagleId } from 'src/app/models/demi/demi-ids';
import { DemiDocument, DemiDocumentChanges } from 'src/app/models/demi/document';
import { eagleWriteProjectId } from 'src/app/models/demi/document-write';
import { legacyDocumentRow } from './legacy-document-row';

/** Edited fields in Eagle names, which the form and eagle-api use. */
type EditedFields = Record<string, any>;

/** A DEMI edit, with the List labels DEMI stores beside the ids. */
type DemiEdit = DemiDocumentChanges & Partial<Pick<DemiDocument, 'type' | 'milestone' | 'documentAuthorType' | 'projectPhase'>>;

const TEXT_FIELDS = ['documentFileName', 'displayName', 'description', 'datePosted'] as const;
/** Eagle List field and the DEMI id field beside its label. */
const LIST_FIELDS = [
  ['type', 'typeId'], ['milestone', 'milestoneId'], ['documentAuthorType', 'documentAuthorTypeId'], ['projectPhase', 'projectPhaseId']
] as const;

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-document-edit',
  imports: [RouterModule, NgbDatepickerModule, ReactiveFormsModule],
  templateUrl: './document-edit.component.html',
  styleUrl: './document-edit.component.css',

})
export class DocumentEditComponent implements OnInit {
  private configService = inject(ConfigService);
  private documentService = inject(DocumentService);
  private toastService = inject(ToastService);
  private router = inject(Router);
  private storageService = inject(StorageService);
  private logger = inject(LoggingService);
  private destroyRef = inject(DestroyRef);

  private readonly lists = this.configService.listsSignal;

  public readonly filteredDoctypes2002 = computed(() =>
    this.lists().filter(i => i.type === 'doctype' && i.legislation === 2002)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  public readonly filteredDoctypes2018 = computed(() =>
    this.lists().filter(i => i.type === 'doctype' && i.legislation === 2018)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  public readonly filteredAuthors2002 = computed(() =>
    this.lists().filter(i => i.type === 'author' && i.legislation === 2002)
  );
  public readonly filteredAuthors2018 = computed(() =>
    this.lists().filter(i => i.type === 'author' && i.legislation === 2018)
  );
  public readonly filteredLabels2002 = computed(() =>
    this.lists().filter(i => i.type === 'label' && i.legislation === 2002)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  public readonly filteredLabels2018 = computed(() =>
    this.lists().filter(i => i.type === 'label' && i.legislation === 2018)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  public readonly filteredProjectPhases2002 = computed(() =>
    this.lists().filter(i => i.type === 'projectPhase' && i.legislation === 2002)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  public readonly filteredProjectPhases2018 = computed(() =>
    this.lists().filter(i => i.type === 'projectPhase' && i.legislation === 2018)
      .sort((a, b) => a.listOrder - b.listOrder)
  );
  // add-label toggles `selected` on these shared rows.
  public readonly allLabels = computed((): Array<List & { selected?: boolean }> =>
    this.lists().filter(i => i.type === 'label')
  );

  public documents: any[] = [];
  public currentProject;
  public myForm: UntypedFormGroup;
  public datePosted: NgbDateStruct = null;
  public isPublished = false;
  public loading = true;
  public multiEdit = false;
  public docNameInvalid = false;
  public dateInvalid = false;
  public legislationYear = '1996';

  ngOnInit() {
    this.documents = (this.storageService.state.selectedDocs ?? []).map(legacyDocumentRow);
    this.currentProject = this.storageService.currentProjectData;
    this.logger.debug('documents loaded', 'DocumentEditComponent', this.documents);
    // Check if documents are null (nav straight to this page)
    if (!this.documents || this.documents.length === 0) {
      this.router.navigate(['p', this.currentProject._id, 'project-documents']);
    } else {
      this.legislationYear = this.documents[0].legislation ? this.documents[0].legislation.toString() : this.legislationYear;
      this.buildForm();
      this.configService.ensureListsLoaded();
      this.populateForm();
    }
  }

  buildForm() {
    this.myForm = new UntypedFormGroup({
      'docLegislationRadio': new UntypedFormControl(this.legislationYear),
      'doctypesel': new UntypedFormControl(),
      'authorsel': new UntypedFormControl(),
      'labelsel': new UntypedFormControl(),
      'datePosted': new UntypedFormControl(),
      'displayName': new UntypedFormControl(),
      'description': new UntypedFormControl(),
      'projectphasesel': new UntypedFormControl()
    });
  }

  populateForm() {
    if (this.documents.length === 1) {
      // todo: figure out publish see barakas code
      const doc = this.documents[0];
      // Native rows hide `read` and carry `isPublished` instead.
      this.isPublished = doc.read ? doc.read.includes('public') : !!doc.isPublished;

      // Set the old data in there if it exists.
      if (this.documents[0].type) { this.myForm.controls.doctypesel.setValue(this.documents[0].type); }
      if (this.documents[0].documentAuthorType) { this.myForm.controls.authorsel.setValue(this.documents[0].documentAuthorType); }
      if (this.documents[0].milestone) { this.myForm.controls.labelsel.setValue(this.documents[0].milestone); }
      if (this.documents[0].datePosted) { this.myForm.controls.datePosted.setValue(convertJSDateToNGBDate(new Date(this.documents[0].datePosted))); }
      if (this.documents[0].displayName) { this.myForm.controls.displayName.setValue(this.documents[0].displayName); }
      if (this.documents[0].description) { this.myForm.controls.description.setValue(this.documents[0].description); }
      if (this.documents[0].projectPhase) { this.myForm.controls.projectphasesel.setValue(this.documents[0].projectPhase); }
      // init docNameInvalid
      this.validateDate();
      this.validateChars();
    } else {
      this.multiEdit = true;
    }
    if (this.storageService.state.labels) {
      // this.labels = this.storageService.state.labels;
    }
    this.logger.debug('form initialized', 'DocumentEditComponent', this.myForm.value);
    this.loading = false;
  }

  public changeLegislation(event) {
    this.legislationYear = event.target.value;

    this.myForm.controls.doctypesel.setValue(null);
    this.myForm.controls.authorsel.setValue(null);
    this.myForm.controls.labelsel.setValue(null);
    this.myForm.controls.projectphasesel.setValue(null);
  }

  goBack() {
    if (this.storageService.state.back && this.storageService.state.back.url) {
      this.router.navigate(this.storageService.state.back.url);
    } else {
      this.router.navigate(['/p', this.currentProject._id, 'project-documents']);
    }
  }

  public validateDate() {
    if (!DateTime.fromJSDate(convertFormGroupNGBDateToJSDate(this.myForm.value.datePosted)).isValid) {
      this.dateInvalid = true;
    } else {
      this.dateInvalid = false;
    }
  }

  public validateChars() {
    if (this.myForm.value.displayName && this.myForm.value.displayName.match(/[\/|\\:*?"<>]/g)) {
      this.docNameInvalid = true;
    } else {
      this.docNameInvalid = false;
    }
  }

  // on multi edit save, check if form fields have a value
  multiEditGetUpdatedValue(formValue: string | NgbDate, docValue, isDate = false) {
    if (formValue !== null) {
      if (isDate) {
        return DateTime.fromJSDate(convertFormGroupNGBDateToJSDate(formValue)).toUTC().toISO();
      } else {
        return formValue;
      }
    } else {
      return docValue;
    }
  }

  /** Single edit sends the form's List and date values even when empty; multi edit sends only set ones. */
  private editedFields(doc): EditedFields {
    const form = this.myForm.value;
    if (!this.multiEdit) {
      return {
        documentFileName: doc.documentFileName || undefined,
        description: form.description || undefined,
        displayName: form.displayName || undefined,
        milestone: form.labelsel,
        datePosted: DateTime.fromJSDate(convertFormGroupNGBDateToJSDate(this.myForm.get('datePosted').value)).toUTC().toISO(),
        type: form.doctypesel,
        documentAuthorType: form.authorsel,
        projectPhase: form.projectphasesel
      };
    }
    const fields: EditedFields = {
      documentFileName: this.multiEditGetUpdatedValue(null, doc.documentFileName),
      displayName: this.multiEditGetUpdatedValue(null, doc.displayName),
      description: this.multiEditGetUpdatedValue(null, doc.description),
      type: this.multiEditGetUpdatedValue(form.doctypesel, doc.type),
      documentAuthorType: this.multiEditGetUpdatedValue(form.authorsel, doc.documentAuthorType),
      milestone: this.multiEditGetUpdatedValue(form.labelsel, doc.milestone),
      projectPhase: this.multiEditGetUpdatedValue(form.projectphasesel, doc.projectPhase),
      datePosted: this.multiEditGetUpdatedValue(form.datePosted, doc.datePosted, true)
    };
    Object.keys(fields).forEach(key => { if (!fields[key]) { delete fields[key]; } });
    return fields;
  }

  private eagleFormData(doc, fields: EditedFields, labels: List[]): FormData {
    const formData = new FormData();
    formData.append('project', eagleWriteProjectId(doc) || this.currentProject._id);
    formData.append('documentSource', 'PROJECT');
    Object.entries(fields).forEach(([key, value]) => { if (value !== undefined) { formData.append(key, value); } });
    formData.append('labels', JSON.stringify(labels));
    formData.append('legislation', this.legislationYear);
    return formData;
  }

  /**
   * The same edit under DEMI names. `project`, `documentSource` and `labels` stay out: eagle-api's PUT never stored
   * them, and DEMI refuses `project` and `labels`. DEMI keeps each List label beside its id and does not refresh it.
   */
  private demiChanges(fields: EditedFields): DemiEdit {
    const changes: DemiEdit = { legislation: Number(this.legislationYear) };
    TEXT_FIELDS.filter(key => fields[key]).forEach(key => { changes[key] = fields[key]; });
    LIST_FIELDS.filter(([label]) => fields[label]).forEach(([label, idKey]) => {
      changes[idKey] = fields[label];
      changes[label] = this.lists().find(item => item.id === fields[label])?.name ?? fields[label];
    });
    return changes;
  }

  save() {
    this.loading = true;

    this.logger.debug('saving documents', 'DocumentEditComponent', this.myForm.value);
    const observables = [];

    const theLabels = this.allLabels().filter(label => {
      return label.selected === true;
    });

    this.documents.map(doc => {
      const fields = this.editedFields(doc);
      // The service sends an Eagle id to eagle-api and any other id to DEMI.
      observables.push(isEagleId(doc.id)
        ? this.documentService.update(this.eagleFormData(doc, fields, theLabels), doc.id)
        : this.documentService.update(this.demiChanges(fields), doc.id));
    });

    // multiEdit stays set: clearing it here shows extra fields after saving and can null document names.

    this.storageService.state = { type: 'form', data: null };
    this.storageService.state = { type: 'documents', data: null };
    this.storageService.state = { type: 'labels', data: null };

    forkJoin(observables)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(
        (d) => {
          this.storageService.state.selectedDocs = d;
        },
        error => {
          const message = (error.error && error.error.message) ? error.error.message : 'Could not upload document';
          this.toastService.error(message);
          this.loading = false;
        },
        () => {
          this.storageService.state = { type: 'documents', data: this.storageService.state.selectedDocs };
          this.goBack();
        }
      );
  }

  addLabels() {
    this.logger.debug('adding labels', 'DocumentEditComponent');
    this.storageService.state = { type: 'form', data: this.myForm };
    this.storageService.state = { type: 'labels', data: this.allLabels() };
    this.storageService.state.back = { url: ['/p', this.currentProject._id, 'project-documents', 'edit'], label: 'Edit Document(s)' };
    this.router.navigate(['/p', this.currentProject._id, 'project-documents', 'edit', 'add-label']);
  }

  public togglePublish() {
    this.isPublished = !this.isPublished;
    const observables = this.documents.map(doc => this.isPublished
      ? this.documentService.publish(doc.id)
      : this.documentService.unPublish(doc.id));
    forkJoin(observables)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(
        () => {},
        error => {
          this.logger.error('update document publish status failed', 'DocumentEditComponent', error);
          alert('Uh-oh, couldn\'t update document\'s publish status');
        },
        () => {
          this.save();
          if (this.isPublished) {
            this.toastService.success('This document has been published.');
          } else {
            this.toastService.success('This document has been unpublished.');
          }
        }
      );
  }

  register(myForm: UntypedFormGroup) {
    this.logger.debug('Successful registration', 'DocumentEditComponent', myForm.value);
  }

}
