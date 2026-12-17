import type { Make, ParseOutcome, VehicleType } from '../models.js';

export interface SourceCallOptions {
  /** Cancels the call, including retries and backoff waits (rejects with `AbortedError`). */
  readonly signal?: AbortSignal;
}

/**
 * Where makes and their vehicle types come from. The ingestion service depends on this
 * interface only; `NhtsaClient` (infrastructure) implements it over HTTP, and tests use fakes.
 *
 * The port speaks domain types, not XML: a different source (for example the
 * by-vehicle-type strategy, ROADMAP D19) can implement it without touching the ingestion logic.
 *
 * Contract: resolves with validated records plus the ones that were rejected, or rejects with an
 * `AppError`: `NetworkError` / `HttpStatusError` (after retries), `XmlParseError`,
 * `TransformationError` or `AbortedError`.
 */
export interface VehicleSourcePort {
  fetchMakes(options?: SourceCallOptions): Promise<ParseOutcome<Make>>;
  fetchVehicleTypes(
    makeId: number,
    options?: SourceCallOptions,
  ): Promise<ParseOutcome<VehicleType>>;
}

/** Dependency-injection token for `VehicleSourcePort` (interfaces don't exist at runtime). */
export const VEHICLE_SOURCE = Symbol('VehicleSourcePort');
