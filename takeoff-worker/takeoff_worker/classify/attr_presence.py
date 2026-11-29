"""Attribute / dynamic-state presence. Empty fingerprint is not a failure for plain blocks."""
from __future__ import annotations

from typing import Literal, Optional

Presence = Literal["not_applicable", "absent", "unreadable", "present"]


def resolve_attr_presence(
    *,
    attribs_expected: bool,
    attribs_extracted: bool,
    attribs_unreadable: bool,
) -> Presence:
    if attribs_unreadable:
        return "unreadable"
    if attribs_extracted:
        return "present"
    if attribs_expected:
        return "absent"
    return "not_applicable"


def resolve_dynamic_presence(
    *,
    is_dynamic: bool,
    visibility_resolved: bool,
    xdata_missing: bool,
) -> Presence:
    if not is_dynamic:
        return "not_applicable"
    if xdata_missing or not visibility_resolved:
        return "unreadable"
    return "present"


def may_auto_confirm_presence(attr: Presence, dynamic: Presence) -> bool:
    """Plain blocks with not_applicable may confirm. unreadable never may."""
    if attr == "unreadable" or dynamic == "unreadable":
        return False
    return True
