import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { Observable, throwError } from 'rxjs';

import { ConfigService } from './config.service';
import { LoggingService } from './logging.service';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private configService = inject(ConfigService);
  private logger = inject(LoggingService);

  // Config getters
  get env(): string {
    return this.configService.config().ENVIRONMENT || 'local';
  }

  get bannerColour(): string {
    return this.configService.config().BANNER_COLOUR || 'red';
  }

  handleError(error: HttpErrorResponse | Error): Observable<never> {
    let message: string;
    if (error instanceof HttpErrorResponse) {
      if (error.error?.message) {
        message = error.error.message;
      } else if (typeof error.error === 'string' && error.error.length) {
        message = error.error;
      } else {
        message = `${error.status} - ${error.statusText || 'Server error'}`;
      }
    } else {
      message = (error as Error).message || 'Unknown error';
    }
    this.logger.error(message, 'ApiService', error);
    // Callers such as isConflict read `status` off the thrown error.
    const thrown = error instanceof HttpErrorResponse ? Object.assign(new Error(message), { status: error.status }) : new Error(message);
    return throwError(() => thrown);
  }
}
