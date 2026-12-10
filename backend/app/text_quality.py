from __future__ import annotations

import re
import unicodedata

from .knowledge_domain import excerpt

_CONTROL_CHARACTERS = re.compile(r"[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]")
_SENTENCE_BREAKS = re.compile(r"(?<=[。！？!?；;])|\n+")
_CJK = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
_LATIN_WORD = re.compile(r"[A-Za-z]{2,}")
_NUMBER_TOKEN = re.compile(r"\d+")
_ISOLATED_TOKEN = re.compile(r"(?<![A-Za-z0-9])[A-Za-z0-9](?![A-Za-z0-9])")
_SYMBOL = re.compile(r"[^\w\u3400-\u4dbf\u4e00-\u9fff\s，。！？；：、,.!?;:()（）【】《》\"'“”‘’]")
_REPEATED_SYMBOL_RUN = re.compile(r"([\\/|>_=+*#~^])\1{2,}")
_CODE_ARTIFACT = re.compile(
    r"(?:\\>|</?[A-Za-z][^>]*>|Console\.\w+|TextEmitter|FontWeight|fontSize|\bText\s*\()"
)
_PLACEHOLDER_PREFIXES = (
    "图片资料：",
    "图片资料:",
    "图片已保存；",
    "图片已保存;",
    "这张图片暂未提取到可读文字",
)


def _normalize(value: str) -> str:
    text = unicodedata.normalize("NFKC", value)
    text = _CONTROL_CHARACTERS.sub(" ", text)
    text = _REPEATED_SYMBOL_RUN.sub(" ", text)
    return re.sub(r"[ \t\f\v]+", " ", text).strip()


def _is_readable_segment(segment: str) -> bool:
    compact = "".join(segment.split())
    if len(compact) < 8:
        return False
    if _CODE_ARTIFACT.search(segment):
        return False

    cjk_count = len(_CJK.findall(segment))
    latin_words = _LATIN_WORD.findall(segment)
    number_tokens = _NUMBER_TOKEN.findall(segment)
    isolated_count = len(_ISOLATED_TOKEN.findall(segment))
    token_count = len(latin_words) + len(number_tokens) + isolated_count
    symbol_count = len(_SYMBOL.findall(segment))
    alphanumeric_count = cjk_count + sum(len(word) for word in latin_words) + sum(
        len(number) for number in number_tokens
    )

    if compact and alphanumeric_count / len(compact) < 0.52:
        return False
    if symbol_count > max(3, len(compact) * 0.1):
        return False
    if token_count and isolated_count / token_count > 0.28:
        return False
    if isolated_count >= 4:
        return False
    short_latin_words = [word for word in latin_words if len(word) <= 3]
    if cjk_count and (
        len(short_latin_words) >= 2
        or isolated_count >= 2
        or len(latin_words) > max(3, cjk_count // 3)
    ):
        return False

    has_sentence_break = bool(re.search(r"[，。！？；：,.!?;:]", segment))
    chinese_is_readable = cjk_count >= 6 and (
        has_sentence_break or cjk_count >= 8
    )
    english_is_readable = cjk_count == 0 and len(latin_words) >= 3 and (
        has_sentence_break or len(latin_words) >= 7
    )
    return chinese_is_readable or english_is_readable


def clean_ocr_text(value: str, *, limit: int | None = 1600) -> str:
    """Keep prose-like OCR segments; use limit=None for the full readable text."""
    original = value.strip()
    if original.startswith(_PLACEHOLDER_PREFIXES):
        return original[:limit]
    normalized = _normalize(value)
    if not normalized:
        return ""
    if normalized.startswith(_PLACEHOLDER_PREFIXES):
        return normalized[:limit]

    kept: list[str] = []
    for raw_segment in _SENTENCE_BREAKS.split(normalized):
        segment = re.sub(r"\s+", " ", raw_segment).strip(" \t-—_|·•")
        if not segment or segment in kept or not _is_readable_segment(segment):
            continue
        kept.append(segment)

    cleaned = "\n\n".join(kept)
    return cleaned[:limit].strip()


def clean_ocr_excerpt(value: str, *, limit: int = 220) -> str:
    return excerpt(clean_ocr_text(value, limit=limit), limit)
