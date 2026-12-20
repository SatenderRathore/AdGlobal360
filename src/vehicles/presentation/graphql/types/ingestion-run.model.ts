import { Field, ID, Int, ObjectType, registerEnumType } from '@nestjs/graphql';

export enum IngestionStatusEnum {
  RUNNING = 'RUNNING',
  SUCCEEDED = 'SUCCEEDED',
  PARTIAL = 'PARTIAL',
  FAILED = 'FAILED',
}

registerEnumType(IngestionStatusEnum, {
  name: 'IngestionStatus',
  description: 'Outcome of an ingestion run.',
  valuesMap: {
    RUNNING: { description: 'In progress.' },
    SUCCEEDED: { description: 'Committed; every make was fetched.' },
    PARTIAL: {
      description:
        'Committed, but some makes could not be fetched and kept their previous vehicle types.',
    },
    FAILED: { description: 'Nothing was committed; the previous snapshot is still served.' },
  },
});

@ObjectType('IngestionRun', { description: 'One attempt to refresh the data from NHTSA.' })
export class IngestionRunModel {
  @Field(() => ID, { description: 'Run identifier (UUID).' })
  id!: string;

  @Field(() => IngestionStatusEnum, { description: 'Current status.' })
  status!: IngestionStatusEnum;

  @Field(() => String, {
    description: 'What started the run: STARTUP, SCHEDULE, MANUAL or CLI.',
  })
  trigger!: string;

  @Field(() => Date, { description: 'When the run started.' })
  startedAt!: Date;

  @Field(() => Date, { nullable: true, description: 'When the run ended. Null while RUNNING.' })
  finishedAt!: Date | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Makes the run tried to sync. Null until known.',
  })
  makesTotal!: number | null;

  @Field(() => Int, { nullable: true, description: 'Makes whose vehicle types were fetched.' })
  makesSucceeded!: number | null;

  @Field(() => Int, {
    nullable: true,
    description: 'Makes whose vehicle types could not be fetched.',
  })
  makesFailed!: number | null;
}
