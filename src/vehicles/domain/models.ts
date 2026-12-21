export interface Make {
  readonly makeId: number;
  readonly makeName: string;
}

export interface VehicleType {
  readonly typeId: number;
  readonly typeName: string;
}

export interface UnifiedMake {
  readonly makeId: number;
  readonly makeName: string;
  readonly vehicleTypes: readonly VehicleType[];
}

export interface RejectedRecord {
  readonly index: number;
  readonly reason: 'invalid' | 'duplicate';
  readonly issues: ReadonlyArray<{ readonly path: string; readonly message: string }>;
}

export interface ParseOutcome<T> {
  readonly items: readonly T[];
  readonly rejected: readonly RejectedRecord[];
}
