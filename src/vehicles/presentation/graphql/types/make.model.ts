import { Field, Int, ObjectType } from '@nestjs/graphql';
import { VehicleTypeModel } from './vehicle-type.model.js';

@ObjectType('Make', {
  description: 'A vehicle manufacturer (make) with the vehicle types it produces.',
})
export class MakeModel {
  @Field(() => Int, { description: 'NHTSA Make_ID.' })
  makeId!: number;

  @Field(() => String, { description: 'Manufacturer name as published by NHTSA.' })
  makeName!: string;

  // Resolved by `MakesResolver` through a DataLoader: one query per page, not per make.
  @Field(() => [VehicleTypeModel], {
    description: 'Vehicle types this make produces, ordered by typeId. Empty if none are known.',
  })
  vehicleTypes!: VehicleTypeModel[];
}
