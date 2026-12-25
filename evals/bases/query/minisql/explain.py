"""Shows the steps of a plan. The rows go from the bottom to the top."""


def explain(step, depth=0):
    lines = [f"{'  ' * depth}{step.label}"]
    for inner in step.inputs:
        lines.extend(explain(inner, depth + 1))
    return lines
