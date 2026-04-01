#!/usr/bin/env python3
"""Compute ABA extensions for selectable semantics using py_arg.

Input: JSON via stdin with keys:
  - language: [str]
  - assumptions: [str]
  - contraries: {assumption: contrary_atom}
  - rules: [{name, premises, conclusion}]
  - query: optional str

Output: JSON to stdout.
"""

from __future__ import annotations

import json
import sys
from typing import Dict, Iterable, List, Set

from py_arg.aba_classes.aba_framework import ABAF
from py_arg.aba_classes.rule import Rule
from extensions_functions.get_abaf_extensions import apply as get_abaf_extensions
from extensions_functions.get_accepted_assumptions import (
    apply as get_accepted_assumptions,
)


def forward_closure(base: Set[str], rules: Iterable[Dict[str, object]]) -> Set[str]:
    """Derive atoms reachable from an assumption extension via forward chaining."""
    derived = set(base)
    changed = True
    while changed:
        changed = False
        for r in rules:
            premises = set(r.get("premises", []))
            conclusion = str(r.get("conclusion", ""))
            if conclusion and premises.issubset(derived) and conclusion not in derived:
                derived.add(conclusion)
                changed = True
    return derived


def validate(payload: Dict[str, object]) -> None:
    language = set(payload.get("language", []))
    assumptions = set(payload.get("assumptions", []))
    contraries = payload.get("contraries", {}) or {}
    rules = payload.get("rules", []) or []

    missing_contraries = sorted(a for a in assumptions if a not in contraries)
    if missing_contraries:
        raise ValueError(
            "Missing contrary mapping for assumptions: " + ", ".join(missing_contraries)
        )

    invalid_rule_atoms: List[str] = []
    for idx, r in enumerate(rules, start=1):
        premises = set(r.get("premises", []))
        conclusion = str(r.get("conclusion", ""))
        unknown = sorted(x for x in premises | {conclusion} if x and x not in language)
        if unknown:
            invalid_rule_atoms.append(f"rule[{idx}] unknown atoms: {', '.join(unknown)}")
    if invalid_rule_atoms:
        raise ValueError("; ".join(invalid_rule_atoms))

    semantics = str(payload.get("semantics_specification", "Preferred")).strip()
    if not semantics:
        raise ValueError("semantics_specification must not be empty")

    strategy = str(payload.get("strategy_specification", "Credulous")).strip()
    if strategy not in {"Credulous", "Skeptical"}:
        raise ValueError(
            "strategy_specification must be 'Credulous' or 'Skeptical'"
        )


def main() -> int:
    try:
        raw = sys.stdin.read().strip()
        payload = json.loads(raw) if raw else {}
        validate(payload)

        language = set(payload.get("language", []))
        assumptions = set(payload.get("assumptions", []))
        contraries = dict(payload.get("contraries", {}))
        rule_defs = payload.get("rules", []) or []

        rules = set()
        for idx, r in enumerate(rule_defs, start=1):
            name = str(r.get("name") or f"Rule{idx}")
            premises = set(r.get("premises", []))
            conclusion = str(r.get("conclusion", ""))
            rules.add(Rule(name, premises, conclusion))

        framework = ABAF(assumptions, rules, language, contraries)
        semantics_specification = str(
            payload.get("semantics_specification", "Preferred")
        ).strip() or "Preferred"
        strategy_specification = str(
            payload.get("strategy_specification", "Credulous")
        ).strip() or "Credulous"
        exts = get_abaf_extensions(framework, semantics_specification)
        accepted_assumptions = sorted(
            [str(x) for x in get_accepted_assumptions(exts, strategy_specification)]
        )

        query = payload.get("query")
        normalized_exts: List[List[str]] = []
        derived_per_ext: List[List[str]] = []
        query_in_ext = []
        for ext in exts:
            ext_set = set(ext)
            derived = forward_closure(ext_set, rule_defs)
            normalized_exts.append(sorted(ext_set))
            derived_per_ext.append(sorted(derived))
            if query:
                query_in_ext.append(bool(str(query) in derived))

        response = {
            "semantics_specification": semantics_specification,
            "strategy_specification": strategy_specification,
            "extensions": normalized_exts,
            "derived": derived_per_ext,
            "accepted_assumptions": accepted_assumptions,
            "count": len(normalized_exts),
        }
        if query:
            response["query"] = str(query)
            response["credulous"] = any(query_in_ext)
            response["skeptical"] = all(query_in_ext) if normalized_exts else False

        print(json.dumps(response, ensure_ascii=False))
        return 0
    except Exception as exc:  # pylint: disable=broad-except
        print(json.dumps({"error": str(exc)}))
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
