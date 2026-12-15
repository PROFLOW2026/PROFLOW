"""Path length in drawing units. A bend or an arc is not the straight end-to-end distance.

Unknown drawing units stay unknown. A non-uniform block scale is not a length.
"""
from __future__ import annotations

import math
from typing import Literal

OverlapKind = Literal["exact", "partial", "envelope", "parallel", "none"]

_LENGTH_TOLERANCE = 1e-6


def segment_length(start: tuple[float, float], end: tuple[float, float], bulge: float = 0.0) -> float:
    """Straight segment, or the arc whose DXF bulge is tan(included angle / 4)."""
    chord = math.hypot(end[0] - start[0], end[1] - start[1])
    if chord == 0.0 or abs(bulge) < 1e-12:
        return chord
    included = 4.0 * math.atan(bulge)
    radius = chord * (1.0 + bulge * bulge) / (4.0 * abs(bulge))
    return abs(radius * included)


def polyline_length(points: list[tuple[float, float]], bulges: list[float] | None = None) -> float:
    if len(points) < 2:
        return 0.0
    total = 0.0
    for index in range(len(points) - 1):
        bulge = 0.0 if not bulges or index >= len(bulges) else bulges[index]
        total += segment_length(points[index], points[index + 1], bulge)
    return total


def arc_length(radius: float, start_deg: float, end_deg: float) -> float | None:
    if radius <= 0 or not math.isfinite(radius):
        return None
    sweep = (end_deg - start_deg) % 360.0
    if sweep == 0.0:
        sweep = 360.0
    return radius * math.radians(sweep)


def sample_arc(
    center: tuple[float, float],
    radius: float,
    start_deg: float,
    end_deg: float,
    steps: int = 16,
) -> list[tuple[float, float]]:
    sweep = (end_deg - start_deg) % 360.0
    if sweep == 0.0:
        sweep = 360.0
    points: list[tuple[float, float]] = []
    for step in range(steps + 1):
        angle = math.radians(start_deg + sweep * step / steps)
        points.append((center[0] + radius * math.cos(angle), center[1] + radius * math.sin(angle)))
    return points


def spline_length(control_points: list[tuple[float, float]]) -> float | None:
    """Sample a uniform cubic through the controls. Fewer than four points is not a reliable spline."""
    if len(control_points) < 4:
        return None
    total = 0.0
    previous = control_points[0]
    samples = 32
    for step in range(1, samples + 1):
        point = _de_casteljau(control_points, step / samples)
        total += math.hypot(point[0] - previous[0], point[1] - previous[1])
        previous = point
    return total


def _de_casteljau(points: list[tuple[float, float]], t: float) -> tuple[float, float]:
    work = list(points)
    while len(work) > 1:
        work = [
            (work[i][0] + (work[i + 1][0] - work[i][0]) * t, work[i][1] + (work[i + 1][1] - work[i][1]) * t)
            for i in range(len(work) - 1)
        ]
    return work[0]


def meters_from_model(length_model: float | None, meters_per_unit: float | None) -> float | None:
    """Convert only when the drawing states its units. No silent scale guess."""
    if length_model is None or meters_per_unit is None:
        return None
    if length_model < 0 or not math.isfinite(length_model) or not math.isfinite(meters_per_unit) or meters_per_unit <= 0:
        return None
    return length_model * meters_per_unit


def transform_point(
    point: tuple[float, float],
    insert: tuple[float, float],
    rotation_deg: float,
    x_scale: float,
    y_scale: float,
) -> tuple[float, float]:
    scaled = (point[0] * x_scale, point[1] * y_scale)
    theta = math.radians(rotation_deg)
    return (
        insert[0] + scaled[0] * math.cos(theta) - scaled[1] * math.sin(theta),
        insert[1] + scaled[0] * math.sin(theta) + scaled[1] * math.cos(theta),
    )


def uniform_scale_length(length_model: float, x_scale: float, y_scale: float) -> float | None:
    if abs(abs(x_scale) - abs(y_scale)) > 1e-6:
        return None
    return length_model * abs(x_scale)


def _near(a: tuple[float, float], b: tuple[float, float], tol: float) -> bool:
    return math.hypot(a[0] - b[0], a[1] - b[1]) <= tol


def classify_overlap(
    left: list[tuple[float, float]],
    right: list[tuple[float, float]],
    *,
    tol: float,
) -> OverlapKind:
    """Exact copies collapse. A pipe's two edges are one run. A nearby parallel pipe stays two runs."""
    if len(left) < 2 or len(right) < 2:
        return "none"
    if (_near(left[0], right[0], tol) and _near(left[-1], right[-1], tol)) or (
        _near(left[0], right[-1], tol) and _near(left[-1], right[0], tol)
    ):
        if abs(polyline_length(left) - polyline_length(right)) <= tol:
            return "exact"
    same_direction = _colinear_overlap(left, right, tol)
    if same_direction == "partial":
        return "partial"
    if same_direction == "exact":
        return "exact"
    gap = _parallel_gap(left, right)
    if gap is None:
        return "none"
    shorter = min(polyline_length(left), polyline_length(right))
    if shorter <= 0:
        return "none"
    if gap <= max(tol, shorter * 0.08):
        return "envelope"
    if gap <= shorter * 0.5:
        return "parallel"
    return "none"


def _colinear_overlap(left: list[tuple[float, float]], right: list[tuple[float, float]], tol: float) -> str:
    if len(left) != 2 or len(right) != 2:
        return "none"
    axis = (left[1][0] - left[0][0], left[1][1] - left[0][1])
    span = math.hypot(*axis)
    if span <= tol:
        return "none"
    unit = (axis[0] / span, axis[1] / span)
    normal = (-unit[1], unit[0])

    def project(point: tuple[float, float]) -> tuple[float, float]:
        dx, dy = point[0] - left[0][0], point[1] - left[0][1]
        return dx * unit[0] + dy * unit[1], abs(dx * normal[0] + dy * normal[1])

    offsets = [project(point)[1] for point in right]
    if max(offsets) > tol:
        return "none"
    start = min(project(right[0])[0], project(right[1])[0])
    end = max(project(right[0])[0], project(right[1])[0])
    overlap = min(span, end) - max(0.0, start)
    if overlap <= tol:
        return "none"
    if overlap >= span - tol and abs((end - start) - span) <= tol:
        return "exact"
    return "partial"


def _parallel_gap(left: list[tuple[float, float]], right: list[tuple[float, float]]) -> float | None:
    if len(left) != 2 or len(right) != 2:
        return None
    left_vec = (left[1][0] - left[0][0], left[1][1] - left[0][1])
    right_vec = (right[1][0] - right[0][0], right[1][1] - right[0][1])
    left_len = math.hypot(*left_vec)
    right_len = math.hypot(*right_vec)
    if left_len == 0 or right_len == 0:
        return None
    cross = abs(left_vec[0] * right_vec[1] - left_vec[1] * right_vec[0]) / (left_len * right_len)
    if cross > 0.05:
        return None
    if abs(left_len - right_len) > max(left_len, right_len) * 0.15:
        return None
    mid_right = ((right[0][0] + right[1][0]) / 2, (right[0][1] + right[1][1]) / 2)
    unit = (left_vec[0] / left_len, left_vec[1] / left_len)
    normal = (-unit[1], unit[0])
    delta = (mid_right[0] - left[0][0], mid_right[1] - left[0][1])
    along = delta[0] * unit[0] + delta[1] * unit[1]
    if along < -left_len * 0.25 or along > left_len * 1.25:
        return None
    return abs(delta[0] * normal[0] + delta[1] * normal[1])


def lengths_agree(actual: float, expected: float, tolerance: float = _LENGTH_TOLERANCE) -> bool:
    return abs(actual - expected) <= tolerance
