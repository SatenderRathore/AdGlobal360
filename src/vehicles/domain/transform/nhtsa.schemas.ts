import { z } from 'zod';
import type { Make, VehicleType } from '../models.js';

/**
 * Step 2 of the transformation: Zod schemas that turn the generic JSON into domain objects.
 * They are the anti-corruption layer between NHTSA's format and our model, and they fail with
 * precise paths when the upstream contract drifts.
 */

/** NHTSA ids are positive integers that must also fit a GraphQL `Int` (32-bit signed). */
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

/** Names are trimmed (upstream has trailing spaces, e.g. "ALL CUSTOM ") and must not be empty. */
const nhtsaName = z.string({ error: 'is required' }).trim().min(1, 'must not be empty');

/** Count header: the response's own record count, used as an integrity check. */
const count = z
  .string({ error: 'is required' })
  .regex(/^\d+$/, 'must be a non-negative integer')
  .transform(Number);

/**
 * Envelope shared by every vPIC response. `Results` is `""` when there are no records
 * (`<Results />`); otherwise it must hold exactly the expected record list. It is a *strict*
 * object: if NHTSA renamed the record element, a lenient schema would silently read zero
 * records; strictness turns that into a loud error.
 */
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

/**
 * Record schemas are lenient about *extra* fields (tolerant reader: additive upstream changes
 * are harmless) but strict about the fields we use.
 */
export const makeRecordSchema = z
  .object({ Make_ID: nhtsaId, Make_Name: nhtsaName })
  .transform((record): Make => ({ makeId: record.Make_ID, makeName: record.Make_Name }));

export const vehicleTypeRecordSchema = z
  .object({ VehicleTypeId: nhtsaId, VehicleTypeName: nhtsaName })
  .transform((record): VehicleType => ({
    typeId: record.VehicleTypeId,
    typeName: record.VehicleTypeName,
  }));
