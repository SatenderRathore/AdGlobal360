import type { AppConfig } from './config.schema.js';

/**
 * Typed, read-only access to configuration. The only way the rest of the application sees
 * configuration: nothing else reads `process.env` (enforced by the `node/no-process-env` lint rule).
 */
export class AppConfigService {
  constructor(private readonly config: AppConfig) {}

  get all(): AppConfig {
    return this.config;
  }
  get env() {
    return this.config.env;
  }
  get isProduction() {
    return this.config.isProduction;
  }
  get http() {
    return this.config.http;
  }
  get log() {
    return this.config.log;
  }
  get database() {
    return this.config.database;
  }
  get nhtsa() {
    return this.config.nhtsa;
  }
  get httpClient() {
    return this.config.httpClient;
  }
  get ingestion() {
    return this.config.ingestion;
  }
  get features() {
    return this.config.features;
  }
  get admin() {
    return this.config.admin;
  }
  get graphql() {
    return this.config.graphql;
  }
  get shutdown() {
    return this.config.shutdown;
  }
}
