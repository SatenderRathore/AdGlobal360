/** A vehicle manufacturer as published by NHTSA vPIC. `makeId` is NHTSA's Make_ID. */
export interface Make {
  readonly makeId: number;
  readonly makeName: string;
}

/** A vehicle type (Passenger Car, Truck, Trailer, ...). `typeId` is NHTSA's VehicleTypeId. */
export interface VehicleType {
  readonly typeId: number;
  readonly typeName: string;
}

/** One entry of the unified JSON structure (the shape required by the brief's gist). */
export interface UnifiedMake {
  readonly makeId: number;
  readonly makeName: string;
  readonly vehicleTypes: readonly VehicleType[];
}

/** A record that was skipped while parsing an otherwise valid document. */
export interface RejectedRecord {
  /** Position of the record in the source document (0-based). */
  readonly index: number;
  readonly reason: 'invalid' | 'duplicate';
  readonly issues: ReadonlyArray<{ readonly path: string; readonly message: string }>;
}

/**
 * Result of parsing a list document. Invalid individual records do not fail the whole
 * document: they are returned in `rejected` so the caller can log and count them.
 */
export interface ParseOutcome<T> {
  readonly items: readonly T[];
  readonly rejected: readonly RejectedRecord[];
}
