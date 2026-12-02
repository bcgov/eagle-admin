import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { DocumentTableRowsComponent } from './project-document-table-rows.component';
import { DocumentService } from 'src/app/services/document.service';
import { LoggingService } from 'src/app/services/logging.service';
import { ToastService } from 'src/app/services/toast.service';

describe('DocumentTableRowsComponent', () => {
  let fixture: ComponentFixture<DocumentTableRowsComponent>;
  let component: DocumentTableRowsComponent;
  let documentService: jasmine.SpyObj<DocumentService>;

  // A table row as ProjectDocumentsComponent.setRowData builds it.
  const row = (eagleId: string | null) => ({ id: 'uuid-1', eagleId, projectEagleId: 'p1', isFeatured: false });

  beforeEach(() => {
    documentService = jasmine.createSpyObj('DocumentService', ['feature', 'unFeature']);
    documentService.feature.and.returnValue(of({} as any));
    documentService.unFeature.and.returnValue(of({} as any));
    TestBed.configureTestingModule({
      imports: [DocumentTableRowsComponent],
      providers: [
        provideRouter([]),
        { provide: DocumentService, useValue: documentService },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error']) },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error']) }
      ]
    });
    // No detectChanges: most handlers under test need no rendered template.
    fixture = TestBed.createComponent(DocumentTableRowsComponent);
    component = fixture.componentInstance;
  });

  it('opens the detail screen by the row DEMI id under the Eagle project id', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    component.goToItem(row('e1'));

    expect(navigate).toHaveBeenCalledOnceWith(['/p', 'p1', 'project-documents', 'detail', 'uuid-1']);
  });

  // The service routes by id shape, so a minted eagleId must not replace the DEMI id.
  it('features a row by its DEMI id when sync-out has minted an Eagle id', () => {
    const item = row('6a7b8c9d0e1f2a3b4c5d6e7f');

    component.favoriteDocument(item);

    expect(documentService.feature).toHaveBeenCalledOnceWith('uuid-1');
    expect(item.isFeatured).toBeTrue();
  });

  it('unfeatures a row DEMI holds alone by its DEMI id', () => {
    const item = { ...row(null), isFeatured: true };

    component.favoriteDocument(item);

    expect(documentService.unFeature).toHaveBeenCalledOnceWith('uuid-1');
    expect(item.isFeatured).toBeFalse();
  });

  it('gives an upload row plain text, no star, no navigation, no check and its scan text', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const upload = { id: 'u1', selectable: false, checkbox: false, scanStatus: 'pending', displayName: 'report.pdf', legislation: 2002 };
    const listed = { ...row('e1'), displayName: 'listed.pdf', isPublished: true, legislation: 2002 };
    fixture.componentRef.setInput('data', { data: [upload, listed], paginationData: {}, extraData: null });
    fixture.componentRef.setInput('columnData', Array.from({ length: 8 }, () => ({ width: '10%' })));
    fixture.componentRef.setInput('smallTable', false);
    fixture.detectChanges();
    const [uploadRow, listedRow]: HTMLTableRowElement[] = Array.from(fixture.nativeElement.querySelectorAll('tr'));

    uploadRow.querySelectorAll('td').forEach(cell => cell.click());

    expect(uploadRow.querySelector('a')).toBeNull();
    expect(uploadRow.querySelector('.featured-star, .un-featured-star')).toBeNull();
    expect(uploadRow.querySelector('td[data-label="Status"]').textContent).toContain('Virus scan in progress');
    expect(navigate).not.toHaveBeenCalled();
    expect(documentService.feature).not.toHaveBeenCalled();
    expect(upload.checkbox).toBeFalse();
    expect(listedRow.querySelector('a')).not.toBeNull();
    expect(listedRow.querySelector('td[data-label="Status"]').textContent).toContain('Published');
  });
});
