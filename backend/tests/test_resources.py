import pytest

from app.domain import LearnerProfile, ProfileDimension
from app.model_gateway import MockProvider
from app.resource_agents import RESOURCE_ROLES, ResourceBundle


def _profile():
    return LearnerProfile(
        dimensions={
            "编程基础": ProfileDimension(
                value="零基础", evidence="零基础", confidence=0.9
            ),
            "学习目标": ProfileDimension(
                value="完成项目", evidence="项目", confidence=0.9
            ),
            "资源偏好": ProfileDimension(
                value="视频动画", evidence="视频", confidence=0.9
            ),
            "当前薄弱点": ProfileDimension(
                value="神经网络", evidence="神经网络", confidence=0.9
            ),
            "认知风格": ProfileDimension(
                value="视觉型", evidence="图", confidence=0.9
            ),
            "学习节奏": ProfileDimension(
                value="每周6小时", evidence="每周6小时", confidence=0.9
            ),
        }
    )


class RecordingProvider:
    """Wraps a provider and records every role the bundle asks for."""

    def __init__(self, inner=None):
        self.inner = inner or MockProvider()
        self.calls: list[tuple[str, dict]] = []

    async def complete_json(self, task: str, payload: dict) -> dict:
        self.calls.append((task, payload))
        return await self.inner.complete_json(task, payload)


class ModelProvider(RecordingProvider):
    """Answers with the full per-role shape a real model is asked for."""

    async def complete_json(self, task: str, payload: dict) -> dict:
        self.calls.append((task, payload))
        topic = payload["topic"]
        if task == "document":
            return {
                "title": f"{topic}·模型讲解",
                "sections": [
                    {"heading": "针对你的薄弱点", "body": "模型为薄弱点专门写了这一节"},
                    {"heading": "核心概念", "body": f"模型为{topic}生成的核心观点"},
                ],
                "self_check": "模型生成的自检题",
            }
        if task == "mindmap":
            return {
                "root": topic,
                "branches": [
                    {"label": "模型分支一", "children": ["子节点A", "子节点B"]},
                    {"label": "模型分支二"},
                ],
            }
        if task == "quiz":
            return {
                "questions": [
                    {
                        "stem": "模型生成的题干？",
                        "options": ["正确项", "干扰项一", "干扰项二"],
                        "answer": 1,
                        "explanation": "模型生成的解析",
                    }
                ]
            }
        if task == "codelab":
            return {
                "title": f"{topic}·模型实验",
                "task": "模型生成的任务",
                "starter": "def todo():\n    pass\n",
                "solution": "print('model')",
                "expected_output": "model",
                "explanation": "模型生成的说明",
            }
        if task == "slides":
            return {
                "title": f"{topic}·模型课件",
                "slides": [
                    {"title": "模型页一", "kicker": "PAGE", "body": "模型正文一"},
                    {"title": "模型页二", "kicker": "PAGE", "body": "模型正文二"},
                ],
            }
        if task == "animation":
            return {
                "headline": "模型生成的主旨",
                "intro": "模型生成的开场",
                "steps": [
                    {"title": "模型步骤一", "caption": "第一步说明"},
                    {"title": "模型步骤二", "caption": "第二步说明"},
                ],
            }
        return {}


class BrokenProvider(RecordingProvider):
    async def complete_json(self, task: str, payload: dict) -> dict:
        self.calls.append((task, payload))
        raise RuntimeError("upstream 500")


@pytest.mark.asyncio
async def test_generates_all_six_resource_types():
    resources = await ResourceBundle().generate(_profile(), "神经网络", MockProvider())

    assert {resource.type for resource in resources} == set(RESOURCE_ROLES)
    assert all(resource.status == "verified" for resource in resources)


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("topic", "concept", "code_fragment", "expected_output"),
    [
        ("机器学习", "泛化", "sum(samples) / len(samples)", "2.5"),
        ("搜索与问题求解", "状态空间", "queue.popleft()", "A"),
        ("人工智能伦理", "公平", "mask_email(", "s***@example.com"),
    ],
)
async def test_offline_generation_preserves_existing_topic_content(
    topic, concept, code_fragment, expected_output
):
    resources = await ResourceBundle().generate(
        LearnerProfile(), topic, MockProvider()
    )

    document = next(item for item in resources if item.type == "document")
    codelab = next(item for item in resources if item.type == "codelab")
    assert concept in document.content["markdown"]
    assert code_fragment in codelab.content["solution"]
    assert codelab.content["expected_output"] == expected_output


@pytest.mark.asyncio
async def test_each_role_is_a_separate_model_call():
    provider = RecordingProvider()

    await ResourceBundle().generate(_profile(), "神经网络", provider)

    roles = [task for task, _ in provider.calls]
    assert roles == list(RESOURCE_ROLES)
    # Every call must carry the personalization context of its own role.
    assert all(payload["topic"] == "神经网络" for _, payload in provider.calls)
    assert all(payload["profile"] for _, payload in provider.calls)


@pytest.mark.asyncio
async def test_model_output_overrides_the_fallback_template():
    resources = await ResourceBundle().generate(
        _profile(), "神经网络", ModelProvider()
    )

    document = next(item for item in resources if item.type == "document")
    assert "针对你的薄弱点" in document.content["markdown"]
    assert "模型为薄弱点专门写了这一节" in document.content["markdown"]
    assert document.metadata["generated_by"] == "model"

    mindmap = next(item for item in resources if item.type == "mindmap")
    labels = [child["label"] for child in mindmap.content["root"]["children"]]
    assert "模型分支一" in labels
    # Nested children are preserved rather than flattened away.
    first = mindmap.content["root"]["children"][0]
    assert [c["label"] for c in first["children"]] == ["子节点A", "子节点B"]

    quiz = next(item for item in resources if item.type == "quiz")
    question = quiz.content["questions"][0]
    assert question["answer"] == 1
    assert question["options"][1] == "干扰项一"


@pytest.mark.asyncio
async def test_out_of_range_answer_is_dropped():
    """A model that miscounts its own options must not produce a broken quiz."""

    class BadAnswer(ModelProvider):
        async def complete_json(self, task, payload):
            result = await super().complete_json(task, payload)
            if task == "quiz":
                result["questions"][0]["answer"] = 9
            return result

    resources = await ResourceBundle().generate(_profile(), "神经网络", BadAnswer())
    quiz = next(item for item in resources if item.type == "quiz")

    # The unusable question is rejected, so the role degrades to fallback.
    assert quiz.metadata["generated_by"] == "template"
    assert quiz.content["questions"][0]["answer"] == 0


@pytest.mark.asyncio
async def test_model_failure_degrades_to_template_without_losing_resources():
    resources = await ResourceBundle().generate(
        _profile(), "神经网络", BrokenProvider()
    )

    assert len(resources) == len(RESOURCE_ROLES)
    assert all(resource.status == "verified" for resource in resources)
    assert all(resource.metadata["generated_by"] == "template" for resource in resources)


@pytest.mark.asyncio
async def test_beginner_and_project_profiles_get_different_resources():
    beginner = _profile()
    project = beginner.model_copy(deep=True)
    project.dimensions["编程基础"].value = "熟练"

    beginner_resources = await ResourceBundle().generate(
        beginner, "神经网络", MockProvider()
    )
    project_resources = await ResourceBundle().generate(
        project, "神经网络", MockProvider()
    )
    beginner_code = next(
        item for item in beginner_resources if item.type == "codelab"
    )
    project_code = next(item for item in project_resources if item.type == "codelab")

    assert beginner_code.metadata["difficulty"] != project_code.metadata["difficulty"]


@pytest.mark.asyncio
async def test_animation_is_safe_html():
    animation = next(
        item
        for item in await ResourceBundle().generate(
            _profile(), "神经网络", MockProvider()
        )
        if item.type == "animation"
    )

    assert animation.content["html"].startswith("<!doctype html>")
    assert "<script src=" not in animation.content["html"]


@pytest.mark.asyncio
async def test_animation_duration_tracks_step_count():
    short = await ResourceBundle().generate(
        _profile(),
        "神经网络",
        ModelProvider(),
    )
    animation = next(item for item in short if item.type == "animation")

    # ModelProvider answers with two steps.
    assert animation.content["duration_seconds"] == 6 + 2 * 3
    assert "模型步骤一" in animation.content["html"]
    assert "第一步说明" in animation.content["html"]


@pytest.mark.asyncio
async def test_animation_escapes_model_supplied_html():
    class Injecting(ModelProvider):
        async def complete_json(self, task, payload):
            result = await super().complete_json(task, payload)
            if task == "animation":
                result["steps"][0]["title"] = "<script>alert(1)</script>"
                result["headline"] = "<img src=x onerror=alert(2)>"
            return result

    resources = await ResourceBundle().generate(_profile(), "神经网络", Injecting())
    html = next(item for item in resources if item.type == "animation").content["html"]

    assert "<script>alert(1)</script>" not in html
    assert "&lt;script&gt;" in html
    assert "onerror=alert(2)" not in html


@pytest.mark.asyncio
async def test_personal_sources_are_passed_to_every_role():
    class _Chunk:
        asset_id = "asset-1"
        asset_title = "课堂板书"
        course_title = "人工智能导论"
        title = "反向传播"
        excerpt = "反向传播通过链式法则计算梯度。"

    provider = RecordingProvider()
    await ResourceBundle().generate(
        _profile(), "神经网络", provider, [_Chunk()]
    )

    for _, payload in provider.calls:
        assert payload["sources"][0]["assetTitle"] == "课堂板书"


@pytest.mark.asyncio
async def test_personal_sources_never_credit_an_unrelated_known_topic():

    class OffTopicChunk:
        asset_id = "asset-2"
        asset_title = "人工智能导论"
        course_title = "人工智能导论"
        title = "人工智能的发展路线"
        excerpt = "人工智能的发展可以概括为符号主义、连接主义与行为主义等路线。"

    provider = MockProvider()
    resources = await ResourceBundle().generate(
        _profile(), "神经网络", provider, [OffTopicChunk()]
    )

    assert all(resource.status == "failed" for resource in resources)
    assert all(resource.metadata["sources"] == [] for resource in resources)
    assert "符号主义" not in str([resource.content for resource in resources])


@pytest.mark.asyncio
async def test_mock_generation_is_labelled_offline():
    resources = await ResourceBundle().generate(
        LearnerProfile(), "神经网络", MockProvider()
    )
    assert {item.metadata["generated_by"] for item in resources} == {"offline"}


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", [MockProvider(), BrokenProvider()])
async def test_unknown_topic_without_sources_never_fabricates_a_neural_network_course(provider):
    resources = await ResourceBundle().generate(
        LearnerProfile(), "Python 列表推导式", provider
    )
    assert len(resources) == 6
    assert all(item.status == "failed" for item in resources)
    assert all(item.content.get("message") for item in resources)
    assert all("神经网络" not in str(item.content) for item in resources)


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", [MockProvider(), BrokenProvider()])
async def test_unknown_topic_fallback_extracts_sources_without_inventing_code_or_answers(provider):
    from app.knowledge_domain import KnowledgeChunk

    source = KnowledgeChunk(
        id="chunk-python",
        asset_id="note-python",
        asset_title="Python 笔记",
        course_id="python-course",
        course_title="Python",
        title="列表推导式",
        excerpt="列表推导式用 [x * 2 for x in range(3)] 生成 [0, 2, 4]。",
    )
    resources = await ResourceBundle().generate(
        LearnerProfile(), "列表推导式", provider, [source]
    )
    by_type = {item.type: item for item in resources}
    document = by_type["document"]
    assert document.status == "verified"
    assert source.excerpt in document.content["markdown"]
    assert document.metadata["generated_by"] == "extractive"
    assert document.metadata["sources"][0]["assetId"] == source.asset_id
    assert "神经网络" not in str([item.content for item in resources])
    for role in ["quiz", "codelab"]:
        assert by_type[role].status == "failed"
        assert by_type[role].content["message"]


@pytest.mark.asyncio
async def test_live_provider_can_generate_an_unknown_subject_without_neural_network_baseline():
    resources = await ResourceBundle().generate(
        LearnerProfile(), "列表推导式", ModelProvider()
    )
    assert all(item.status == "verified" for item in resources)
    assert all(item.metadata["generated_by"] == "model" for item in resources)
    assert "神经网络" not in str([item.content for item in resources])


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", [MockProvider(), BrokenProvider()])
@pytest.mark.parametrize("source_case", ["empty", "unrelated", "related"])
async def test_personal_fallback_never_uses_sample_templates(provider, source_case):
    from app.knowledge_domain import KnowledgeChunk

    sources = []
    if source_case != "empty":
        sources = [
            KnowledgeChunk(
                id="personal-chunk",
                asset_id="personal-note",
                asset_title="个人课堂记录",
                course_id="personal-course",
                course_title="我的资料",
                title="人工智能概述" if source_case == "related" else "列表推导式",
                excerpt=(
                    "人工智能概述：课堂把智能任务分为感知、推理和行动三个环节。"
                    if source_case == "related"
                    else "列表推导式用 [x * 2 for x in range(3)] 生成 [0, 2, 4]。"
                ),
            )
        ]

    resources = await ResourceBundle().generate(
        LearnerProfile(),
        "人工智能概述",
        provider,
        sources,
        personal_context=True,
    )

    assert len(resources) == 6
    assert "垃圾邮件过滤器" not in str([item.content for item in resources])
    if source_case != "related":
        assert all(item.status == "failed" for item in resources)
        assert all(item.metadata["sources"] == [] for item in resources)
        return
    by_type = {item.type: item for item in resources}
    assert by_type["quiz"].status == "failed"
    assert by_type["codelab"].status == "failed"
    for role in ["document", "mindmap", "slides", "animation"]:
        assert by_type[role].status == "verified"
        assert by_type[role].metadata["generated_by"] == "extractive"
        assert sources[0].excerpt in str(by_type[role].content)


@pytest.mark.asyncio
@pytest.mark.parametrize("provider", [MockProvider(), BrokenProvider()])
async def test_folder_overview_covers_distinct_assets_without_requiring_title_in_text(provider):
    from app.knowledge_domain import KnowledgeChunk

    sources = [
        KnowledgeChunk(
            id=f"long-note-{index}",
            asset_id="long-note",
            asset_title="长篇讲义",
            course_id="owned-folder",
            course_title="Python 课堂",
            title=f"知识点 {index}",
            excerpt=f"长篇讲义的第 {index} 个片段。" + "内容" * 400,
        )
        for index in range(110)
    ]
    sources.append(
        KnowledgeChunk(
            id="different-note",
            asset_id="different-note",
            asset_title="独立课堂笔记",
            course_id="owned-folder",
            course_title="Python 课堂",
            title="独立知识点",
            excerpt="这份独立课堂笔记也必须覆盖，不能被长篇讲义挤掉。",
        )
    )
    resources = await ResourceBundle().generate(
        LearnerProfile(), "Python 课堂", provider, sources, personal_context=True
    )
    for resource in resources:
        if resource.type in {"quiz", "codelab"}:
            assert resource.status == "failed"
            continue
        assert resource.status == "verified"
        assert "这份独立课堂笔记也必须覆盖" in str(resource.content)
        selected = resource.metadata["sources"]
        assert {source["assetId"] for source in selected} == {"long-note", "different-note"}
        assert len(selected) < len(sources)
        assert sum(len(source["excerpt"]) for source in selected) <= 12_000
        assert all(source["excerpt"] in str(resource.content) for source in selected)


@pytest.mark.asyncio
async def test_live_generation_shares_the_bounded_folder_context_across_all_roles():
    from app.knowledge_domain import KnowledgeChunk

    sources = [
        KnowledgeChunk(
            id=f"long-note-{index}",
            asset_id="long-note",
            asset_title="长篇讲义",
            course_id="owned-folder",
            course_title="Python 课堂",
            title=f"知识点 {index}",
            excerpt=f"长篇讲义的第 {index} 个片段。" + "内容" * 400,
        )
        for index in range(110)
    ]
    sources.append(
        KnowledgeChunk(
            id="independent-note",
            asset_id="independent-note",
            asset_title="独立笔记",
            course_id="owned-folder",
            course_title="Python 课堂",
            title="独立知识点",
            excerpt="其他资料也必须成为模型的上下文。",
        )
    )
    provider = ModelProvider()
    resources = await ResourceBundle().generate(
        LearnerProfile(), "Python 课堂", provider, sources, personal_context=True
    )

    for resource in resources:
        assert resource.status == "verified"
        assert {source["assetId"] for source in resource.metadata["sources"]} == {
            "long-note", "independent-note"
        }
    for _, payload in provider.calls:
        assert {source["assetId"] for source in payload["sources"]} == {
            "long-note", "independent-note"
        }
        assert sum(len(source["excerpt"]) for source in payload["sources"]) <= 12_000
        assert payload["profile"] == {}
