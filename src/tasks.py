"""Task definitions shared by adapters, the runner and metrics."""

ROUTE = "route"
EXTRACT = "extract"
GRADE = "grade"

LABELS: dict[str, tuple[str, ...]] = {
    ROUTE: ("answered", "confused", "needs_help", "off_topic"),
    GRADE: ("correct", "small_error", "wrong_structure", "in_spanish"),
}
