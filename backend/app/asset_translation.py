from __future__ import annotations

import asyncio
import hashlib
import re
from typing import TYPE_CHECKING

from .knowledge_domain import AssetDetail
from .model_gateway import MockProvider, ModelProvider

if TYPE_CHECKING:
    from .knowledge_store import KnowledgeStore

_CJK = re.compile(r"[\u3400-\u4dbf\u4e00-\u9fff]")
_ENGLISH_WORD = re.compile(r"[A-Za-z]{2,}(?:['’-][A-Za-z]+)*")
_ENGLISH_PHRASE = re.compile(r"(?:\b[A-Za-z]+[ \t\r\n]+){3}[A-Za-z]+\b")
_NUMBER_IDENTIFIER = re.compile(r"(?<!\d)(?:\d{4,}|0\d+)(?!\d)")
MAX_BATCH_CHARACTERS = 6000
TRANSLATION_TIMEOUT_SECONDS = 30


def content_hash(content: str) -> str:
    return hashlib.sha256(content.encode("utf-8")).hexdigest()


def needs_chinese_translation(content: str) -> bool:
    """Recognize English prose without treating a few technical names as prose."""
    words = _ENGLISH_WORD.findall(content)
    latin_count = sum(map(len, words))
    chinese_count = len(_CJK.findall(content))
    if not words:
        return False
    if not chinese_count:
        return len(words) >= 2 or latin_count >= 8
    return (
        len(words) >= 6
        and latin_count >= 30
        and (latin_count > chinese_count * 1.5 or bool(_ENGLISH_PHRASE.search(content)))
    )


def _source_batches(content: str):
    """Split at nearby line/word boundaries, preserving every source character."""
    start = 0
    while start < len(content):
        end = min(start + MAX_BATCH_CHARACTERS, len(content))
        if end < len(content):
            boundary = max(
                content.rfind("\n", start + MAX_BATCH_CHARACTERS // 2, end),
                content.rfind(" ", start + MAX_BATCH_CHARACTERS // 2, end),
            )
            if boundary >= 0:
                end = boundary + 1
        yield content[start:end]
        start = end


class TranslationUnavailable(Exception):
    pass


class TranslationSourceChanged(Exception):
    pass


class AssetTranslationService:
    def __init__(self, store: KnowledgeStore, provider: ModelProvider):
        self.store = store
        self.provider = provider

    async def translate(self, asset_id: str, workspace_id: str) -> AssetDetail:
        asset = self.store.get_asset(asset_id, workspace_id)
        if asset is None:
            raise KeyError(asset_id)
        if asset.chinese_content or not asset.needs_translation:
            return asset
        if isinstance(self.provider, MockProvider):
            raise TranslationUnavailable()

        translated: list[str] = []
        try:
            # This deadline covers every batch together, rather than granting
            # another 30 seconds to each chunk of a long OCR document.
            async with asyncio.timeout(TRANSLATION_TIMEOUT_SECONDS):
                for batch in _source_batches(asset.content):
                    if not needs_chinese_translation(batch):
                        translated.append(batch.strip())
                        continue
                    answer = await self.provider.complete_json(
                        "translation",
                        {
                            "text": batch,
                            "output_schema": {
                                "type": "object",
                                "properties": {"text": {"type": "string"}},
                                "required": ["text"],
                            },
                        },
                    )
                    text = answer.get("text") if isinstance(answer, dict) else None
                    if not isinstance(text, str):
                        raise ValueError("invalid_translation")
                    text = text.strip()
                    source_english = " ".join(word.casefold() for word in _ENGLISH_WORD.findall(batch))
                    output_english = " ".join(word.casefold() for word in _ENGLISH_WORD.findall(text))
                    unchanged_english = (
                        not _CJK.search(batch)
                        and bool(source_english)
                        and f" {source_english} " in f" {output_english} "
                    )
                    if (
                        not text
                        or unchanged_english
                        or len(_CJK.findall(text)) < 2
                        or needs_chinese_translation(text)
                        or not set(_NUMBER_IDENTIFIER.findall(batch)).issubset(_NUMBER_IDENTIFIER.findall(text))
                    ):
                        raise ValueError("invalid_translation")
                    translated.append(text)
        except Exception as exc:
            raise TranslationUnavailable() from exc

        source_hash = content_hash(asset.content)
        saved = self.store.save_asset_translation(
            asset_id, workspace_id, source_hash, "\n\n".join(translated)
        )
        current = self.store.get_asset(asset_id, workspace_id)
        if current is None:
            raise KeyError(asset_id)
        if not saved or content_hash(current.content) != source_hash:
            raise TranslationSourceChanged()
        return current
