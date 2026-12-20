import { Field, Int, ObjectType } from '@nestjs/graphql';

@ObjectType('VehicleType', { description: 'A vehicle type as classified by NHTSA vPIC.' })
export class VehicleTypeModel {
  @Field(() => Int, { description: 'NHTSA VehicleTypeId.' })
  typeId!: number;

  @Field(() => String, { description: 'Display name, for example "Passenger Car".' })
  typeName!: string;
}
