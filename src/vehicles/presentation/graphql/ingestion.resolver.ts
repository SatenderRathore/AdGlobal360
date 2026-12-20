import { UseFilters, UseGuards } from '@nestjs/common';
import { Mutation, Query, Resolver } from '@nestjs/graphql';
import { FeatureDisabledError } from '../../../common/errors/index.js';
import { AppConfigService } from '../../../config/index.js';
import { ManualIngestionService } from '../../application/manual-ingestion.service.js';
import { VehicleQueryService } from '../../application/vehicle-query.service.js';
import { AdminApiKeyGuard } from './admin-api-key.guard.js';
import { RethrowExceptionFilter } from './rethrow-exception.filter.js';
import { IngestionRunModel } from './types/ingestion-run.model.js';

@UseFilters(RethrowExceptionFilter)
@Resolver(() => IngestionRunModel)
export class IngestionResolver {
  constructor(
    private readonly queries: VehicleQueryService,
    private readonly manual: ManualIngestionService,
    private readonly config: AppConfigService,
  ) {}

  @Query(() => IngestionRunModel, {
    nullable: true,
    description: 'The most recently started ingestion run, or null if none has ever run.',
  })
  latestIngestionRun() {
    return this.queries.latestIngestionRun();
  }

  /** Authentication first, then the flag: an anonymous caller learns nothing about the flag. */
  @Mutation(() => IngestionRunModel, {
    description:
      'Starts an ingestion run in the background and returns it (status RUNNING). Poll `latestIngestionRun` for progress. Requires the x-api-key header; disabled unless FEATURE_INGESTION_MUTATION is on.',
  })
  @UseGuards(AdminApiKeyGuard)
  triggerIngestion() {
    if (!this.config.features.ingestionMutation) {
      throw new FeatureDisabledError('ingestion mutation');
    }
    return this.manual.start();
  }
}
