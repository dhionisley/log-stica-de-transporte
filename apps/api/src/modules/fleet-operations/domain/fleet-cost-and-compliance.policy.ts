export type ComplianceExpiryState = 'VALID' | 'EXPIRING' | 'EXPIRED';

export function isOdometerRegression(currentOdometerKm: number, reportedOdometerKm: number): boolean {
  return reportedOdometerKm < currentOdometerKm;
}

export function classifyDocumentExpiry(
  expiresAt: Date | null | undefined,
  now: Date,
  daysBeforeThresholds: number[] = [30, 15, 7],
): { state: ComplianceExpiryState; daysRemaining?: number } {
  if (!expiresAt) {
    return { state: 'VALID' };
  }

  const diffMs = expiresAt.getTime() - now.getTime();
  const daysRemaining = Math.floor(diffMs / (24 * 60 * 60 * 1000));

  if (diffMs <= 0) {
    return { state: 'EXPIRED', daysRemaining };
  }

  const maxThreshold = daysBeforeThresholds.length > 0 ? Math.max(...daysBeforeThresholds) : 30;
  if (daysRemaining <= maxThreshold) {
    return { state: 'EXPIRING', daysRemaining };
  }

  return { state: 'VALID', daysRemaining };
}

/**
 * Soma valores decimais em unidades de 10^-4 usando BigInt (sem erro de ponto flutuante IEEE-754).
 */
export function parseDecimalToScaledInt(value: string | number, scale = 4): bigint {
  const str = typeof value === 'number' ? value.toFixed(scale) : value.trim();
  const negative = str.startsWith('-');
  const unsigned = negative ? str.slice(1) : str;
  const [intPart, fracPart = ''] = unsigned.split('.');
  const paddedFrac = fracPart.padEnd(scale, '0').slice(0, scale);
  const combined = BigInt(`${intPart || '0'}${paddedFrac}`);
  return negative ? -combined : combined;
}

export function formatScaledIntToDecimal(value: bigint, scale = 4): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const factor = 10n ** BigInt(scale);
  const intPart = abs / factor;
  const fracPart = (abs % factor).toString().padStart(scale, '0');
  return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
}

export function computeFleetCostProjection(input: {
  currencyCode: string;
  refuelingAmounts: Array<string | number>;
  refuelingLiters: Array<string | number>;
  maintenanceAmounts: Array<string | number>;
}): {
  currencyCode: string;
  fuelCost: string;
  maintenanceCost: string;
  totalCost: string;
  totalLiters: string;
} {
  let fuelScaled = 0n;
  for (const a of input.refuelingAmounts) {
    fuelScaled += parseDecimalToScaledInt(a, 4);
  }

  let maintScaled = 0n;
  for (const m of input.maintenanceAmounts) {
    maintScaled += parseDecimalToScaledInt(m, 4);
  }

  let litersScaled = 0n;
  for (const l of input.refuelingLiters) {
    litersScaled += parseDecimalToScaledInt(l, 3);
  }

  return {
    currencyCode: input.currencyCode,
    fuelCost: formatScaledIntToDecimal(fuelScaled, 4),
    maintenanceCost: formatScaledIntToDecimal(maintScaled, 4),
    totalCost: formatScaledIntToDecimal(fuelScaled + maintScaled, 4),
    totalLiters: formatScaledIntToDecimal(litersScaled, 3),
  };
}
