import { ConfigService } from './services/config.service';
import { KeycloakService } from './services/keycloak.service';
import { TelemetryService } from './services/telemetry.service';

export function initConfig(
  configService: ConfigService,
  keycloakService: KeycloakService,
  telemetryService: TelemetryService
) {
  return async () => {
    await configService.init();
    // Not awaited: loading the Application Insights chunk must not delay first paint.
    telemetryService
      .init(configService.config().APPINSIGHTS_CONNECTION_STRING, 'eagle-admin', [window.location.host])
      .catch(err => console.error('Telemetry init failed:', err));
    await keycloakService.init();
    // Some screens copy configService.lists once, so it must be filled before the first route opens.
    await configService.listsReady();
  };
}
