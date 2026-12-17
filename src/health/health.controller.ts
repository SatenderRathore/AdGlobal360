import { Controller, Get } from '@nestjs/common';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';

/**
 * Operational probes, deliberately outside the GraphQL API: orchestrators (Docker, Kubernetes)
 * need plain HTTP status codes that do not depend on GraphQL parsing.
 */
@Controller()
export class HealthController {
  constructor(private readonly health: HealthCheckService) {}

  /** Liveness: the process is up and serving HTTP. No dependency checks, so a database
   *  outage makes the service "not ready" but never triggers restart loops. */
  @Get('health')
  @HealthCheck()
  liveness() {
    return this.health.check([]);
  }

  /** Readiness: the service can serve traffic. Phase 4 adds the database check here. */
  @Get('ready')
  @HealthCheck()
  readiness() {
    return this.health.check([]);
  }
}
