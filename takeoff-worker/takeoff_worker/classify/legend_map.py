"""Rule-based legend text -> catalog typeKey with scored fuzzy matching."""
from __future__ import annotations

import re
from dataclasses import dataclass

from ..models import CatalogType, Confidence
from .text_norm import _final_to_standard, normalize_legend_text

# Single-word legend roots that appear inside many longer catalog keywords.
_HEB_SHORT_ROOT: dict[str, str] = {
    "שקע": "power.socket.single",
}

NEGATIVE_PAIRS: dict[str, tuple[str, ...]] = {
    "light.emergency": ("רגיל", "לא חירום", "לא חירום"),
    "power.socket.single": ("חירום", "גוף תאורה", 'ג"ת'),
    "fire.smoke_detector": ("אזעקה", "לא שריפה"),
    "light.recessed": ("חירום",),
}

_TV = re.compile(r"טלוויזיה|טלויזיה|טל[\"״']?\s*כ|coax|\btv\b|אנטנה", re.I)
_PHONE = re.compile(r"טלפון|שקע\s*בזק|בזק\s*שקע")
_BEZEQ_SOCKET = re.compile(r"שקע\s*בזק|בזק\s*שקע")
_DATA = re.compile(r"תקשורת|נקודת מחשב|נקודת נתונים|נקודת רשת|\brj45\b|\butp\b|\bdata\b|\bnetwork\b", re.I)
_LIGHT = re.compile(r"גוף תאורה|ג[\"״']?ת\b|תאורת|תאורה|פנדל|מנורה|ברקת|נקודת מאור|מאור")
_SWITCH = re.compile(r"מפסק|מפסח")
_SOCKET = re.compile(r"בית תקע|שקע|נקודת כח|נקודת כוח")
_PANEL_DEST = re.compile(r"ללוח|ישר ללוח")
_COMBINED_SOCKET = re.compile(r"משולב")
_CONTINUATION_HEAD = re.compile(r"(?i)^(כנ\s*[\"'״׳]?\s*ל|as above|ditto|same)\b")
_CONTINUATION_ANY = re.compile(r"(?i)(כנ\s*[\"'״׳]?\s*ל|as above|ditto|same)\b")
_CONT_ATTR = (
    (re.compile(r"תלת[\s\-]*פאז"), "three_phase"),
    (re.compile(r"משולש"), "triple"),
    (re.compile(r"כפול"), "double"),
    (re.compile(r"מוגן מים|הרמטי|\bip\b", re.I), "ip"),
)
_SOCKET_RANK = (
    "power.socket.three_phase",
    "power.socket.dedicated",
    "power.socket.ip",
    "power.socket.triple",
    "power.socket.double",
    "power.socket.single",
)


@dataclass(frozen=True)
class LegendMatch:
    type_key: str
    confidence: Confidence
    score: float
    ambiguous: bool = False


_GENERIC_ONE_WORD = {
    "שקע",
    "מאור",
    "תאורה",
    "לוח",
    "כח",
    "כוח",
    "ip",
    "tv",
    "data",
    "utp",
    "network",
}


def _keyword_may_assign(keyword: str, description: str) -> bool:
    """Generic one-word roots stay whole-description only. Distinctive terms may appear inside a sentence."""
    words = [part for part in keyword.split() if part]
    if len(words) >= 2:
        return True
    folded = keyword.casefold()
    if folded in _GENERIC_ONE_WORD:
        return " ".join(keyword.casefold().split()) == " ".join(description.casefold().split())
    return True


def _with_token_order_restored(text: str) -> str:
    """``match_legend_text`` stores visual Hebrew. A catalog phrase is logical."""
    return " ".join(reversed(text.split()))


def _phrase_in(hay: str, phrase: str) -> bool:
    """A keyword must not match inside a longer Hebrew word (אחר inside אחרת)."""
    if not phrase:
        return False
    return re.search(rf"(?<![\u0590-\u05FF]){re.escape(phrase)}(?![\u0590-\u05FF])", hay) is not None


def _tokens(text: str) -> set[str]:
    t = re.sub(r"[^\w\u0590-\u05FF]+", " ", text.lower())
    return {w for w in t.split() if len(w) >= 2}


_STATED_SOCKETS = re.compile(r"(?<!\d)(\d+)\s*שקע")
_STATED_SOCKETS_AFTER = re.compile(r"שקע[א-ת]*\s+(\d+)(?!\d)")


def is_socket_bank(text: str) -> bool:
    """A socket cluster (מקבץ שקעים). Not one outlet, and not a count by itself."""
    if not text.strip():
        return False
    folded = normalize_legend_text(text, decoded_by="pdf_text")
    return "מקבצ" in folded and "שקע" in folded


def stated_socket_count(text: str) -> int | None:
    """Sockets the legend actually writes, as in '4 שקעים'.

    A module count ('4 מודולים') or a model code ('ג-17') is not a socket count.
    None means the quantity is unknown and must not be invented.
    """
    if not text.strip():
        return None
    folded = normalize_legend_text(text, decoded_by="pdf_text")
    restored = normalize_legend_text(folded, decoded_by="pdf_text")
    for blob in (folded, restored):
        found = _STATED_SOCKETS.search(blob) or _STATED_SOCKETS_AFTER.search(blob)
        if found:
            return int(found.group(1))
    return None


def legend_families(text: str) -> frozenset[str]:
    """Primary accessory families named in the sentence. Attributes are not families."""
    found: set[str] = set()
    if _TV.search(text):
        found.add("tv")
    if _PHONE.search(text):
        found.add("phone")
    if _DATA.search(text):
        found.add("data")
    if _LIGHT.search(text):
        found.add("light")
    if _SWITCH.search(text):
        found.add("switch")
    if _SOCKET.search(text):
        found.add("socket")
    return frozenset(found)


def is_legend_continuation(text: str) -> bool:
    folded = " ".join((text or "").split())
    return bool(_CONTINUATION_HEAD.match(folded) or _CONTINUATION_ANY.search(folded))


def continuation_attribute(text: str) -> str | None:
    """One professional attribute from 'כנ\"ל אך …'. None when the link is not certain."""
    folded = " ".join((text or "").split())
    if not is_legend_continuation(folded):
        return None
    hits = [name for rx, name in _CONT_ATTR if rx.search(folded)]
    if len(hits) != 1:
        return None
    return hits[0]


def apply_continuation_type(source_key: str | None, attr: str | None) -> str | None:
    """Keep the source accessory type and apply one catalog attribute when that type exists."""
    if not source_key or not attr:
        return None
    if attr == "ip":
        if source_key.startswith("light."):
            return source_key
        if source_key == "power.socket.single":
            return "power.socket.ip"
        return None
    if attr == "double":
        if source_key in ("power.socket.single", "power.socket.ip"):
            return "power.socket.double"
        return None
    if attr == "triple":
        if source_key in ("power.socket.single", "power.socket.double"):
            return "power.socket.triple"
        return None
    if attr == "three_phase":
        if source_key.startswith("power.socket"):
            return "power.socket.three_phase"
        return None
    return None


def _family_allows(families: frozenset[str], type_key: str, text: str = "") -> bool:
    if "tv" in families and not type_key.startswith("comm.tv"):
        return False
    if "phone" in families and "tv" not in families and not type_key.startswith("comm.phone"):
        return False
    if "data" in families and not families & {"tv", "phone"} and not type_key.startswith("comm.data"):
        return False
    if "light" in families and type_key.startswith("power.socket"):
        return False
    if "light" in families and type_key.startswith("panel."):
        return False
    if "socket" in families and type_key.startswith("light."):
        return False
    if "socket" in families and type_key.startswith("panel."):
        return False
    if "switch" in families and type_key.startswith("power.socket"):
        return False
    if "switch" in families and "socket" in families:
        return False
    if "switch" in families and "light" in families and re.search(r"^\s*מפסק", text) and type_key.startswith("light."):
        return False
    return True


def _pick_specialized(cands: list[LegendMatch]) -> LegendMatch | None:
    if not cands:
        return None
    by_key: dict[str, LegendMatch] = {}
    for cand in cands:
        prev = by_key.get(cand.type_key)
        if prev is None or cand.score > prev.score:
            by_key[cand.type_key] = cand
    keys = set(by_key)
    if len(keys) == 1:
        return next(iter(by_key.values()))
    ranked = [key for key in _SOCKET_RANK if key in keys]
    others = keys - set(_SOCKET_RANK)
    if ranked and not others:
        return by_key[ranked[0]]
    for prefix in ("light.", "comm.", "control.", "fire.", "panel."):
        group = [key for key in keys if key.startswith(prefix)]
        if group and len(group) == len(keys):
            return max((by_key[key] for key in group), key=lambda item: item.score)
    return None


def match_legend_text(text: str, catalog: list[CatalogType]) -> LegendMatch | None:
    if not text.strip():
        return None
    text = normalize_legend_text(text, decoded_by="pdf_text")
    # A bank stays untyped. '4 שקעים' may name a count; it is still not one single socket.
    if "מקבצ" in text and "שקע" in text:
        return None
    lower = text.lower()
    restored = _with_token_order_restored(lower)
    families = legend_families(lower) | legend_families(restored)
    scored: list[LegendMatch] = []
    longest: dict[str, str] = {}

    for item in catalog:
        if item.archived:
            continue
        score = 0.0
        matched_kw = 0
        for kw in item.keywordsHe:
            kwt = _final_to_standard(kw.lower().strip())
            if not kwt:
                continue
            if not _keyword_may_assign(kwt, lower):
                continue
            if _phrase_in(lower, kwt) or _phrase_in(restored, kwt):
                score += 3.0 + min(len(kwt) / 20.0, 1.5)
                matched_kw += 1
                if len(kwt) > len(longest.get(item.key, "")):
                    longest[item.key] = kwt
        # "פאזי" is shared by single-phase and three-phase lines. A sealed outlet
        # needs a word that actually says it is sealed.
        if item.key == "power.socket.three_phase" and "תלת" not in lower:
            score = 0.0
            matched_kw = 0
        ip_marks = tuple(_final_to_standard(w) for w in ("הרמטי", "מוגן", "ip", "ןפ"))
        if item.key == "power.socket.ip" and not any(w in lower or w in restored for w in ip_marks):
            score = 0.0
            matched_kw = 0
        # חד-תכליתי is a single-purpose emergency light, not a combo fixture.
        if item.key == "light.emergency_combo" and "חד" in lower and "תכלית" in lower and "דו" not in lower:
            score = 0.0
            matched_kw = 0
        for neg in NEGATIVE_PAIRS.get(item.key, ()):
            if neg in text:
                score -= 5.0
        if matched_kw == 0 or score < 2.5:
            longest.pop(item.key, None)
            continue
        if families and not _family_allows(families, item.key, lower):
            longest.pop(item.key, None)
            continue
        conf: Confidence = "low"
        if score >= 5 and matched_kw >= 2:
            conf = "medium"
        if score >= 10 and matched_kw >= 3 and len(item.keywordsHe) <= matched_kw + 1:
            conf = "high"
        scored.append(LegendMatch(item.key, conf, score))

    phrases = list(longest.items())
    kept_keys = {
        key
        for key, phrase in phrases
        if not any(key != other and phrase != other_phrase and phrase in other_phrase for other, other_phrase in phrases)
    }
    kept = [cand for cand in scored if cand.type_key in kept_keys]
    best = _pick_specialized(kept)
    if _BEZEQ_SOCKET.search(lower) and "הארק" not in lower and any(item.key == "comm.phone" for item in catalog):
        return LegendMatch("comm.phone", "high", 12.0)
    if best is None:
        return None
    # "ללוח" is a destination of a socket, not a panel name.
    if "לוח" in lower and not best.type_key.startswith("panel.") and not _PANEL_DEST.search(lower):
        return None
    if _COMBINED_SOCKET.search(lower) and best.type_key in ("power.socket.single", "power.outlet.commercial"):
        return None
    return best