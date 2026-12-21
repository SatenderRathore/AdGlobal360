import type { AppConfig } from '../../../config/index.js';
import { NhtsaClient, type NhtsaClientDependencies } from './nhtsa.client.js';

export interface ClientIdentity {
  readonly service: string;
  readonly version: string;
}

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
      userAgent: `${identity.service}/${identity.version}`,
    },
    deps,
  );
}
