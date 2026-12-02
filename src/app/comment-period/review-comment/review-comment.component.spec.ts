import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { Observable, of, throwError } from 'rxjs';

import { ReviewCommentComponent } from './review-comment.component';
import { ReviewComment } from 'src/app/resolvers/comment.resolver';
import { ConfigService } from 'src/app/services/config.service';
import { DocumentService } from 'src/app/services/document.service';
import { KeycloakService } from 'src/app/services/keycloak.service';
import { LoggingService } from 'src/app/services/logging.service';
import { ToastService } from 'src/app/services/toast.service';
import { DemiDocument, DemiUploadStatus } from 'src/app/models/demi/document';

const COMMENT_ID = '3f6c2b1e-8d4a-4e7b-9c2f-5a1d0e9b7c63';
const COMMENT_EAGLE_ID = '59a0593a6356080019383e16';
const NEXT_ID = '59a0593a6356080019383e17';
const PERIOD_ID = '598b6eb61ecbc9001dfeba55';
const PARENT_ID = 'demi-notification-1';

function reviewComment(overrides: Partial<ReviewComment> = {}): ReviewComment {
  return {
    id: COMMENT_ID, eagleId: COMMENT_EAGLE_ID, periodId: PERIOD_ID, projectId: '207', projectEagleId: '588511d0aaecd9001b826192',
    sourceSystem: 'eagle', author: 'Pat', comment: 'Too loud', commentId: 12, dateAdded: '2017-08-25T00:00:00.000Z',
    dateUpdated: null, location: 'Victoria', isAnonymous: false, submittedCAC: false, documents: [],
    eaoStatus: 'Pending', isPublished: false, documentsList: [],
    ...overrides
  };
}

describe('ReviewCommentComponent', () => {
  let fixture: ComponentFixture<ReviewCommentComponent>;
  let http: HttpTestingController;
  let documents: jasmine.SpyObj<DocumentService>;
  let toast: jasmine.SpyObj<ToastService>;

  function create(comment: ReviewComment, scan: Observable<DemiUploadStatus | null> = of(null)) {
    TestBed.configureTestingModule({
      imports: [ReviewCommentComponent],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ notificationProjectId: PARENT_ID }) } } },
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: ConfigService, useValue: { getApiPath: () => '/api', getDemiApiPath: () => '/demi/api' } },
        { provide: KeycloakService, useValue: { keycloakEnabled: true } },
        { provide: LoggingService, useValue: jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']) },
        { provide: ToastService, useValue: jasmine.createSpyObj('ToastService', ['error', 'success']) },
        { provide: DocumentService, useValue: jasmine.createSpyObj('DocumentService', ['publish', 'unPublish', 'downloadNative', 'statusOf']) }
      ]
    });
    http = TestBed.inject(HttpTestingController);
    documents = TestBed.inject(DocumentService) as jasmine.SpyObj<DocumentService>;
    documents.statusOf.and.returnValue(scan);
    toast = TestBed.inject(ToastService) as jasmine.SpyObj<ToastService>;
    fixture = TestBed.createComponent(ReviewCommentComponent);
    fixture.componentRef.setInput('project', { _id: null, name: 'Test' });
    fixture.componentRef.setInput('commentPeriod', { _id: PERIOD_ID });
    fixture.componentRef.setInput('commentPeriodId', PERIOD_ID);
    fixture.componentRef.setInput('comment', comment);
    fixture.detectChanges();
  }

  function nextPendingRequest(): TestRequest {
    return http.expectOne(req => req.url === '/demi/api/comments');
  }

  function answerNextPending(total: number) {
    nextPendingRequest().flush([{ id: COMMENT_ID }, { id: NEXT_ID }], { headers: { 'x-total-count': String(total) } });
    fixture.detectChanges();
  }

  function saveNextButton(): HTMLButtonElement | undefined {
    return Array.from<HTMLButtonElement>(fixture.nativeElement.querySelectorAll('button'))
      .find(button => button.textContent.includes('Save/Next'));
  }

  function scanState(documentId: string, scanStatus: DemiUploadStatus['scanStatus'], scanRejectReason: string | null = null): DemiUploadStatus {
    return { documentId, scanStatus, scanRejectReason, scannedAt: null, createdAt: '2026-11-27T00:00:00.000Z' };
  }

  function attachmentButton(label: 'Publish' | 'Reject'): HTMLAnchorElement {
    return Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('.doc-list a'))
      .find(link => link.textContent.trim() === label);
  }

  afterEach(() => http.verify());

  it('asks DEMI for the period\'s pending comments with count=true', () => {
    create(reviewComment());

    const { params } = nextPendingRequest().request;
    expect(params.get('period')).toBe(PERIOD_ID);
    expect(params.getAll('eaoStatus')).toEqual(['Pending']);
    expect(params.get('count')).toBe('true');
  });

  it('shows how many other comments are pending, from x-total-count', () => {
    create(reviewComment());

    answerNextPending(3);

    expect(saveNextButton().textContent).toContain('Save/Next (2)');
  });

  it('hides Save/Next when no other comment is pending', () => {
    create(reviewComment());

    nextPendingRequest().flush([{ id: COMMENT_ID }], { headers: { 'x-total-count': '1' } });
    fixture.detectChanges();

    expect(saveNextButton()).toBeUndefined();
  });

  it('saves the review to DEMI under the row id, then opens the next pending comment', () => {
    create(reviewComment());
    answerNextPending(3);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.componentInstance.commentReviewForm.controls.isPublished.setValue(true);
    fixture.componentInstance.commentReviewForm.controls.publishedNotesText.setValue('Fine');

    saveNextButton().click();
    const put = http.expectOne(`/demi/api/comments/${COMMENT_ID}`);
    put.flush(reviewComment({ eaoStatus: 'Published' }));

    expect(put.request.method).toBe('PUT');
    expect(put.request.body).toEqual(jasmine.objectContaining({ eaoStatus: 'Published', publishedNotes: 'Fine' }));
    expect(navigate).toHaveBeenCalledWith(['/pn', PARENT_ID, 'cp', PERIOD_ID, 'c', NEXT_ID, 'comment-details']);
  });

  it('sends a cleared status as Pending', () => {
    create(reviewComment({ eaoStatus: 'Deferred' }));
    answerNextPending(1);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.componentInstance.commentReviewForm.controls.isDeferred.setValue(false);

    fixture.componentInstance.onSubmit('exit');

    expect(http.expectOne(`/demi/api/comments/${COMMENT_ID}`).request.body.eaoStatus).toBe('Pending');
  });

  it('publishes and rejects attachments by their DEMI id, not a minted Eagle id', () => {
    const shown = { id: 'demi-doc', eagleId: '5a0000000000000000000001', eaoStatus: 'Published' } as DemiDocument;
    const hidden = { id: 'demi-doc-2', eagleId: '5a0000000000000000000002', eaoStatus: 'Rejected' } as DemiDocument;
    create(reviewComment({ documents: [shown.id, hidden.id], documentsList: [shown, hidden] }));
    answerNextPending(1);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    documents.publish.and.returnValue(of(null));
    documents.unPublish.and.returnValue(of(null));

    fixture.componentInstance.onSubmit('exit');
    http.expectOne(`/demi/api/comments/${COMMENT_ID}`).flush(reviewComment());

    expect(documents.publish).toHaveBeenCalledOnceWith('demi-doc');
    expect(documents.unPublish).toHaveBeenCalledOnceWith('demi-doc-2', 'Comment attachment rejected');
  });

  it('shows an attachment still in the virus scan and turns attachment Publish and Reject off', () => {
    const listed = { id: 'demi-doc', eaoStatus: 'Pending' } as DemiDocument;
    create(reviewComment({ documents: [listed.id, 'intake-1'], documentsList: [listed] }), of(scanState('intake-1', 'pending')));
    answerNextPending(1);

    attachmentButton('Publish').click();
    attachmentButton('Reject').click();

    expect(documents.statusOf).toHaveBeenCalledOnceWith('intake-1');
    expect(fixture.nativeElement.textContent).toContain('Scanning');
    expect(attachmentButton('Publish').getAttribute('aria-disabled')).toBe('true');
    expect(fixture.componentInstance.commentData.documentsList[0].eaoStatus).toBe('Pending');
  });

  it('shows why the scan blocked an attachment and leaves Publish on for the others', () => {
    const listed = { id: 'demi-doc', eaoStatus: 'Pending' } as DemiDocument;
    create(reviewComment({ documents: [listed.id, 'intake-1'], documentsList: [listed] }), of(scanState('intake-1', 'rejected', 'malware')));
    answerNextPending(1);

    attachmentButton('Publish').click();

    expect(fixture.nativeElement.textContent).toContain('Blocked by the virus scan: malware');
    expect(fixture.componentInstance.commentData.documentsList[0].eaoStatus).toBe('Published');
  });

  it('keeps attachment Publish off when a scan state cannot be read', () => {
    const listed = { id: 'demi-doc', eaoStatus: 'Pending' } as DemiDocument;
    create(reviewComment({ documents: [listed.id, 'intake-1'], documentsList: [listed] }),
      throwError(() => Object.assign(new Error('500 - Server error'), { status: 500 })));
    answerNextPending(1);

    expect(attachmentButton('Publish').getAttribute('aria-disabled')).toBe('true');
  });

  it('leaves attachment Publish on for an id DEMI has no scan state for', () => {
    const listed = { id: 'demi-doc', eaoStatus: 'Pending' } as DemiDocument;
    create(reviewComment({ documents: [listed.id, 'intake-1'], documentsList: [listed] }),
      throwError(() => Object.assign(new Error('404 - Not Found'), { status: 404 })));
    answerNextPending(1);

    expect(attachmentButton('Publish').getAttribute('aria-disabled')).not.toBe('true');
  });

  it('lists no scan row for an attachment the scan cleared after the comment loaded', () => {
    const listed = { id: 'demi-doc', eaoStatus: 'Pending' } as DemiDocument;
    create(reviewComment({ documents: [listed.id, 'intake-1'], documentsList: [listed] }), of(scanState('intake-1', 'clean')));
    answerNextPending(1);

    expect(fixture.nativeElement.textContent).not.toContain('Blocked by the virus scan');
  });

  it('shows and saves the next comment when Save/Next swaps the resolved comment', () => {
    create(reviewComment({ eaoStatus: 'Published', publishedNotes: 'Old' }));
    answerNextPending(3);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    fixture.componentRef.setInput('comment', reviewComment({ id: NEXT_ID, eagleId: NEXT_ID, commentId: 13, eaoStatus: 'Pending' }));
    fixture.detectChanges();
    answerNextPending(2);

    expect(fixture.componentInstance.commentReviewForm.controls.isPublished.value).toBeFalse();
    fixture.componentInstance.onSubmit('exit');
    expect(http.expectOne(`/demi/api/comments/${NEXT_ID}`).request.body.eaoStatus).toBe('Pending');
  });
  it('links the breadcrumbs to the route parent id, not project._id', () => {
    create(reviewComment());
    answerNextPending(1);

    const hrefs = Array.from<HTMLAnchorElement>(fixture.nativeElement.querySelectorAll('a')).map(a => a.getAttribute('href'));
    expect(hrefs).toContain(`/pn/${PARENT_ID}`);
    expect(hrefs).toContain(`/pn/${PARENT_ID}/comment-periods`);
    expect(hrefs).toContain(`/pn/${PARENT_ID}/cp/${PERIOD_ID}`);
  });

  it('a read-only period\'s comment sends no PUT', () => {
    create(reviewComment());
    answerNextPending(1);
    fixture.componentRef.setInput('commentPeriod', { _id: PERIOD_ID, readOnly: true });

    fixture.componentInstance.onSubmit('exit');

    http.expectNone(`/demi/api/comments/${COMMENT_ID}`);
    expect(toast.error).toHaveBeenCalledWith('Failed to save comment. This comment period is read-only.');
  });

  it('sends rejection notes as rejectedNotes, which the form reads back', () => {
    create(reviewComment());
    answerNextPending(1);
    spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.componentInstance.setEaoStatus('Rejected');
    fixture.componentInstance.commentReviewForm.controls.rejectionNotesText.setValue('Off topic');

    fixture.componentInstance.onSubmit('exit');

    const { body } = http.expectOne(`/demi/api/comments/${COMMENT_ID}`).request;
    expect(body.rejectedNotes).toBe('Off topic');
    expect(body.eaoNotes).toBeUndefined();
  });

  it('a refused save stays on the page', () => {
    create(reviewComment());
    answerNextPending(1);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);

    fixture.componentInstance.onSubmit('exit');
    http.expectOne(`/demi/api/comments/${COMMENT_ID}`).flush(
      { error: 'Invalid request body.', fields: { body: 'must name at least one field' } },
      { status: 400, statusText: 'Bad Request' }
    );

    expect(navigate).not.toHaveBeenCalled();
    expect(toast.success).not.toHaveBeenCalled();
  });
});
