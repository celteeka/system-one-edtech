"""Task definitions shared by adapters, the runner and metrics."""

ROUTE = "route"
HAS_ANSWER = "has_answer"
EXTRACT = "extract"
GRADE = "grade"

ROUTE_LABELS: tuple[str, ...] = (
    "answered",
    "confused",
    "needs_help",
    "account_request",
    "off_topic",
)
HAS_ANSWER_LABELS: tuple[str, ...] = ("yes", "no")
GRADE_LABELS: tuple[str, ...] = (
    "correct",
    "small_error",
    "wrong_structure",
    "in_spanish",
)

# Precedence for mixed-intent items: the highest-precedence intent becomes
# gold_route, the other one secondary_route (see data/ANSWER_KEY.md).
ROUTE_PRECEDENCE: tuple[str, ...] = (
    "needs_help",
    "account_request",
    "answered",
    "confused",
    "off_topic",
)

LABELS: dict[str, tuple[str, ...]] = {
    ROUTE: ROUTE_LABELS,
    HAS_ANSWER: HAS_ANSWER_LABELS,
    GRADE: GRADE_LABELS,
}

LANGUAGES: tuple[str, ...] = ("en", "es", "mixed")
