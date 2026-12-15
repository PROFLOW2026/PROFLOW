"""Discipline is a profile on the shared engine, not a second detector.

A missing discipline is electrical and keeps the electrical layer rules and the
full catalog. Communications, security and fire detection count symbols on
layers the electrical allow-list does not name, and they classify only with
their own catalog keys. They do not inherit an electrical library type.
"""
from __future__ import annotations

from contextvars import ContextVar

from ..models import CatalogType
from .rules import DEFAULT_EXCLUDE_BLOCK_PATTERNS, DEFAULT_LINEAR_LAYER_PATTERNS, LayerRules

WORKER_DISCIPLINES = (
    "electrical",
    "communications",
    "security_elv",
    "fire_detection",
    "fire_suppression",
    "plumbing",
    "hvac",
)

# Ready to analyze. Plumbing, suppression and HVAC measure length only when the system is named.
ANALYZABLE = frozenset({
    "electrical",
    "communications",
    "security_elv",
    "fire_detection",
    "fire_suppression",
    "plumbing",
    "hvac",
})

_OPEN_EXCLUDE = [
    r"(?i)^(0|DEFPOINTS)$",
    r"(?i)DIM",
    r"(?i)TITLE",
    r"(?i)FRAME",
    r"(?i)HATCH",
    r"(?i)GRID",
    r"(?i)WALL",
    r"(?i)DOOR",
    r"(?i)WINDOW",
    r"(?i)FURN",
    r"(?i)ARCH",
    r"(?i)COLUMN",
    r"(?i)BEAM",
    r"(?i)STAIR",
    r"כותרת",
    r"מסגרת",
    r"קיר",
    r"דלת",
    r"חלון",
    r"ריהוט",
    r"מידות",
]

SECURITY_KEYS = frozenset({
    "lowv.cctv",
    "lowv.access_control",
    "lowv.pir_sensor",
    "lowv.alarm_sensor",
    "lowv.intercom_panel",
    "lowv.exit_button",
    "lowv.panic",
    "lowv.lock",
    "lowv.panel",
})

FIRE_KEYS = frozenset({
    "fire.smoke_detector",
    "fire.heat_detector",
    "fire.multi_detector",
    "fire.call_point",
    "fire.siren",
    "fire.strobe",
    "fire.panel",
    "fire.io_module",
    "fire.psu",
})


_job_discipline: ContextVar[str | None] = ContextVar("takeoff_job_discipline", default=None)


def set_job_discipline(value: str | None):
    return _job_discipline.set(value)


def reset_job_discipline(token) -> None:
    _job_discipline.reset(token)


def current_job_discipline() -> str | None:
    return _job_discipline.get()


class WorkerDisciplineError(Exception):
    def __init__(self, code: str, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.message = message


def resolve_worker_discipline(value: str | None) -> str:
    if value is None or not str(value).strip():
        return "electrical"
    name = str(value).strip()
    if name not in WORKER_DISCIPLINES:
        raise WorkerDisciplineError("discipline_unknown", "המקצוע שנבחר אינו מוכר. הניתוח לא הופעל כחשמל.")
    if name not in ANALYZABLE:
        raise WorkerDisciplineError("discipline_not_enabled", "המקצוע שנבחר עדיין אינו פעיל. הניתוח לא הופעל כחשמל.")
    return name


def open_layer_rules() -> LayerRules:
    return LayerRules(
        symbol_patterns=[r".+"],
        exclude_layer_patterns=list(_OPEN_EXCLUDE),
        linear_patterns=list(DEFAULT_LINEAR_LAYER_PATTERNS),
        exclude_block_patterns=[
            *DEFAULT_EXCLUDE_BLOCK_PATTERNS,
            r"(?i)WALL",
            r"(?i)DOOR",
            r"(?i)WINDOW",
            r"(?i)FURN",
            r"(?i)COLUMN",
            r"(?i)BEAM",
        ],
    )


_TRADE_LINEAR = [
    r"מים",
    r"ביוב",
    r"ניקוז",
    r"ספרינקלר",
    r"מתז",
    r"מיזוג",
    r"תעלת אוויר",
    r"(?i)DUCT",
    r"(?i)SPRINK",
    r"(?i)PLUMB",
]


def trade_layer_rules() -> LayerRules:
    return LayerRules(
        symbol_patterns=[r".+"],
        exclude_layer_patterns=list(_OPEN_EXCLUDE),
        linear_patterns=[*DEFAULT_LINEAR_LAYER_PATTERNS, *_TRADE_LINEAR],
        exclude_block_patterns=[
            *DEFAULT_EXCLUDE_BLOCK_PATTERNS,
            r"(?i)WALL",
            r"(?i)DOOR",
            r"(?i)WINDOW",
            r"(?i)FURN",
            r"(?i)COLUMN",
            r"(?i)BEAM",
        ],
    )


def job_rules(discipline: str | None, electrical_rules: LayerRules) -> LayerRules:
    name = resolve_worker_discipline(discipline)
    if name == "electrical":
        return electrical_rules
    if name in {"plumbing", "fire_suppression", "hvac"}:
        return trade_layer_rules()
    return open_layer_rules()


def _extra(key: str, category: str, role: str, name_he: str, keywords: list[str], color: str) -> CatalogType:
    return CatalogType(
        key=key,
        category=category,  # type: ignore[arg-type]
        role=role,  # type: ignore[arg-type]
        nameHe=name_he,
        unit="יח'",
        keywordsHe=keywords,
        colorHex=color,
        builtIn=True,
        archived=False,
    )


def _extras(discipline: str) -> list[CatalogType]:
    if discipline == "communications":
        return [_extra("panel.comm_board", "communication", "equipment", "לוח תקשורת", ["לוח תקשורת"], "#7b6ea8")]
    if discipline == "security_elv":
        return [
            _extra("lowv.exit_button", "low_voltage", "device", "לחצן יציאה", ["לחצן יציאה", "REX"], "#8c6d31"),
            _extra("lowv.panic", "low_voltage", "device", "לחצן מצוקה", ["לחצן מצוקה"], "#843c39"),
            _extra("lowv.lock", "low_voltage", "device", "מנעול חשמלי", ["מנעול חשמלי", "מנעול אלקטרומגנטי"], "#7b4173"),
            _extra("lowv.panel", "low_voltage", "equipment", "רכזת בטחון", ["רכזת אזעקה", "רכזת בטחון"], "#393b79"),
        ]
    if discipline == "fire_detection":
        return [
            _extra("fire.io_module", "fire_detection", "device", "מודול גילוי אש", ["מודול כניסה", "מודול יציאה"], "#637939"),
            _extra("fire.psu", "fire_detection", "equipment", "ספק כוח לגילוי אש", ["ספק כוח לגילוי אש"], "#8c6d31"),
        ]
    if discipline == "plumbing":
        return [
            _extra("plumbing.wc", "other", "device", "אסלה", ["אסלה"], "#4c78a8"),
            _extra("plumbing.sink", "other", "device", "כיור", ["כיור"], "#4c78a8"),
            _extra("plumbing.shower", "other", "device", "מקלחת", ["מקלחת"], "#4c78a8"),
            _extra("plumbing.faucet", "other", "device", "ברז", ["ברז"], "#4c78a8"),
            _extra("plumbing.floor_drain", "other", "device", "מחסום רצפה", ["מחסום רצפה"], "#4c78a8"),
            _extra("plumbing.valve", "other", "device", "מגוף", ["מגוף"], "#4c78a8"),
            _extra("plumbing.cold_water", "conduit_tray", "linear", "צנרת מים קרים", ["צנרת מים קרים"], "#4c78a8"),
            _extra("plumbing.hot_water", "conduit_tray", "linear", "צנרת מים חמים", ["צנרת מים חמים"], "#e45756"),
            _extra("plumbing.sewage", "conduit_tray", "linear", "צנרת ביוב", ["צנרת ביוב"], "#6b4c3b"),
            _extra("plumbing.drain", "conduit_tray", "linear", "צנרת ניקוז", ["צנרת ניקוז"], "#72b7b2"),
            _extra("plumbing.rain", "conduit_tray", "linear", "צנרת מי גשם", ["צנרת מי גשם"], "#54a24b"),
        ]
    if discipline == "fire_suppression":
        return [
            _extra("sprinkler.head", "other", "device", "ספרינקלר", ["ספרינקלר", "מתז"], "#d62728"),
            _extra("sprinkler.hose_reel", "other", "device", "גלגלון", ["גלגלון"], "#d62728"),
            _extra("sprinkler.cabinet", "other", "device", "ארון כיבוי אש", ["ארון כיבוי אש"], "#d62728"),
            _extra("sprinkler.hydrant", "other", "device", "הידרנט", ["הידרנט"], "#d62728"),
            _extra("sprinkler.pipe", "conduit_tray", "linear", "צנרת ספרינקלרים", ["צנרת ספרינקלרים"], "#d62728"),
        ]
    if discipline == "hvac":
        return [
            _extra("hvac.indoor", "other", "equipment", "יחידת פנים", ["יחידת פנים"], "#17becf"),
            _extra("hvac.outdoor", "other", "equipment", "יחידת חוץ", ["יחידת חוץ"], "#17becf"),
            _extra("hvac.diffuser", "other", "device", "מפזר אוויר", ["מפזר אוויר"], "#17becf"),
            _extra("hvac.grille", "other", "device", "גריל", ["גריל"], "#17becf"),
            _extra("hvac.duct_rect", "conduit_tray", "linear", "תעלת אוויר", ["תעלת אוויר"], "#17becf"),
            _extra("hvac.gas_pipe", "conduit_tray", "linear", "צנרת גז", ["צנרת גז"], "#17becf"),
        ]
    return []


def _belongs(item: CatalogType, discipline: str) -> bool:
    if discipline == "communications":
        return item.key.startswith("comm.") or item.key.startswith("linear.")
    if discipline == "security_elv":
        return item.key in SECURITY_KEYS
    if discipline == "fire_detection":
        return item.key in FIRE_KEYS
    if discipline == "plumbing":
        return item.key.startswith("plumbing.")
    if discipline == "fire_suppression":
        return item.key.startswith("sprinkler.")
    if discipline == "hvac":
        return item.key.startswith("hvac.")
    return True


def catalog_for_job(catalog: list[CatalogType], discipline: str | None) -> list[CatalogType]:
    """Electrical keeps the list it was given. Another discipline gets its keys only."""
    name = resolve_worker_discipline(discipline)
    if name == "electrical":
        return catalog
    picked = [item for item in catalog if _belongs(item, name)]
    have = {item.key for item in picked}
    picked.extend(extra for extra in _extras(name) if extra.key not in have)
    if name == "fire_detection":
        widened: list[CatalogType] = []
        for item in picked:
            if item.key == "fire.siren" and "צופר" not in item.keywordsHe:
                widened.append(item.model_copy(update={"keywordsHe": [*item.keywordsHe, "צופר"]}))
            elif item.key == "fire.panel" and "רכזת גילוי אש" not in item.keywordsHe:
                widened.append(item.model_copy(update={"keywordsHe": [*item.keywordsHe, "רכזת גילוי אש"]}))
            else:
                widened.append(item)
        return widened
    return picked
