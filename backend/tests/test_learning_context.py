import asyncio

import httpx
import pytest

from app.domain import GenerationRun
from app.knowledge_domain import NoteCreate
from app.main import create_app
from app.resource_agents import LearningResource, ResourceBundle


@pytest.fixture
async def workspace(tmp_path, monkeypatch):
    monkeypatch.delenv("LEARNFLOW_MODEL_API_KEY", raising=False)
    app = create_app(data_dir=tmp_path)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        response = await client.post(
            "/api/auth/register",
            json={
                "name": "Personal learner",
                "email": "personal@example.com",
                "password": "LearningPass123!",
            },
        )
        assert response.status_code == 201
        yield app, client, response.json()["workspace"]["id"]


async def _personal_course(client, title="Python"):
    course = (
        await client.post("/api/courses", json={"title": title})
    ).json()
    for point, content in [
        ("列表推导式", "列表推导式用 [x * 2 for x in range(3)] 生成 [0, 2, 4]。"),
        ("字典", "字典使用键值对保存内容，可以通过键读取对应的值。"),
    ]:
        response = await client.post(
            f"/api/courses/{course['id']}/notes",
            json={"title": point, "content": f"# {point}\n\n{content}"},
        )
        assert response.status_code == 201
    return course


async def _learner(client):
    return (await client.post("/api/learners", json={"name": "我的学习空间"})).json()


async def _run_snapshot(client, run_id):
    for _ in range(80):
        snapshot = (await client.get(f"/api/runs/{run_id}")).json()
        if snapshot["status"] in {"completed", "partial", "failed"}:
            return snapshot
        await asyncio.sleep(0.025)
    raise AssertionError("run did not finish")


@pytest.mark.asyncio
async def test_current_learner_recovers_personal_state_after_login(workspace):
    _, client, _ = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    run = (
        await client.post(
            f"/api/learners/{learner['id']}/runs",
            json={"topic": "列表推导式", "courseId": course["id"]},
        )
    ).json()
    await _run_snapshot(client, run["id"])
    await client.post("/api/learners", json={"persona_id": "beginner"})
    await client.post("/api/auth/logout")
    await client.post(
        "/api/auth/login",
        json={"email": "personal@example.com", "password": "LearningPass123!"},
    )

    response = await client.get("/api/learners/current")

    assert response.status_code == 200
    assert response.json()["learner"]["id"] == learner["id"]
    assert response.json()["latestRun"]["id"] == run["id"]
    assert response.json()["latestRun"]["source_course_id"] == course["id"]


@pytest.mark.asyncio
async def test_current_learner_does_not_recover_another_accounts_state(workspace):
    app, first, _ = workspace
    await _learner(first)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as second:
        await second.post(
            "/api/auth/register",
            json={
                "name": "Another learner",
                "email": "second@example.com",
                "password": "LearningPass123!",
            },
        )
        response = await second.get("/api/learners/current")
    assert response.status_code == 200
    assert response.json() == {"learner": None, "latestRun": None}


@pytest.mark.asyncio
async def test_personal_path_uses_course_points_and_course_scoped_progress(workspace):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    first = await _personal_course(client)
    second = await _personal_course(client, "Python revision")
    url = f"/api/learners/{learner['id']}/paths"
    context = {"courseId": first["id"], "topic": "列表推导式"}

    response = await client.post(url, json=context)
    assert response.status_code == 200
    path = response.json()
    assert "Python" in path["title"]
    assert {node["topic"] for node in path["nodes"]} == {"列表推导式", "字典"}
    node = next(item for item in path["nodes"] if item["topic"] == "列表推导式")
    marked = await client.post(f"{url}/{node['id']}", json={**context, "completed": True})
    assert any(item["status"] == "completed" for item in marked.json()["nodes"])

    other = (
        await client.post(url, json={"courseId": second["id"], "topic": "列表推导式"})
    ).json()
    assert all(item["status"] != "completed" for item in other["nodes"])
    assert node["id"] not in {item["id"] for item in other["nodes"]}
    invalid = await client.post(f"{url}/invented-node", json={**context, "completed": True})
    assert invalid.status_code == 404
    assert "invented-node" not in app.state.repository.completed_path_nodes(
        learner["id"], workspace_id
    )


@pytest.mark.asyncio
async def test_personal_path_uses_mastery_and_retains_explicit_completion(workspace):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    stored = app.state.repository.get_learner(learner["id"], workspace_id)
    stored.profile.mastery = {
        f"{course['id']}:列表推导式": 0.95,
        f"{course['id']}:字典": 0.3,
    }
    app.state.repository.update_profile(learner["id"], stored.profile, workspace_id)
    url = f"/api/learners/{learner['id']}/paths"
    context = {"courseId": course["id"]}
    path = (await client.post(url, json=context)).json()
    assert path["nodes"][0]["topic"] == "字典"
    assert "30%" in path["nodes"][0]["recommendation"]
    node_id = path["nodes"][0]["id"]
    await client.post(f"{url}/{node_id}", json={**context, "completed": True})

    stored.profile.mastery[f"{course['id']}:字典"] = 0.1
    app.state.repository.update_profile(learner["id"], stored.profile, workspace_id)
    rebuilt = (await client.post(url, json=context)).json()
    by_topic = {node["topic"]: node for node in rebuilt["nodes"]}
    assert by_topic["字典"]["status"] == "completed"
    assert by_topic["列表推导式"]["status"] == "current"


@pytest.mark.asyncio
async def test_personal_tutor_answers_only_from_owned_course(workspace):
    app, client, _ = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    url = f"/api/learners/{learner['id']}/tutor"
    context = {"courseId": course["id"], "topic": "列表推导式"}
    response = await client.post(url, json={**context, "question": "什么是列表推导式？"})
    answer = response.json()
    assert response.status_code == 200
    assert answer["refused"] is False
    assert "[0, 2, 4]" in answer["text"]
    assert {source["module"] for source in answer["sources"]} == {"Python"}
    unrelated = await client.post(url, json={**context, "question": "什么是监督学习？"})
    assert unrelated.json()["refused"] is True
    assert unrelated.json()["sources"] == []

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as second:
        await second.post(
            "/api/auth/register",
            json={
                "name": "Other learner",
                "email": "other@example.com",
                "password": "LearningPass123!",
            },
        )
        other_learner = await _learner(second)
        foreign = await second.post(
            f"/api/learners/{other_learner['id']}/tutor",
            json={**context, "question": "什么是列表推导式？"},
        )
        assert foreign.status_code == 404


def _quiz_run(
    app,
    workspace_id,
    learner_id,
    course_id,
    run_id="personal-run",
    question_knowledge_point=None,
):
    app.state.repository.create_run(
        GenerationRun(
            id=run_id,
            learner_id=learner_id,
            topic="列表推导式",
            source_course_id=course_id,
            status="completed",
        ),
        workspace_id,
    )
    app.state.repository.save_resource(
        run_id,
        LearningResource(
            type="quiz",
            title="列表练习",
            knowledge_point="列表推导式",
            content={
                "questions": [
                    {
                        "id": "list-q",
                        "stem": "[x * 2 for x in range(3)] 的结果是什么？",
                        "options": ["[0, 2, 4]", "[1, 2, 3]", "[2, 4, 6]"],
                        "answer": 0,
                        "explanation": "range(3) 产生 0、1、2，分别乘以 2。",
                        **(
                            {"knowledge_point": question_knowledge_point}
                            if question_knowledge_point is not None
                            else {}
                        ),
                    }
                ]
            },
        ),
        workspace_id,
    )
    return run_id


@pytest.mark.asyncio
async def test_personal_assessment_grades_the_same_owned_run_quiz(workspace):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    run_id = _quiz_run(app, workspace_id, learner["id"], course["id"])
    response = await client.get(
        "/api/assessments/questions",
        params={"learnerId": learner["id"], "runId": run_id},
    )
    assert response.status_code == 200
    assert len(response.json()["questions"]) == 1
    question = response.json()["questions"][0]
    assert question["id"] == "list-q"
    assert "answer" not in question
    assert "explanation" not in question

    result = await client.post(
        f"/api/learners/{learner['id']}/assessments",
        json={"runId": run_id, "answers": {"list-q": 0}},
    )
    assert result.status_code == 200
    assert result.json()["score"] == 100
    assert result.json()["total"] == 1
    assert result.json()["mastery"] == {"列表推导式": 0.95}
    assert result.json()["updated_profile"]["mastery"][f"{course['id']}:列表推导式"] == 0.95
    assert result.json()["review"][0]["selected_answer"] == 0
    assert result.json()["review"][0]["correct_answer"] == 0
    assert result.json()["review"][0]["correct"] is True
    assert result.json()["review"][0]["explanation"]
    for answers in [{"q1": 0}, {"list-q": 3}, {"list-q": -1}, {"list-q": True}]:
        invalid = await client.post(
            f"/api/learners/{learner['id']}/assessments",
            json={"runId": run_id, "answers": answers},
        )
        assert invalid.status_code == 422


@pytest.mark.asyncio
async def test_personal_assessment_falls_back_to_run_topic_for_unmapped_question(
    workspace,
):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    run_id = _quiz_run(
        app,
        workspace_id,
        learner["id"],
        course["id"],
        question_knowledge_point="模型临时标签",
    )

    response = await client.post(
        f"/api/learners/{learner['id']}/assessments",
        json={"runId": run_id, "answers": {"list-q": 0}},
    )

    assert response.status_code == 200
    assert response.json()["mastery"] == {"列表推导式": 0.95}
    assert response.json()["updated_profile"]["mastery"][
        f"{course['id']}:列表推导式"
    ] == 0.95


@pytest.mark.asyncio
async def test_personal_assessment_rejects_wrong_learner_and_missing_quiz(workspace):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    other = await _learner(client)
    course = await _personal_course(client)
    run_id = _quiz_run(app, workspace_id, learner["id"], course["id"])
    wrong = await client.get(
        "/api/assessments/questions",
        params={"learnerId": other["id"], "runId": run_id},
    )
    assert wrong.status_code == 404
    app.state.repository.create_run(
        GenerationRun(id="no-quiz", learner_id=learner["id"], topic="字典"),
        workspace_id,
    )
    unavailable = await client.get(
        "/api/assessments/questions",
        params={"learnerId": learner["id"], "runId": "no-quiz"},
    )
    assert unavailable.status_code == 409
    assert unavailable.json()["detail"] == "assessment_quiz_unavailable"


@pytest.mark.asyncio
async def test_personal_path_and_tutor_keep_knowledge_beyond_search_page(workspace):
    app, client, workspace_id = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    url = f"/api/learners/{learner['id']}/paths"
    context = {"courseId": course["id"]}
    initial = (await client.post(url, json=context)).json()
    original = next(node for node in initial["nodes"] if node["topic"] == "列表推导式")
    await client.post(f"{url}/{original['id']}", json={**context, "completed": True})
    for index in range(101):
        app.state.knowledge_store.create_note(
            course["id"],
            NoteCreate(
                title=f"独立知识点{index:03d}",
                content=f"# 独立知识点{index:03d}\n\n这个知识点记录第{index}项独立事实。",
            ),
            workspace_id,
        )

    path = (await client.post(url, json=context)).json()
    assert len(path["nodes"]) == 103
    restored = next(node for node in path["nodes"] if node["id"] == original["id"])
    assert restored["status"] == "completed"
    answer = (
        await client.post(
            f"/api/learners/{learner['id']}/tutor",
            json={**context, "question": "什么是列表推导式？"},
        )
    ).json()
    assert answer["refused"] is False
    assert "[0, 2, 4]" in answer["text"]


@pytest.mark.asyncio
@pytest.mark.parametrize("topic", ["Python", "列表推导式"])
@pytest.mark.parametrize("invalid_point", ["编造的知识点", "", None])
async def test_personal_course_level_quiz_updates_only_actual_point_mastery(
    workspace, topic, invalid_point
):
    class CourseQuizProvider:
        name = "model"

        async def complete_json(self, task, payload):
            if task != "quiz":
                return {}
            return {
                "questions": [
                    {
                        "stem": "列表推导式用于什么？",
                        "options": ["逐项计算", "保存键值对"],
                        "answer": 0,
                        "knowledge_point": "列表推导式",
                        "explanation": "列表推导式对序列中的元素逐项计算。",
                    },
                    {
                        "stem": "字典用于什么？",
                        "options": ["逐项计算", "保存键值对"],
                        "answer": 1,
                        "knowledge_point": "字典",
                        "explanation": "字典保存键值对。",
                    },
                    {
                        "stem": "以下哪个值等于一加一？",
                        "options": ["2", "3"],
                        "answer": 0,
                        "knowledge_point": invalid_point,
                        "explanation": "一加一等于二。",
                    },
                ]
            }

    app, client, workspace_id = workspace
    learner = await _learner(client)
    course = await _personal_course(client)
    repository = app.state.repository
    sources = app.state.knowledge_store.search(
        "", course_id=course["id"], workspace_id=workspace_id
    ).items
    resources = await ResourceBundle().generate(
        repository.get_learner(learner["id"], workspace_id).profile,
        topic,
        CourseQuizProvider(),
        sources,
    )
    quiz = next(item for item in resources if item.type == "quiz")
    repository.create_run(
        GenerationRun(
            id="course-level-run",
            learner_id=learner["id"],
            topic=topic,
            source_course_id=course["id"],
            status="completed",
        ),
        workspace_id,
    )
    repository.save_resource("course-level-run", quiz, workspace_id)

    public = (
        await client.get(
            "/api/assessments/questions",
            params={"learnerId": learner["id"], "runId": "course-level-run"},
        )
    ).json()["questions"]
    assert public[0]["knowledge_point"] == "列表推导式"
    assert public[1]["knowledge_point"] == "字典"
    assert public[2]["knowledge_point"] == topic
    result = await client.post(
        f"/api/learners/{learner['id']}/assessments",
        json={"runId": "course-level-run", "answers": {"q1": 0, "q2": 0, "q3": 1}},
    )
    assert result.status_code == 200
    assert result.json()["score"] == 33
    expected_mastery = (
        {"列表推导式": 0.62, "字典": 0.3}
        if topic == "列表推导式"
        else {"列表推导式": 0.95, "字典": 0.3, topic: 0.3}
    )
    assert result.json()["mastery"] == expected_mastery
    assert result.json()["updated_profile"]["mastery"] == {
        f"{course['id']}:{point}": value
        for point, value in expected_mastery.items()
    }
    path = (
        await client.post(
            f"/api/learners/{learner['id']}/paths", json={"courseId": course["id"]}
        )
    ).json()
    assert path["nodes"][0]["topic"] == "字典"
    assert "30%" in path["nodes"][0]["recommendation"]
    expected_list_mastery = 62 if topic == "列表推导式" else 95
    assert f"{expected_list_mastery}%" in path["nodes"][1]["recommendation"]


@pytest.mark.asyncio
@pytest.mark.parametrize("topic", ["人工智能概述", "Empty course"])
async def test_empty_personal_course_never_generates_known_topic_sample(workspace, topic):
    _, client, _ = workspace
    learner = await _learner(client)
    course = (await client.post("/api/courses", json={"title": "Empty course"})).json()
    run = (
        await client.post(
            f"/api/learners/{learner['id']}/runs",
            json={"topic": topic, "courseId": course["id"]},
        )
    ).json()

    snapshot = await _run_snapshot(client, run["id"])

    assert snapshot["status"] == "failed"
    assert snapshot["resources"] == []


@pytest.mark.asyncio
async def test_empty_profile_can_generate_from_the_whole_owned_folder(workspace):
    _, client, _ = workspace
    learner = await _learner(client)
    assert learner["profile"]["dimensions"] == {}
    course = (await client.post("/api/courses", json={"title": "Python 课堂"})).json()
    for index in range(8):
        response = await client.post(
            f"/api/courses/{course['id']}/notes",
            json={
                "title": f"课堂记录 {index}",
                "content": f"# 知识点 {index}\n\n独立课堂内容编号 {index}，需要保留在整理结果中。",
            },
        )
        assert response.status_code == 201

    run = (
        await client.post(
            f"/api/learners/{learner['id']}/runs",
            json={"topic": "Python 课堂", "courseId": course["id"]},
        )
    ).json()
    snapshot = await _run_snapshot(client, run["id"])

    assert snapshot["status"] == "partial"
    by_type = {resource["type"]: resource for resource in snapshot["resources"]}
    assert set(by_type) == {"document", "mindmap", "slides", "animation"}
    for resource in by_type.values():
        assert resource["metadata"]["generated_by"] == "extractive"
        assert {source["courseTitle"] for source in resource["metadata"]["sources"]} == {
            "Python 课堂"
        }
        for index in range(8):
            assert f"独立课堂内容编号 {index}" in str(resource["content"])
    assert (await client.get("/api/learners/current")).json()["learner"]["profile"][
        "dimensions"
    ] == {}


@pytest.mark.asyncio
async def test_folder_generation_keeps_assets_beyond_the_search_page(workspace):
    _, client, _ = workspace
    learner = await _learner(client)
    course = (await client.post("/api/courses", json={"title": "资料合集"})).json()
    note = await client.post(
        f"/api/courses/{course['id']}/notes",
        json={"title": "独立笔记", "content": "较早添加的独立资料也需要被整理。"},
    )
    assert note.status_code == 201
    for index in range(2):
        note = await client.post(
            f"/api/courses/{course['id']}/notes",
            json={
                "title": f"长篇讲义 {index}",
                "content": "\n\n".join(f"片段 {number}：" + "知识正文" * 170 for number in range(60)),
            },
        )
        assert note.status_code == 201
    page = await client.get("/api/knowledge/search", params={"courseId": course["id"]})
    assert len(page.json()["items"]) == 100
    assert all(item["assetTitle"] != "独立笔记" for item in page.json()["items"])

    run = (
        await client.post(
            f"/api/learners/{learner['id']}/runs",
            json={"topic": "资料合集", "courseId": course["id"]},
        )
    ).json()
    snapshot = await _run_snapshot(client, run["id"])

    assert snapshot["status"] == "partial"
    for resource in snapshot["resources"]:
        assert "较早添加的独立资料也需要被整理" in str(resource["content"])
        assert {source["assetTitle"] for source in resource["metadata"]["sources"]} == {
            "独立笔记", "长篇讲义 0", "长篇讲义 1"
        }


@pytest.mark.asyncio
async def test_folder_generation_rejects_a_different_accounts_folder(workspace):
    app, first, _ = workspace
    course = await _personal_course(first)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as second:
        await second.post(
            "/api/auth/register",
            json={
                "name": "Other learner",
                "email": "folder-owner@example.com",
                "password": "LearningPass123!",
            },
        )
        learner = await _learner(second)
        response = await second.post(
            f"/api/learners/{learner['id']}/runs",
            json={"topic": "Python", "courseId": course["id"]},
        )
    assert response.status_code == 404
