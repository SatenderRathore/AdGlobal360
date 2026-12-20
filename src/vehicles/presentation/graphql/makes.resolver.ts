import { UseFilters } from '@nestjs/common';
import { Args, Context, Int, Query, ResolveField, Resolver, Parent } from '@nestjs/graphql';
import { VehicleQueryService } from '../../application/vehicle-query.service.js';
import type { GraphqlContext } from './graphql-context.js';
import { RethrowExceptionFilter } from './rethrow-exception.filter.js';
import { MakePageModel, MakesFilterInput } from './types/make-page.model.js';
import { MakeModel } from './types/make.model.js';
import { VehicleTypeModel } from './types/vehicle-type.model.js';

/** `first` is validated against GRAPHQL_MAX_PAGE_SIZE by the query service, not here. */
@UseFilters(RethrowExceptionFilter)
@Resolver(() => MakeModel)
export class MakesResolver {
  constructor(private readonly queries: VehicleQueryService) {}

  @Query(() => MakePageModel, {
    description:
      'Makes ordered by makeId, one page at a time. `first` defaults to 50 and is capped by the server (GRAPHQL_MAX_PAGE_SIZE, default 500).',
  })
  makes(
    @Args('first', {
      type: () => Int,
      nullable: true,
      defaultValue: 50,
      description: 'Page size, 1 to the server maximum. Defaults to 50.',
    })
    first: number,
    @Args('after', {
      type: () => String,
      nullable: true,
      description: "Cursor from a previous page's pageInfo.endCursor.",
    })
    after?: string,
    @Args('filter', {
      type: () => MakesFilterInput,
      nullable: true,
      description: 'Optional filters (name, vehicle type).',
    })
    filter?: MakesFilterInput,
  ) {
    return this.queries.makes({
      first,
      ...(after == null ? {} : { after }),
      ...(filter == null ? {} : { filter }),
    });
  }

  @Query(() => MakeModel, {
    nullable: true,
    description: 'A single make by NHTSA Make_ID, or null if it does not exist.',
  })
  make(@Args('makeId', { type: () => Int }) makeId: number) {
    return this.queries.make(makeId);
  }

  @Query(() => [VehicleTypeModel], {
    description: 'Every vehicle type that exists, ordered by typeId.',
  })
  async vehicleTypes() {
    return [...(await this.queries.vehicleTypes())];
  }

  @ResolveField('vehicleTypes', () => [VehicleTypeModel])
  async makeVehicleTypes(@Parent() make: MakeModel, @Context() context: GraphqlContext) {
    return [...(await context.loaders.vehicleTypesByMakeId.load(make.makeId))];
  }
}
