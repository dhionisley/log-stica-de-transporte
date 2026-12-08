import {
  BillingDomainError,
  type BillableOperationalFact,
  type BillingRuleConditions,
  type BillingRuleType,
  type DistanceSource,
  type EvaluatedBillingItemDraft,
  type EvaluatedComponentBreakdown,
  type SimpleRuleComponentDsl,
} from './billing.types';
import type { ContractVersion } from './contract.entity';
import { MoneyDecimal, type RoundingMode } from './money-decimal.vo';

function matchesConditions(
  conditions: BillingRuleConditions | undefined,
  fact: BillableOperationalFact,
): boolean {
  if (!conditions) return true;
  if (conditions.vehicleCategories && conditions.vehicleCategories.length > 0) {
    if (!fact.vehicleCategory || !conditions.vehicleCategories.includes(fact.vehicleCategory)) {
      return false;
    }
  }
  return true;
}

function evaluateSimpleComponent(
  component: SimpleRuleComponentDsl,
  fact: BillableOperationalFact,
  roundingMode: RoundingMode,
): EvaluatedComponentBreakdown | null {
  if (!matchesConditions(component.conditions, fact)) {
    return null;
  }

  const unitPrice = MoneyDecimal.parse(component.unitPrice);
  let quantity = MoneyDecimal.ZERO;
  let unit = 'UNIT';
  let distanceSource: DistanceSource | undefined;
  let includedKm: string | undefined;

  switch (component.ruleType) {
    case 'PER_PASSENGER':
      unit = 'PASSENGER';
      quantity = MoneyDecimal.parse(fact.transportedPassengers);
      break;

    case 'PER_TRIP':
      unit = 'TRIP';
      quantity = MoneyDecimal.parse(1);
      break;

    case 'PER_KM': {
      unit = 'KM';
      distanceSource = component.conditions?.distanceSource ?? 'PLANNED';
      const rawKmStr =
        distanceSource === 'ACTUAL'
          ? (fact.actualDistanceKm ?? fact.plannedDistanceKm)
          : fact.plannedDistanceKm;
      const rawKm = MoneyDecimal.parse(rawKmStr);
      if (component.conditions?.includedKm !== undefined) {
        includedKm = component.conditions.includedKm;
        const included = MoneyDecimal.parse(includedKm);
        const diff = rawKm.subtract(included);
        quantity = diff.isNegative() ? MoneyDecimal.ZERO : diff;
      } else {
        quantity = rawKm;
      }
      break;
    }

    case 'PER_VEHICLE_DAY':
      unit = 'VEHICLE_DAY';
      quantity = MoneyDecimal.parse(fact.vehicleDays ?? 1);
      break;

    case 'PER_TIME':
      unit = 'MINUTE';
      quantity = MoneyDecimal.parse(fact.durationMinutes);
      break;

    case 'FIXED':
      unit = 'FIXED';
      quantity = MoneyDecimal.parse(1);
      break;
  }

  const calc = quantity.multiplyWithProvenance(unitPrice, roundingMode, 2);
  return {
    componentCode: component.componentCode,
    ruleType: component.ruleType,
    unit,
    quantity: quantity.toNumericString(),
    unitPrice: unitPrice.toNumericString(),
    unroundedIntermediate: calc.unroundedIntermediate,
    roundingMode: calc.roundingMode,
    amount: calc.rounded.toNumericString(),
    distanceSource,
    includedKm,
  };
}

/**
 * Motor determinístico puro de avaliação da DSL de faturamento (Seções 4–13 de billing.md).
 * Usa exclusivamente aritmética BigInt (MoneyDecimal) e produz provenance integral.
 */
export class BillingRuleEvaluator {
  static evaluateFact(
    contractVersion: ContractVersion,
    fact: BillableOperationalFact,
  ): EvaluatedBillingItemDraft[] {
    if (contractVersion.status !== 'ACTIVE') {
      throw new BillingDomainError(
        'CONTRACT_VERSION_NOT_ACTIVE',
        `ContractVersion v${contractVersion.versionNumber} must be ACTIVE to evaluate billing facts`,
      );
    }

    const rulesToRun =
      contractVersion.rulesSnapshot.length > 0
        ? contractVersion.rulesSnapshot
        : contractVersion.billingRules
            .filter((r) => r.status === 'ACTIVE')
            .map((r) => r.toSnapshot());

    const orderedRules = [...rulesToRun].sort(
      (a, b) => a.priority - b.priority || a.ruleCode.localeCompare(b.ruleCode),
    );

    const items: EvaluatedBillingItemDraft[] = [];

    for (const rule of orderedRules) {
      if (rule.status !== 'ACTIVE') continue;
      if (!matchesConditions(rule.parameters.conditions, fact)) continue;

      const componentsToEval: SimpleRuleComponentDsl[] =
        rule.ruleType === 'COMPOSITE'
          ? (rule.parameters.components ?? [])
          : [
              {
                componentCode: rule.ruleCode,
                ruleType: rule.ruleType as Exclude<BillingRuleType, 'COMPOSITE'>,
                unitPrice: rule.parameters.unitPrice ?? '0.0000',
                conditions: rule.parameters.conditions,
                description: rule.parameters.description,
              },
            ];

      const evaluatedComponents: EvaluatedComponentBreakdown[] = [];
      let total = MoneyDecimal.ZERO;

      for (const comp of componentsToEval) {
        const res = evaluateSimpleComponent(comp, fact, contractVersion.roundingMode);
        if (res) {
          evaluatedComponents.push(res);
          total = total.add(MoneyDecimal.parse(res.amount));
        }
      }

      if (evaluatedComponents.length === 0) {
        continue;
      }

      const isSingle = evaluatedComponents.length === 1;
      const single = evaluatedComponents[0];

      items.push({
        sourceType: fact.sourceType,
        sourceId: fact.sourceId,
        contractVersionId: contractVersion.id,
        contractVersionNumber: contractVersion.versionNumber,
        billingRuleId: rule.id,
        ruleCode: rule.ruleCode,
        ruleType: rule.ruleType,
        description:
          rule.parameters.description ??
          `${rule.ruleCode} (${rule.ruleType}) - v${contractVersion.versionNumber}`,
        quantity: isSingle ? single.quantity : '1.0000',
        unit: isSingle ? single.unit : 'COMPOSITE',
        unitPrice: isSingle ? single.unitPrice : null,
        amount: total.toNumericString(),
        currencyCode: contractVersion.currencyCode,
        calculationSnapshot: {
          factSnapshot: {
            sourceType: fact.sourceType,
            sourceId: fact.sourceId,
            occurredAt: fact.occurredAt.toISOString(),
            clientCompanyId: fact.clientCompanyId,
            vehicleCategory: fact.vehicleCategory,
            transportedPassengers: fact.transportedPassengers,
            plannedDistanceKm: fact.plannedDistanceKm,
            actualDistanceKm: fact.actualDistanceKm,
            durationMinutes: fact.durationMinutes,
            vehicleDays: fact.vehicleDays,
          },
          contractVersionId: contractVersion.id,
          contractVersionNumber: contractVersion.versionNumber,
          billingRuleId: rule.id,
          ruleCode: rule.ruleCode,
          ruleType: rule.ruleType,
          roundingMode: contractVersion.roundingMode,
          components: evaluatedComponents,
          totalAmount: total.toNumericString(),
        },
      });
    }

    return items;
  }
}
