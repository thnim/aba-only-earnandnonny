from py_arg.aba_classes.aba_framework import ABAF

from aba_classes.semantics import get_stable_extensions
from aba_classes.semantics import get_complete_extensions
from aba_classes.semantics import get_conflict_free_extensions
from aba_classes.semantics import get_admissible_extensions
from aba_classes.semantics import get_preferred_extensions
from aba_classes.semantics import get_semi_stable_extensions
from aba_classes.semantics import get_grounded_extensions
from aba_classes.semantics import get_naive_extensions

def apply(abaf: ABAF, semantics_specification: str):
    if semantics_specification == "Stable":
        return get_stable_extensions.get_stable_extensions(abaf)
    if semantics_specification == "Preferred":
        return get_preferred_extensions.get_preferred_extensions(abaf)
    if semantics_specification == "Conflict-Free":
        return get_conflict_free_extensions.get_conflict_free_extensions(abaf)
    if semantics_specification == "Naive":
        return get_naive_extensions.get_naive_extensions(abaf)
    if semantics_specification == "Admissible":
        return get_admissible_extensions.get_admissible_extensions(abaf)
    if semantics_specification == "Complete":
        return get_complete_extensions.get_complete_extensions(abaf)
    if semantics_specification == "SemiStable":
        return get_semi_stable_extensions.get_semi_stable_extensions(abaf)
    if semantics_specification == "Grounded":
        return get_grounded_extensions.get_grounded_extensions(abaf)

    raise ValueError(f"Unsupported semantics_specification: {semantics_specification}")