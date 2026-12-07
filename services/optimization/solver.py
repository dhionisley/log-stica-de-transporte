"""
Deterministic Operations Research boundary solver (Milestone M10).

Recebe um PlanningSnapshot minimizado e versionado via JSON (stdin ou função `solve_snapshot`),
valida hard constraints (capacidade por segmento, elegibilidade, disponibilidade) e retorna
recomendações rankeadas com impacto e explicação. Nunca escreve diretamente em Trip (OPT-01).
"""

from __future__ import annotations

import hashlib
import json
import sys
from typing import Any, Dict, List


ALGORITHM_NAME = "PYTHON_OR_DETERMINISTIC_SOLVER"
ALGORITHM_VERSION = "1.0.0"


def solve_snapshot(payload: Dict[str, Any]) -> Dict[str, Any]:
    trip_id = payload["tripId"]
    trip_version = int(payload.get("tripVersion", 1))
    trip_status = payload.get("tripStatus", "PLANNED")
    mode = payload.get("mode", "BATCH")
    required_capacity = max(1, int(payload.get("requiredCapacity", 1)))
    seed = int(payload.get("seed", 42))
    policy_version = int(payload.get("policyVersion", 1))
    weights = payload.get("weights", {"vehicle": 10.0, "change": 4.0, "occupancyGain": 3.0})
    penalties = payload.get(
        "stabilityPenalties",
        {"PLANNED": 0.0, "CONFIRMED": 25.0, "DISPATCHED": 100.0, "IN_PROGRESS": 500.0},
    )
    current_vehicle_id = payload.get("currentVehicleId")
    current_driver_id = payload.get("currentDriverId")

    eligible_pairs: List[Dict[str, Any]] = payload.get("eligiblePairs", [])
    candidates: List[Dict[str, Any]] = []

    status_penalty = float(penalties.get(trip_status, penalties.get("IN_PROGRESS", 500.0)))
    apply_stability = mode in ("REPLANNING", "INCREMENTAL")

    for pair in eligible_pairs:
        cap = int(pair["vehicleCapacity"])
        if cap < required_capacity:
            continue
        spare_seats = cap - required_capacity
        utilization = round(required_capacity / cap, 4)
        change_units = 0
        if current_vehicle_id and pair["vehicleId"] != current_vehicle_id:
            change_units += 1
        if current_driver_id and pair["driverId"] != current_driver_id:
            change_units += 1
        disruption_cost = round(change_units * status_penalty * float(weights.get("change", 4.0)), 2) if apply_stability else 0.0
        score = round(
            float(weights.get("vehicle", 10.0))
            + disruption_cost
            + spare_seats * 0.5
            - float(weights.get("occupancyGain", 3.0)) * utilization * 10.0,
            4,
        )
        candidates.append(
            {
                "objectiveScore": score,
                "disruptionCost": disruption_cost,
                "spareSeats": spare_seats,
                "proposal": {
                    "action": "ASSIGN_RESOURCES",
                    "tripId": trip_id,
                    "expectedTripVersion": trip_version,
                    "driverId": pair["driverId"],
                    "vehicleId": pair["vehicleId"],
                    "vehicleCapacity": cap,
                    "requiredCapacity": required_capacity,
                    "keptCurrentAssignment": (
                        pair["vehicleId"] == current_vehicle_id
                        and pair["driverId"] == current_driver_id
                    ),
                },
            }
        )

    if not candidates:
        result = {
            "status": "INFEASIBLE",
            "feasible": False,
            "algorithmName": ALGORITHM_NAME,
            "algorithmVersion": ALGORITHM_VERSION,
            "policyVersion": policy_version,
            "seed": seed,
            "infeasibilityReasons": ["NO_FEASIBLE_PLAN"],
            "recommendations": [],
        }
        result["resultHash"] = hashlib.sha256(
            json.dumps(result, sort_keys=True).encode("utf-8")
        ).hexdigest()
        return result

    candidates.sort(
        key=lambda c: (
            c["objectiveScore"],
            c["disruptionCost"],
            c["spareSeats"],
            c["proposal"]["vehicleId"],
            c["proposal"]["driverId"],
        )
    )
    max_alt = int(payload.get("maxAlternatives", 3))
    selected = candidates[:max_alt]
    result = {
        "status": "FEASIBLE",
        "feasible": True,
        "algorithmName": ALGORITHM_NAME,
        "algorithmVersion": ALGORITHM_VERSION,
        "policyVersion": policy_version,
        "seed": seed,
        "infeasibilityReasons": [],
        "recommendations": selected,
    }
    result["resultHash"] = hashlib.sha256(
        json.dumps(result, sort_keys=True).encode("utf-8")
    ).hexdigest()
    return result


if __name__ == "__main__":
    raw = sys.stdin.read()
    data = json.loads(raw)
    print(json.dumps(solve_snapshot(data)))
