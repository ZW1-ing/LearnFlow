from app.domain import LearnerProfile, ProfileDimension
from app.model_gateway import MockProvider
from app.resource_agents import ResourceBundle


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


def test_generates_all_six_resource_types():
    resources = ResourceBundle().generate(_profile(), "神经网络", MockProvider())

    assert {resource.type for resource in resources} == {
        "document",
        "mindmap",
        "quiz",
        "codelab",
        "slides",
        "animation",
    }
    assert all(resource.status == "verified" for resource in resources)


def test_beginner_and_project_profiles_get_different_resources():
    beginner = _profile()
    project = beginner.model_copy(deep=True)
    project.dimensions["编程基础"].value = "熟练"

    beginner_resources = ResourceBundle().generate(
        beginner, "神经网络", MockProvider()
    )
    project_resources = ResourceBundle().generate(
        project, "神经网络", MockProvider()
    )
    beginner_code = next(
        item for item in beginner_resources if item.type == "codelab"
    )
    project_code = next(item for item in project_resources if item.type == "codelab")

    assert beginner_code.metadata["difficulty"] != project_code.metadata["difficulty"]


def test_animation_is_safe_html():
    animation = next(
        item
        for item in ResourceBundle().generate(
            _profile(), "神经网络", MockProvider()
        )
        if item.type == "animation"
    )

    assert animation.content["html"].startswith("<!doctype html>")
    assert "<script src=" not in animation.content["html"]
