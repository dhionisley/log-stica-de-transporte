import { randomUUID } from 'node:crypto';
import {
  BillingDomainError,
  type BillingCycleType,
  type BillingRuleConditions,
  type BillingRuleParametersDsl,
  type BillingRuleStatus,
  type BillingRuleType,
  type ContractStatus,
  type ContractVersionStatus,
  type SimpleRuleComponentDsl,
} from './billing.types';
import { MoneyDecimal, type RoundingMode } from './money-decimal.vo';

const ALLOWED_CONDITION_KEYS = new Set(['vehicleCategories', 'distanceSource', 'includedKm']);
const ALLOWED_PARAM_KEYS = new Set(['unitPrice', 'conditions', 'components', 'description']);
const ALLOWED_COMPONENT_KEYS = new Set([
  'componentCode',
  'ruleType',
  'unitPrice',
  'conditions',
  'description',
]);
const ALLOWED_VEHICLE_CATEGORIES = new Set(['CAR', 'VAN', 'MINIBUS', 'BUS']);
const ALLOWED_SIMPLE_RULE_TYPES = new Set<Exclude<BillingRuleType, 'COMPOSITE'>>([
  'PER_PASSENGER',
  'PER_TRIP',
  'PER_KM',
  'PER_VEHICLE_DAY',
  'PER_TIME',
  'FIXED',
]);

function assertAllowedKeys(obj: Record<string, unknown>, allowed: Set<string>, ctx: string): void {
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        `Disallowed DSL field "${key}" in ${ctx}. Arbitrary expressions or unsupported dimensions are forbidden.`,
      );
    }
  }
}

function validateConditions(conditions: BillingRuleConditions | undefined, ctx: string): void {
  if (!conditions) return;
  assertAllowedKeys(conditions as unknown as Record<string, unknown>, ALLOWED_CONDITION_KEYS, ctx);

  if (conditions.vehicleCategories !== undefined) {
    if (!Array.isArray(conditions.vehicleCategories) || conditions.vehicleCategories.length === 0) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        `vehicleCategories must be a non-empty array in ${ctx}`,
      );
    }
    for (const cat of conditions.vehicleCategories) {
      if (!ALLOWED_VEHICLE_CATEGORIES.has(cat)) {
        throw new BillingDomainError(
          'INVALID_BILLING_DSL',
          `Unsupported vehicle category "${cat}" in ${ctx}`,
        );
      }
    }
  }

  if (
    conditions.distanceSource !== undefined &&
    conditions.distanceSource !== 'PLANNED' &&
    conditions.distanceSource !== 'ACTUAL'
  ) {
    throw new BillingDomainError(
      'INVALID_BILLING_DSL',
      `Invalid distanceSource "${String(conditions.distanceSource)}" in ${ctx}`,
    );
  }

  if (conditions.includedKm !== undefined) {
    const km = MoneyDecimal.parse(conditions.includedKm);
    if (km.isNegative()) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        `includedKm cannot be negative in ${ctx}`,
      );
    }
  }
}

export function validateBillingRuleDsl(
  ruleType: BillingRuleType,
  parameters: BillingRuleParametersDsl,
): void {
  if (!parameters || typeof parameters !== 'object' || Array.isArray(parameters)) {
    throw new BillingDomainError('INVALID_BILLING_DSL', 'Rule parameters must be a JSON object');
  }
  assertAllowedKeys(parameters as unknown as Record<string, unknown>, ALLOWED_PARAM_KEYS, 'parameters');
  validateConditions(parameters.conditions, 'parameters.conditions');

  if (ruleType === 'COMPOSITE') {
    if (!Array.isArray(parameters.components) || parameters.components.length === 0) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        'COMPOSITE billing rule requires at least one component',
      );
    }
    const seenCodes = new Set<string>();
    for (const comp of parameters.components) {
      assertAllowedKeys(
        comp as unknown as Record<string, unknown>,
        ALLOWED_COMPONENT_KEYS,
        'composite component',
      );
      const code = comp.componentCode?.trim();
      if (!code) {
        throw new BillingDomainError('INVALID_BILLING_DSL', 'Component code is required');
      }
      if (seenCodes.has(code)) {
        throw new BillingDomainError(
          'INVALID_BILLING_DSL',
          `Duplicate componentCode "${code}" in COMPOSITE rule`,
        );
      }
      seenCodes.add(code);
      if (!ALLOWED_SIMPLE_RULE_TYPES.has(comp.ruleType)) {
        throw new BillingDomainError(
          'INVALID_BILLING_DSL',
          `Unsupported composite component ruleType "${String(comp.ruleType)}"`,
        );
      }
      const price = MoneyDecimal.parse(comp.unitPrice);
      if (price.isNegative()) {
        throw new BillingDomainError(
          'INVALID_BILLING_DSL',
          `Component "${code}" unitPrice cannot be negative`,
        );
      }
      validateConditions(comp.conditions, `component[${code}].conditions`);
    }
  } else {
    if (!ALLOWED_SIMPLE_RULE_TYPES.has(ruleType)) {
      throw new BillingDomainError('INVALID_BILLING_DSL', `Unsupported ruleType "${String(ruleType)}"`);
    }
    if (parameters.unitPrice === undefined) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        `Simple billing rule "${ruleType}" requires unitPrice`,
      );
    }
    const price = MoneyDecimal.parse(parameters.unitPrice);
    if (price.isNegative()) {
      throw new BillingDomainError('INVALID_BILLING_DSL', 'unitPrice cannot be negative');
    }
    if (parameters.components !== undefined) {
      throw new BillingDomainError(
        'INVALID_BILLING_DSL',
        `Simple billing rule "${ruleType}" must not contain components`,
      );
    }
  }
}

export interface BillingRuleProps {
  id: string;
  tenantId: string;
  contractVersionId: string;
  ruleCode: string;
  ruleType: BillingRuleType;
  priority: number;
  parameters: BillingRuleParametersDsl;
  status: BillingRuleStatus;
  createdAt: Date;
  updatedAt: Date;
}

export class BillingRule {
  private constructor(private readonly props: BillingRuleProps) {}

  static create(input: {
    id?: string;
    tenantId: string;
    contractVersionId: string;
    ruleCode: string;
    ruleType: BillingRuleType;
    priority?: number;
    parameters: BillingRuleParametersDsl;
    now?: Date;
  }): BillingRule {
    const ruleCode = input.ruleCode?.trim();
    if (!ruleCode) {
      throw new BillingDomainError('INVALID_BILLING_DSL', 'ruleCode is required');
    }
    const priority = input.priority ?? 100;
    if (!Number.isInteger(priority) || priority < 1) {
      throw new BillingDomainError('INVALID_BILLING_DSL', 'priority must be an integer >= 1');
    }
    validateBillingRuleDsl(input.ruleType, input.parameters);
    const now = input.now ?? new Date();
    return new BillingRule({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      contractVersionId: input.contractVersionId,
      ruleCode,
      ruleType: input.ruleType,
      priority,
      parameters: structuredClone(input.parameters),
      status: 'ACTIVE',
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: BillingRuleProps): BillingRule {
    return new BillingRule({
      ...props,
      parameters: structuredClone(props.parameters),
    });
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get contractVersionId(): string {
    return this.props.contractVersionId;
  }
  get ruleCode(): string {
    return this.props.ruleCode;
  }
  get ruleType(): BillingRuleType {
    return this.props.ruleType;
  }
  get priority(): number {
    return this.props.priority;
  }
  get parameters(): BillingRuleParametersDsl {
    return structuredClone(this.props.parameters);
  }
  get status(): BillingRuleStatus {
    return this.props.status;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }

  toSnapshot(): {
    id: string;
    ruleCode: string;
    ruleType: BillingRuleType;
    priority: number;
    parameters: BillingRuleParametersDsl;
    status: BillingRuleStatus;
  } {
    return {
      id: this.props.id,
      ruleCode: this.props.ruleCode,
      ruleType: this.props.ruleType,
      priority: this.props.priority,
      parameters: structuredClone(this.props.parameters),
      status: this.props.status,
    };
  }
}

export interface ContractVersionProps {
  id: string;
  tenantId: string;
  contractId: string;
  versionNumber: number;
  validFrom: Date;
  validTo?: Date;
  billingCycleType: BillingCycleType;
  currencyCode: string;
  roundingMode: RoundingMode;
  status: ContractVersionStatus;
  rulesSnapshot: Array<ReturnType<BillingRule['toSnapshot']>>;
  createdBy?: string;
  activatedBy?: string;
  activatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

function vehicleConditionsOverlap(a?: string[], b?: string[]): boolean {
  // Ausência de filtro significa "aplica-se a todas as categorias"
  if (!a || a.length === 0 || !b || b.length === 0) {
    return true;
  }
  const setA = new Set(a);
  return b.some((cat) => setA.has(cat));
}

export class ContractVersion {
  private rules: BillingRule[] = [];

  private constructor(private props: ContractVersionProps, rules: BillingRule[] = []) {
    this.rules = [...rules];
  }

  static create(input: {
    id?: string;
    tenantId: string;
    contractId: string;
    versionNumber: number;
    validFrom: Date;
    validTo?: Date;
    billingCycleType?: BillingCycleType;
    currencyCode?: string;
    roundingMode?: RoundingMode;
    createdBy?: string;
    now?: Date;
  }): ContractVersion {
    if (!Number.isInteger(input.versionNumber) || input.versionNumber < 1) {
      throw new BillingDomainError('INVALID_CONTRACT_VERSION', 'versionNumber must be >= 1');
    }
    if (input.validTo && input.validTo.getTime() <= input.validFrom.getTime()) {
      throw new BillingDomainError(
        'INVALID_CONTRACT_VERSION',
        'validTo must be strictly after validFrom',
      );
    }
    const currencyCode = (input.currencyCode ?? 'BRL').trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(currencyCode)) {
      throw new BillingDomainError('INVALID_CONTRACT_VERSION', 'currencyCode must be ISO 4217');
    }
    const now = input.now ?? new Date();
    return new ContractVersion({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      contractId: input.contractId,
      versionNumber: input.versionNumber,
      validFrom: input.validFrom,
      validTo: input.validTo,
      billingCycleType: input.billingCycleType ?? 'MONTHLY',
      currencyCode,
      roundingMode: input.roundingMode ?? 'HALF_UP',
      status: 'DRAFT',
      rulesSnapshot: [],
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: ContractVersionProps, rules: BillingRule[] = []): ContractVersion {
    return new ContractVersion(
      {
        ...props,
        rulesSnapshot: structuredClone(props.rulesSnapshot ?? []),
      },
      rules,
    );
  }

  addRule(rule: BillingRule, now: Date = new Date()): void {
    if (this.props.status !== 'DRAFT') {
      throw new BillingDomainError(
        'CONTRACT_VERSION_IMMUTABLE',
        `ContractVersion v${this.props.versionNumber} is ${this.props.status} and cannot be modified; create a new version instead.`,
      );
    }
    if (this.rules.some((r) => r.ruleCode === rule.ruleCode)) {
      throw new BillingDomainError(
        'DUPLICATE_RULE_CODE',
        `Rule code "${rule.ruleCode}" already exists in version v${this.props.versionNumber}`,
      );
    }
    this.rules.push(rule);
    this.props.updatedAt = now;
  }

  /**
   * Valida ausência de ambiguidade (Seção 8 de billing.md), congela `rulesSnapshot`
   * e transita a versão de DRAFT -> ACTIVE.
   */
  activate(actorId?: string, now: Date = new Date()): void {
    if (this.props.status !== 'DRAFT') {
      throw new BillingDomainError(
        'INVALID_STATE_TRANSITION',
        `Only DRAFT contract versions can be activated (current: ${this.props.status})`,
      );
    }
    const activeRules = this.rules.filter((r) => r.status === 'ACTIVE');
    if (activeRules.length === 0) {
      throw new BillingDomainError(
        'EMPTY_BILLING_RULES',
        'Cannot activate a contract version without at least one active billing rule',
      );
    }

    // Detecção de ambiguidade entre regras concorrentes de mesmo tipo e mesma prioridade
    for (let i = 0; i < activeRules.length; i++) {
      for (let j = i + 1; j < activeRules.length; j++) {
        const a = activeRules[i];
        const b = activeRules[j];
        if (
          a.ruleType === b.ruleType &&
          a.priority === b.priority &&
          vehicleConditionsOverlap(
            a.parameters.conditions?.vehicleCategories,
            b.parameters.conditions?.vehicleCategories,
          )
        ) {
          throw new BillingDomainError(
            'AMBIGUOUS_BILLING_RULES',
            `Rules "${a.ruleCode}" and "${b.ruleCode}" compete ambiguously with type=${a.ruleType} and priority=${a.priority}`,
          );
        }
      }
    }

    this.props.rulesSnapshot = activeRules
      .sort((a, b) => a.priority - b.priority || a.ruleCode.localeCompare(b.ruleCode))
      .map((r) => r.toSnapshot());
    this.props.status = 'ACTIVE';
    this.props.activatedBy = actorId;
    this.props.activatedAt = now;
    this.props.updatedAt = now;
  }

  /**
   * Encerra a janela efetiva de uma versão anterior quando uma nova versão mais recente é ativada,
   * preservando intacta a vigência histórica anterior a `cutoffDate`.
   */
  closeEffectiveWindowAt(cutoffDate: Date, now: Date = new Date()): void {
    if (this.props.status !== 'ACTIVE') return;
    if (cutoffDate.getTime() <= this.props.validFrom.getTime()) {
      this.props.status = 'SUPERSEDED';
    } else if (!this.props.validTo || this.props.validTo.getTime() > cutoffDate.getTime()) {
      this.props.validTo = cutoffDate;
    }
    this.props.updatedAt = now;
  }

  isEffectiveAt(atDate: Date): boolean {
    if (this.props.status !== 'ACTIVE') return false;
    const t = atDate.getTime();
    if (t < this.props.validFrom.getTime()) return false;
    if (this.props.validTo && t >= this.props.validTo.getTime()) return false;
    return true;
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get contractId(): string {
    return this.props.contractId;
  }
  get versionNumber(): number {
    return this.props.versionNumber;
  }
  get validFrom(): Date {
    return this.props.validFrom;
  }
  get validTo(): Date | undefined {
    return this.props.validTo;
  }
  get billingCycleType(): BillingCycleType {
    return this.props.billingCycleType;
  }
  get currencyCode(): string {
    return this.props.currencyCode;
  }
  get roundingMode(): RoundingMode {
    return this.props.roundingMode;
  }
  get status(): ContractVersionStatus {
    return this.props.status;
  }
  get rulesSnapshot(): Array<ReturnType<BillingRule['toSnapshot']>> {
    return structuredClone(this.props.rulesSnapshot);
  }
  get billingRules(): BillingRule[] {
    return [...this.rules];
  }
  get createdBy(): string | undefined {
    return this.props.createdBy;
  }
  get activatedBy(): string | undefined {
    return this.props.activatedBy;
  }
  get activatedAt(): Date | undefined {
    return this.props.activatedAt;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }
}

export interface ContractProps {
  id: string;
  tenantId: string;
  clientCompanyId: string;
  contractNumber?: string;
  title: string;
  status: ContractStatus;
  version: number;
  createdBy?: string;
  createdAt: Date;
  updatedAt: Date;
}

export class Contract {
  private constructor(private props: ContractProps) {}

  static create(input: {
    id?: string;
    tenantId: string;
    clientCompanyId: string;
    contractNumber?: string;
    title: string;
    createdBy?: string;
    now?: Date;
  }): Contract {
    const title = input.title?.trim();
    if (!title) {
      throw new BillingDomainError('INVALID_CONTRACT', 'Contract title is required');
    }
    const now = input.now ?? new Date();
    return new Contract({
      id: input.id ?? randomUUID(),
      tenantId: input.tenantId,
      clientCompanyId: input.clientCompanyId,
      contractNumber: input.contractNumber?.trim() || undefined,
      title,
      status: 'DRAFT',
      version: 1,
      createdBy: input.createdBy,
      createdAt: now,
      updatedAt: now,
    });
  }

  static reconstitute(props: ContractProps): Contract {
    return new Contract({ ...props });
  }

  markActive(now: Date = new Date()): void {
    if (this.props.status === 'TERMINATED') {
      throw new BillingDomainError('INVALID_STATE_TRANSITION', 'Cannot activate terminated contract');
    }
    this.props.status = 'ACTIVE';
    this.props.updatedAt = now;
  }

  get id(): string {
    return this.props.id;
  }
  get tenantId(): string {
    return this.props.tenantId;
  }
  get clientCompanyId(): string {
    return this.props.clientCompanyId;
  }
  get contractNumber(): string | undefined {
    return this.props.contractNumber;
  }
  get title(): string {
    return this.props.title;
  }
  get status(): ContractStatus {
    return this.props.status;
  }
  get version(): number {
    return this.props.version;
  }
  get createdBy(): string | undefined {
    return this.props.createdBy;
  }
  get createdAt(): Date {
    return this.props.createdAt;
  }
  get updatedAt(): Date {
    return this.props.updatedAt;
  }
}

export type { SimpleRuleComponentDsl };
