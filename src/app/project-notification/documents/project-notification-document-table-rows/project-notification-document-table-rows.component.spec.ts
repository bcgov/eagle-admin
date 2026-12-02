import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { PnDocumentTableRowsComponent } from './project-notification-document-table-rows.component';
import { ConfigService } from 'src/app/services/config.service';
import { ToastService } from 'src/app/services/toast.service';

describe('PnDocumentTableRowsComponent', () => {
  it('neither opens nor toasts on a click on an upload row date, and shows its scan text', () => {
    const toast = jasmine.createSpyObj('ToastService', ['error']);
    TestBed.configureTestingModule({
      imports: [PnDocumentTableRowsComponent],
      providers: [
        provideRouter([]),
        { provide: ConfigService, useValue: { lists: [] } },
        { provide: ToastService, useValue: toast }
      ]
    });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(PnDocumentTableRowsComponent);
    const upload = { id: 'u1', selectable: false, checkbox: false, scanStatus: 'pending', displayName: 'letter.pdf', datePosted: '2026-12-01T00:00:00Z' };
    fixture.componentRef.setInput('data', { data: [upload], paginationData: {} });
    fixture.componentRef.setInput('columnData', Array.from({ length: 5 }, () => ({ width: '20%' })));
    fixture.componentRef.setInput('smallTable', false);
    fixture.detectChanges();

    fixture.nativeElement.querySelector('td[data-label="Date"]').click();

    expect(navigate).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('td[data-label="Status"]').textContent).toContain('Virus scan in progress');
  });
});
