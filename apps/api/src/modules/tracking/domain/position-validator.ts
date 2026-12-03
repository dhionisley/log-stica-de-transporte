import { type IngestPositionItemInput, TrackingDomainError } from './tracking.types';

export const MAX_POSITION_BATCH_SIZE = 200;

export function validatePositionItem(item: IngestPositionItemInput): void {
  if (!Number.isFinite(item.latitude) || item.latitude < -90 || item.latitude > 90) {
    throw new TrackingDomainError(`Invalid latitude: ${item.latitude}`, 'INVALID_COORDINATES');
  }
  if (!Number.isFinite(item.longitude) || item.longitude < -180 || item.longitude > 180) {
    throw new TrackingDomainError(`Invalid longitude: ${item.longitude}`, 'INVALID_COORDINATES');
  }
  if (item.accuracyM !== undefined && (!Number.isFinite(item.accuracyM) || item.accuracyM < 0)) {
    throw new TrackingDomainError('accuracyM must be non-negative', 'INVALID_TELEMETRY');
  }
  if (item.speedMps !== undefined && (!Number.isFinite(item.speedMps) || item.speedMps < 0)) {
    throw new TrackingDomainError('speedMps must be non-negative', 'INVALID_TELEMETRY');
  }
  if (
    item.headingDeg !== undefined &&
    (!Number.isFinite(item.headingDeg) || item.headingDeg < 0 || item.headingDeg > 360)
  ) {
    throw new TrackingDomainError('headingDeg must be between 0 and 360', 'INVALID_TELEMETRY');
  }
  if (!(item.recordedAtDevice instanceof Date) || Number.isNaN(item.recordedAtDevice.getTime())) {
    throw new TrackingDomainError('recordedAtDevice must be a valid Date', 'INVALID_TIMESTAMP');
  }
}
