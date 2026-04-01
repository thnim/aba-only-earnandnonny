def apply(extensions, strategy_specification: str):
    """
    Calculate the set of accepted formulas from a set of extensions (sets of arguments) and evaluation strategy

    :param extensions: The extensions (sets of collectively accepted arguments).
    :param strategy_specification: The evaluation strategy (e.g., skeptical or credulous).
    """
    ext_list = list(extensions or [])
    if not ext_list:
        return frozenset()

    if strategy_specification == 'Skeptical':
        common = set(ext_list[0])
        for ext in ext_list[1:]:
            common.intersection_update(ext)
        return frozenset(common)

    if strategy_specification == 'Credulous':
        merged = set()
        for ext in ext_list:
            merged.update(ext)
        return frozenset(merged)

    raise ValueError("strategy_specification must be 'Skeptical' or 'Credulous'")
