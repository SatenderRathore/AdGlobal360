import type { Make, ParseOutcome, VehicleType } from '../models.js';

export interface SourceCallOptions {
  readonly signal?: AbortSignal;
}

export interface VehicleSourcePort {
  fetchMakes(options?: SourceCallOptions): Promise<ParseOutcome<Make>>;
  fetchVehicleTypes(
    makeId: number,
    options?: SourceCallOptions,
  ): Promise<ParseOutcome<VehicleType>>;
}

export const VEHICLE_SOURCE = Symbol('VehicleSourcePort');
