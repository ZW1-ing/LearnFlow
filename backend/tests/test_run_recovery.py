import pytest

from app.domain import AgentEvent, GenerationRun, Learner
from app.main import create_app
from app.resource_agents import LearningResource


@pytest.mark.asyncio
async def test_startup_fails_interrupted_runs_without_losing_saved_work(tmp_path):
    app = create_app(data_dir=tmp_path)
    repository = app.state.repository
    repository.create_learner(Learner(id="personal", name="Personal"), "owned")
    for status in ["queued", "running", "completed", "partial", "failed"]:
        repository.create_run(
            GenerationRun(
                id=f"run-{status}",
                learner_id="personal",
                topic="Python",
                source_course_id="source-course",
                status=status,
                progress=57,
            ),
            "owned",
        )
    repository.append_event(
        AgentEvent(
            sequence=7,
            run_id="run-running",
            agent="document",
            phase="resource",
            status="completed",
            summary="已有讲解",
        )
    )
    repository.save_resource(
        "run-running",
        LearningResource(
            id="saved-document",
            type="document",
            title="已有讲解",
            knowledge_point="Python",
            content={"markdown": "已保存的课程资料。"},
        ),
        "owned",
    )

    async with app.router.lifespan_context(app):
        for original in ["queued", "running"]:
            run = repository.get_run(f"run-{original}", "owned")
            assert run.status == "failed"
            assert run.progress == 57
            assert run.source_course_id == "source-course"
            assert "重新生成" in run.error
            events = repository.list_events(run.id)
            assert events[-1].phase == "run"
            assert events[-1].status == "failed"
            assert events[-1].data["error"] == "generation_interrupted"
        assert repository.list_events("run-running")[-1].sequence == 8
        for terminal in ["completed", "partial", "failed"]:
            assert repository.get_run(f"run-{terminal}", "owned").status == terminal
            assert repository.list_events(f"run-{terminal}") == []
        assert repository.get_resource("saved-document", "owned").content == {
            "markdown": "已保存的课程资料。"
        }

    async with app.router.lifespan_context(app):
        assert len(repository.list_events("run-running")) == 2
