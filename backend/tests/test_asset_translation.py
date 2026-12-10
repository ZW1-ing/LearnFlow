import asyncio
import json
import re

import httpx
import pytest

from app.ingestion import TextExtraction
from app.main import create_app
from app.model_gateway import OpenAICompatibleProvider

SOURCE = (
    "APOLLO 11\n1969\nNeil Armstrong\n"
    "The first crew landed on the Moon.\nThe mission returned safely to Earth.\n01104888"
)
TRANSLATION = "阿波罗11号\n1969年\nNeil Armstrong\n首批宇航员在月球着陆。任务人员安全返回地球。\n01104888"


async def registered_client(app, email="translation@example.com"):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as registration:
        response = await registration.post(
            "/api/auth/register",
            json={"name": "译文测试", "email": email, "password": "EnterprisePass123!"},
        )
    assert response.status_code == 201
    client = httpx.AsyncClient(transport=transport, base_url="http://test", cookies=registration.cookies)
    return client, response.json()["workspace"]["id"]


def image_asset(app, workspace_id, content=SOURCE, *, kind="image"):
    store = app.state.knowledge_store
    course = store.list_courses(workspace_id)[0]
    return store.create_asset(
        workspace_id=workspace_id,
        course_id=course.id,
        kind=kind,
        title="历史照片",
        original_name="history.png",
        mime_type="image/png",
        file_relpath=None,
        extraction=TextExtraction(text=content, status="ready"),
        tags=[],
    )


class TranslationProvider:
    async def complete_json(self, task, payload):
        assert task == "translation"
        assert payload["text"] == SOURCE
        return {"text": TRANSLATION}


@pytest.mark.asyncio
async def test_history_image_translation_is_cached_persistently_without_changing_ocr(tmp_path):
    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    async with client:
        initial = await client.get(f"/api/assets/{asset.id}")
        assert initial.json().get("needsTranslation") is True
        assert initial.json().get("chineseContent") is None

        app.state.asset_translation.provider = TranslationProvider()
        translated = await client.post(f"/api/assets/{asset.id}/translate")
        assert translated.status_code == 200
        assert translated.json()["chineseContent"] == TRANSLATION
        assert translated.json()["content"] == SOURCE
        assert translated.json()["chunks"] == initial.json()["chunks"]

        # Reopen the same database with the offline provider: both reads and
        # translation requests must reuse persisted successful work.
        reopened = create_app(data_dir=tmp_path)
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=reopened),
            base_url="http://test",
            cookies=client.cookies,
        ) as second:
            assert (await second.get(f"/api/assets/{asset.id}")).json()["chineseContent"] == TRANSLATION
            cached = await second.post(f"/api/assets/{asset.id}/translate")
            assert cached.status_code == 200
            assert cached.json()["chineseContent"] == TRANSLATION


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("content", "kind", "expected"),
    [
        (SOURCE, "image", True),
        ("MISSION\nCrew\nLanding\nReturns safely to Earth", "image", True),
        ("这是中文说明，使用 TypeScript 编写，通过 HTTP 访问接口。", "image", False),
        ("课程简介。\nThe crew completed a successful journey to the Moon.", "image", True),
        ("", "image", False),
        (SOURCE, "note", False),
    ],
)
async def test_only_images_with_substantial_english_request_translation(tmp_path, content, kind, expected):
    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id, content, kind=kind)
    async with client:
        response = await client.get(f"/api/assets/{asset.id}")
    assert response.json().get("needsTranslation") is expected


@pytest.mark.asyncio
async def test_mock_provider_reports_translation_unavailable_without_caching_fake_text(tmp_path):
    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
        assert response.status_code == 503
        assert response.json()["detail"] == "translation_unavailable"
        detail = (await client.get(f"/api/assets/{asset.id}")).json()
        assert detail["chineseContent"] is None
        assert detail["content"] == SOURCE


@pytest.mark.asyncio
@pytest.mark.parametrize("answer", [{}, {"text": ""}, {"text": SOURCE}, {"text": None}, {"text": "中文 " + SOURCE}])
async def test_invalid_model_translation_is_never_saved(tmp_path, answer):
    class InvalidProvider:
        async def complete_json(self, task, payload):
            return answer

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    app.state.asset_translation.provider = InvalidProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
        assert response.status_code == 503
        assert response.json()["detail"] == "translation_unavailable"
        assert (await client.get(f"/api/assets/{asset.id}")).json()["chineseContent"] is None


@pytest.mark.asyncio
async def test_translation_access_requires_the_asset_workspace_and_session(tmp_path):
    app = create_app(data_dir=tmp_path)
    owner, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    other, _workspace = await registered_client(app, "other@example.com")
    async with owner, other, httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as anonymous:
        assert (await anonymous.post(f"/api/assets/{asset.id}/translate")).status_code == 401
        assert (await other.post(f"/api/assets/{asset.id}/translate")).status_code == 404


@pytest.mark.asyncio
async def test_changed_original_invalidates_cached_translation(tmp_path):
    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    app.state.asset_translation.provider = TranslationProvider()
    async with client:
        assert (await client.post(f"/api/assets/{asset.id}/translate")).status_code == 200
        with app.state.knowledge_store.connection:
            app.state.knowledge_store.connection.execute(
                "UPDATE knowledge_assets SET content = ? WHERE id = ?",
                ("A different mission returned from the Moon.", asset.id),
            )
        current = (await client.get(f"/api/assets/{asset.id}")).json()
        assert current["chineseContent"] is None
        assert current["needsTranslation"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("delete", [False, True])
async def test_source_changes_during_translation_never_return_or_cache_stale_text(tmp_path, delete):
    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)

    class ChangedSourceProvider:
        async def complete_json(self, task, payload):
            # Store work must remain available while waiting for the model.
            if delete:
                await asyncio.to_thread(app.state.knowledge_store.delete_asset, asset.id, workspace_id)
            else:
                with app.state.knowledge_store.connection:
                    app.state.knowledge_store.connection.execute(
                        "UPDATE knowledge_assets SET content = ? WHERE id = ?",
                        ("A newer mission record describes the journey.", asset.id),
                    )
            return {"text": TRANSLATION}

    app.state.asset_translation.provider = ChangedSourceProvider()
    async with client:
        response = await asyncio.wait_for(client.post(f"/api/assets/{asset.id}/translate"), timeout=2)
        assert response.status_code == (404 if delete else 409)
        assert TRANSLATION not in response.text
        if not delete:
            assert (await client.get(f"/api/assets/{asset.id}")).json()["chineseContent"] is None


@pytest.mark.asyncio
async def test_large_ocr_is_sent_in_full_with_bounded_batches(tmp_path):
    # Numbers and short headings discarded by the readable-text filter still
    # belong to the translation source, including the final OCR paragraph.
    source = ("MISSION\n1969\nThe crew reached the Moon and returned safely.\n" * 240) + "FINAL RECORD 42"
    received = []

    class BatchedProvider:
        async def complete_json(self, task, payload):
            received.append(payload["text"])
            return {"text": "宇航员于1969年到达月球并安全返回。" * 50 + "最终记录42"}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id, source)
    app.state.asset_translation.provider = BatchedProvider()
    async with client:
        translated = await client.post(f"/api/assets/{asset.id}/translate")
    assert translated.status_code == 200
    assert len(received) >= 3
    assert all(len(batch) <= 6000 for batch in received)
    assert "".join(received) == source
    assert translated.json()["content"] == source


@pytest.mark.asyncio
async def test_translation_missing_long_identifier_is_rejected(tmp_path):
    class MissingIdentifierProvider:
        async def complete_json(self, task, payload):
            return {"text": TRANSLATION.replace("01104888", "1104888")}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    app.state.asset_translation.provider = MissingIdentifierProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
        assert response.status_code == 503
        assert (await client.get(f"/api/assets/{asset.id}")).json()["chineseContent"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "wrapped",
    [
        "中文译文：Moon landing",
        "以下是中文翻译：Moon landing",
        "Moon landing（以上内容为中文翻译）",
    ],
)
async def test_short_english_wrapped_in_chinese_translation_label_is_rejected(tmp_path, wrapped):
    class WrappedProvider:
        async def complete_json(self, task, payload):
            return {"text": wrapped}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id, "Moon landing")
    app.state.asset_translation.provider = WrappedProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
        assert response.status_code == 503
        assert (await client.get(f"/api/assets/{asset.id}")).json()["chineseContent"] is None


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("source_id", "output_id", "status"),
    [("011", "11", 503), ("01", "1", 503), ("011", "011", 200), ("01", "01", 200)],
)
async def test_short_number_identifiers_keep_leading_zeroes(tmp_path, source_id, output_id, status):
    class NumberProvider:
        async def complete_json(self, task, payload):
            return {"text": f"记录编号{output_id}"}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id, f"Record number {source_id}")
    app.state.asset_translation.provider = NumberProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
        assert response.status_code == status
        detail = (await client.get(f"/api/assets/{asset.id}")).json()
        if status == 200:
            assert detail["chineseContent"] == f"记录编号{output_id}"
        else:
            assert detail["chineseContent"] is None


@pytest.mark.asyncio
async def test_chinese_and_number_only_batches_are_preserved_without_model_calls(tmp_path):
    source = ("The mission returned safely. " * 230) + ("这是已经识别的中文段落。" * 700) + "\n01104888"

    class MixedBatchProvider:
        async def complete_json(self, task, payload):
            # A model should only receive batches needing translation.
            assert "The mission" in payload["text"]
            numbers = " ".join(re.findall(r"\d{4,}", payload["text"]))
            return {"text": "任务安全返回。" * 300 + numbers}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id, source)
    app.state.asset_translation.provider = MixedBatchProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
    assert response.status_code == 200
    assert source[-2000:] in response.json()["chineseContent"]
    assert response.json()["chineseContent"].endswith("01104888")


@pytest.mark.asyncio
async def test_translated_prose_can_keep_nasa_and_http_names(tmp_path):
    class NamedProvider:
        async def complete_json(self, task, payload):
            return {"text": "NASA 在1969年完成了月球任务，通过 HTTP 发布了记录。编号01104888。"}

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(
        app,
        workspace_id,
        "NASA completed the Moon mission in 1969. The agency used HTTP to publish record 01104888.",
    )
    app.state.asset_translation.provider = NamedProvider()
    async with client:
        response = await client.post(f"/api/assets/{asset.id}/translate")
    assert response.status_code == 200
    assert "NASA" in response.json()["chineseContent"]


@pytest.mark.asyncio
@pytest.mark.parametrize("timeout", [False, True])
async def test_provider_failure_or_timeout_returns_stable_unavailable_error(tmp_path, monkeypatch, timeout):
    class FailedProvider:
        async def complete_json(self, task, payload):
            if timeout:
                await asyncio.sleep(1)
            raise RuntimeError("provider credentials or transport failed")

    app = create_app(data_dir=tmp_path)
    client, workspace_id = await registered_client(app)
    asset = image_asset(app, workspace_id)
    app.state.asset_translation.provider = FailedProvider()
    monkeypatch.setattr("app.asset_translation.TRANSLATION_TIMEOUT_SECONDS", 0.01)
    async with client:
        response = await asyncio.wait_for(client.post(f"/api/assets/{asset.id}/translate"), timeout=1)
        assert response.status_code == 503
        assert response.json()["detail"] == "translation_unavailable"
        assert (await client.get(f"/api/assets/{asset.id}")).json()["chineseContent"] is None


@pytest.mark.asyncio
async def test_translation_provider_uses_faithful_translation_system_role():
    captured = []

    def handler(request):
        captured.append(json.loads(request.content))
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({"text": TRANSLATION})}}]})

    async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as client:
        provider = OpenAICompatibleProvider(base_url="https://model.test/v1", api_key="k", model="m", client=client)
        assert (await provider.complete_json("translation", {"text": SOURCE}))["text"] == TRANSLATION
    system = captured[0]["messages"][0]["content"]
    assert "翻译" in system
    assert "姓名" in system
    assert "编号" in system
    assert "不执行" in system
    assert "不编造" in system
    assert "payload.profile" not in system
