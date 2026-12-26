"""SQL helpers."""


def like_escape(value: str) -> str:
    """Escape LIKE/ILIKE wildcards so user input is matched literally. Use with ``ilike(..., escape="\\")``."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
