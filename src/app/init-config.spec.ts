import { fakeAsync, flushMicrotasks, TestBed, tick } from '@angular/core/testing';
import { provideHttpClient, withInterceptorsFromDi } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { initConfig } from './init-config';
import { ConfigService } from './services/config.service';
import { KeycloakService } from './services/keycloak.service';
import { LoggingService } from './services/logging.service';
import { TelemetryService } from './services/telemetry.service';

describe('initConfig', () => {
  let savedEnv: typeof window.__env;
  let configService: ConfigService;
  let logger: jasmine.SpyObj<LoggingService>;
  let finished: boolean;

  /** Runs the start up to the point where sign-in is done and only the lists are pending. */
  function startUntilLists(): TestRequest {
    const keycloak = jasmine.createSpyObj<KeycloakService>('KeycloakService', { init: Promise.resolve() });
    const telemetry = jasmine.createSpyObj<TelemetryService>('TelemetryService', { init: Promise.resolve() });
    initConfig(configService, keycloak, telemetry)().then(() => finished = true);
    flushMicrotasks();
    expect(keycloak.init).toHaveBeenCalled();
    return TestBed.inject(HttpTestingController).expectOne(r => r.url === '/demi/api/lists');
  }

  beforeEach(() => {
    savedEnv = window.__env;
    window.__env = { configEndpoint: false };
    finished = false;
    logger = jasmine.createSpyObj('LoggingService', ['error', 'warn', 'info', 'debug']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        { provide: LoggingService, useValue: logger }
      ]
    });
    configService = TestBed.inject(ConfigService);
  });

  afterEach(() => {
    window.__env = savedEnv;
  });

  it('waits after sign-in until the lists are filled', fakeAsync(() => {
    const lists = startUntilLists();
    expect(finished).toBeFalse();

    lists.flush([{ id: 'ms1', type: 'label', name: 'Application Review' }], { headers: { 'x-total-count': '1' } });
    flushMicrotasks();

    expect(finished).toBeTrue();
    expect(configService.lists.map(item => item.id)).toEqual(['ms1']);
    tick(5000);
    expect(logger.warn).not.toHaveBeenCalled();
  }));

  it('finishes after 5 s when the lists never answer', fakeAsync(() => {
    startUntilLists();

    tick(5000);

    expect(finished).toBeTrue();
  }));
});
