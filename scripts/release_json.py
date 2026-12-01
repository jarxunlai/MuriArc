"""Decode release evidence without silently collapsing duplicate object keys."""

import json
from typing import Any


def loads_unique(source: bytes | str, *, duplicate_error: type[ValueError]) -> Any:
    """Leave encoding, root shape and user-facing errors to the evidence boundary."""
    def unique_object(pairs: list[tuple[str, Any]]) -> dict[str, Any]:
        result = {}
        for key, value in pairs:
            if key in result:
                raise duplicate_error(f"duplicate JSON key: {key}")
            result[key] = value
        return result

    return json.loads(source, object_pairs_hook=unique_object)
