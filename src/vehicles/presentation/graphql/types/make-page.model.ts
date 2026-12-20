import { Field, InputType, Int, ObjectType } from '@nestjs/graphql';
import { MakeModel } from './make.model.js';

@ObjectType('PageInfo', { description: 'Where a page ends and whether more follow.' })
export class PageInfoModel {
  @Field(() => Boolean, { description: 'True when at least one more make follows this page.' })
  hasNextPage!: boolean;

  @Field(() => String, {
    nullable: true,
    description:
      'Opaque cursor of the last item; pass it as `after` for the next page. Null for an empty page.',
  })
  endCursor!: string | null;
}

@ObjectType('MakePage', { description: 'One page of makes, ordered by makeId.' })
export class MakePageModel {
  @Field(() => [MakeModel], { description: 'The makes on this page.' })
  items!: MakeModel[];

  @Field(() => Int, {
    description: 'Makes matching the filter across all pages (not just this one).',
  })
  totalCount!: number;

  @Field(() => PageInfoModel, { description: 'Pagination state for requesting the next page.' })
  pageInfo!: PageInfoModel;
}

@InputType('MakesFilter', { description: 'Narrows the makes query. Filters combine with AND.' })
export class MakesFilterInput {
  @Field(() => String, {
    nullable: true,
    description:
      'Case-insensitive substring match on the make name. Blank means no filter; at most 100 characters.',
  })
  nameContains?: string | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Only makes that produce this vehicle type (NHTSA VehicleTypeId).',
  })
  vehicleTypeId?: number | null;
}
