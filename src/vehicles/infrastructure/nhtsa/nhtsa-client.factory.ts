import type { AppConfig } from '../../../config/index.js';
import { NhtsaClient, type NhtsaClientDependencies } from './nhtsa.client.js';

export interface ClientIdentity {
  readonly service: string;
  readonly version: string;
}

/** Builds the client from validated configuration (kept apart from Nest so it is unit-testable). */
export function createNhtsaClient(
  config: Pick<AppConfig, 'nhtsa' | 'httpClient'>,
  identity: ClientIdentity,
  deps: NhtsaClientDependencies = {},
): NhtsaClient {
  return new NhtsaClient(
    {
      baseUrl: config.nhtsa.baseUrl,
      makesPath: config.nhtsa.makesPath,
      vehicleTypesPath: config.nhtsa.vehicleTypesPath,
      timeoutMs: config.httpClient.timeoutMs,
      retry: {
        maxRetries: config.httpClient.maxRetries,
        baseDelayMs: config.httpClient.retryBaseDelayMs,
        maxDelayMs: config.httpClient.retryMaxDelayMs,
      },
      // Identifies us to a free public API; no contact details are sent.
      userAgent: `${identity.service}/${identity.version}`,
    },
    deps,
  );
}
