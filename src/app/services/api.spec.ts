import { ApiService } from './api';
import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { signal } from '@angular/core';
import { ConfigService } from './config.service';

describe('api', () => {
  beforeEach(async () => {
    TestBed.configureTestingModule({
      providers: [
        ApiService,
        { provide: ConfigService, useValue: { config: signal({ ENVIRONMENT: 'test', BANNER_COLOUR: 'red' }) } }
      ]
    }).compileComponents();
  });

  it('handleError keeps the HTTP status on the thrown error', async () => {
    const response = new HttpErrorResponse({ status: 409, statusText: 'Conflict', error: { message: 'Stale version' } });

    const thrown = await firstValueFrom(TestBed.inject(ApiService).handleError(response)).catch((e) => e);

    expect(thrown.message).toBe('Stale version');
    expect(thrown.status).toBe(409);
  });
});
