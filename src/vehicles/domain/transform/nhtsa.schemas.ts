import { z } from 'zod';
import type { Make, VehicleType } from '../models.js';

const nhtsaId = z
  .string({ error: 'is required' })
  .regex(/^\d+$/, 'must be a positive integer')
  .transform(Number)
  .pipe(
    z
      .number()
      .int()
      .min(1, 'must be a positive integer')
      .max(2_147_483_647, 'exceeds 32-bit range'),
  );

const nhtsaName = z.string({ error: 'is required' }).trim().min(1, 'must not be empty');

const count = z
  .string({ error: 'is required' })
  .regex(/^\d+$/, 'must be a non-negative integer')
  .transform(Number);

export function envelopeSchema(recordTag: string) {
  return z.object({
    Response: z.object({
      Count: count,
      Message: z.string().optional(),
      SearchCriteria: z.string().optional(),
      Results: z.union([z.literal(''), z.strictObject({ [recordTag]: z.array(z.unknown()) })]),
    }),
  });
}

export const makeRecordSchema = z
  .object({ Make_ID: nhtsaId, Make_Name: nhtsaName })
  .transform((record): Make => ({ makeId: record.Make_ID, makeName: record.Make_Name }));

export const vehicleTypeRecordSchema = z
  .object({ VehicleTypeId: nhtsaId, VehicleTypeName: nhtsaName })
  .transform((record): VehicleType => ({
    typeId: record.VehicleTypeId,
    typeName: record.VehicleTypeName,
  }));
