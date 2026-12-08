export type RoundingMode = 'HALF_UP' | 'HALF_EVEN' | 'UP' | 'DOWN';

const SCALE = 10_000n; // 4 casas decimais (numeric(19,4))
const SCALE_DIGITS = 4;

/**
 * Valor decimal exato baseado exclusivamente em BigInt (nunca float).
 * Escala interna fixa de 4 casas decimais (10^4), compatível com numeric(19,4) do PostgreSQL.
 */
export class MoneyDecimal {
  private constructor(private readonly scaled: bigint) {}

  static readonly ZERO = new MoneyDecimal(0n);

  static fromScaled(scaled: bigint): MoneyDecimal {
    return new MoneyDecimal(scaled);
  }

  static parse(value: string | number): MoneyDecimal {
    const raw = typeof value === 'number' ? value.toString() : value.trim();
    if (!/^-?\d+(\.\d+)?$/.test(raw)) {
      throw new Error(`Invalid decimal value: "${value}"`);
    }
    const negative = raw.startsWith('-');
    const unsigned = negative ? raw.slice(1) : raw;
    const [intPart, fracPart = ''] = unsigned.split('.');
    if (fracPart.length > SCALE_DIGITS) {
      throw new Error(
        `Decimal value "${value}" exceeds maximum supported precision of ${SCALE_DIGITS} fractional digits`,
      );
    }
    const paddedFrac = fracPart.padEnd(SCALE_DIGITS, '0');
    const magnitude = BigInt(intPart) * SCALE + BigInt(paddedFrac);
    return new MoneyDecimal(negative ? -magnitude : magnitude);
  }

  get rawScaled(): bigint {
    return this.scaled;
  }

  isNegative(): boolean {
    return this.scaled < 0n;
  }

  isZero(): boolean {
    return this.scaled === 0n;
  }

  add(other: MoneyDecimal): MoneyDecimal {
    return new MoneyDecimal(this.scaled + other.scaled);
  }

  subtract(other: MoneyDecimal): MoneyDecimal {
    return new MoneyDecimal(this.scaled - other.scaled);
  }

  /**
   * Multiplica dois decimais (escala 10^4 * 10^4 = 10^8) e arredonda para `targetDecimals` (2 ou 4)
   * retornando também a representação exata não-arredondada (10^8) para provenance de auditoria.
   */
  multiplyWithProvenance(
    other: MoneyDecimal,
    roundingMode: RoundingMode = 'HALF_UP',
    targetDecimals: 2 | 4 = 2,
  ): {
    unroundedIntermediate: string;
    rounded: MoneyDecimal;
    roundingMode: RoundingMode;
  } {
    const product8 = this.scaled * other.scaled; // escala 10^8
    const unroundedIntermediate = MoneyDecimal.formatBigInt(product8, 8);
    const divisor = targetDecimals === 2 ? 1_000_000n : 10_000n; // 10^(8-2) ou 10^(8-4)
    const roundedTargetUnits = MoneyDecimal.divideAndRound(product8, divisor, roundingMode);
    const toScale4Factor = targetDecimals === 2 ? 100n : 1n;
    return {
      unroundedIntermediate,
      rounded: new MoneyDecimal(roundedTargetUnits * toScale4Factor),
      roundingMode,
    };
  }

  roundTo(decimals: 2 | 4, roundingMode: RoundingMode = 'HALF_UP'): MoneyDecimal {
    if (decimals === 4) {
      return this;
    }
    const roundedCents = MoneyDecimal.divideAndRound(this.scaled, 100n, roundingMode);
    return new MoneyDecimal(roundedCents * 100n);
  }

  toFixed(decimals: 2 | 4 = 2): string {
    if (decimals === 4) {
      return MoneyDecimal.formatBigInt(this.scaled, 4);
    }
    const rounded = this.roundTo(2, 'HALF_UP');
    return MoneyDecimal.formatBigInt(rounded.scaled / 100n, 2);
  }

  toNumericString(): string {
    return MoneyDecimal.formatBigInt(this.scaled, 4);
  }

  private static divideAndRound(
    numerator: bigint,
    divisor: bigint,
    mode: RoundingMode,
  ): bigint {
    const negative = numerator < 0n;
    const absNum = negative ? -numerator : numerator;
    const quotient = absNum / divisor;
    const remainder = absNum % divisor;

    if (remainder === 0n) {
      return negative ? -quotient : quotient;
    }

    let roundUp = false;
    const twiceRemainder = remainder * 2n;

    switch (mode) {
      case 'DOWN':
        roundUp = false;
        break;
      case 'UP':
        roundUp = true;
        break;
      case 'HALF_UP':
        roundUp = twiceRemainder >= divisor;
        break;
      case 'HALF_EVEN':
        if (twiceRemainder > divisor) {
          roundUp = true;
        } else if (twiceRemainder === divisor) {
          roundUp = quotient % 2n === 1n;
        }
        break;
    }

    const resultMag = roundUp ? quotient + 1n : quotient;
    return negative ? -resultMag : resultMag;
  }

  private static formatBigInt(value: bigint, decimals: number): string {
    const negative = value < 0n;
    const absVal = negative ? -value : value;
    const factor = 10n ** BigInt(decimals);
    const intPart = absVal / factor;
    const fracPart = (absVal % factor).toString().padStart(decimals, '0');
    return `${negative ? '-' : ''}${intPart.toString()}.${fracPart}`;
  }
}
