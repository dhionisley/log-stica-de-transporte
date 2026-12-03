export const CLOCK_ANOMALY_THRESHOLD_MS = 15 * 60 * 1000; // 15 minutos
export const LATE_EVENT_THRESHOLD_MS = 60 * 1000; // 60 segundos

export interface ClockEvaluation {
  clockAnomaly: boolean;
  isLateEvent: boolean;
  skewMs: number;
}

export function evaluateDeviceClock(
  deviceRecordedAt: Date,
  serverReceivedAt: Date,
): ClockEvaluation {
  const skewMs = serverReceivedAt.getTime() - deviceRecordedAt.getTime();
  const absSkewMs = Math.abs(skewMs);
  const clockAnomaly = absSkewMs > CLOCK_ANOMALY_THRESHOLD_MS;
  const isLateEvent = skewMs > LATE_EVENT_THRESHOLD_MS;

  return {
    clockAnomaly,
    isLateEvent,
    skewMs,
  };
}
