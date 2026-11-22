import json

import httpx
import pytest

from app.config import Settings
from app.model_gateway import MockProvider, OpenAICompatibleProvider, create_provider


@pytest.mark.asyncio
async def test_openai_compatible_provider_parses_json_content():
    requests: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": "```json\n{\"summary\": \"已生成\", \"score\": 0.9}\n```"
                        }
                    }
                ]
            },
        )

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(handler), base_url="https://model.test/v1"
    ) as client:
        provider = OpenAICompatibleProvider(
            base_url="https://model.test/v1",
            api_key="secret",
            model="test-model",
            client=client,
        )
        result = await provider.complete_json(
            "profile", {"message": "我零基础"}
        )

    assert result == {"summary": "已生成", "score": 0.9}
    assert requests[0].headers["authorization"] == "Bearer secret"
    body = json.loads(requests[0].content)
    assert body["response_format"] == {"type": "json_object"}
    assert body["model"] == "test-model"


def test_create_provider_uses_mock_without_key():
    provider = create_provider(
        Settings(
            model_mode="mock",
            model_api_key=None,
            model_base_url=None,
            model_name=None,
        )
    )

    assert isinstance(provider, MockProvider)
