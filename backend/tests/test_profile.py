from app.domain import LearnerProfile
from app.profile_agent import extract_profile, next_profile_question


def test_extracts_more_than_six_profile_dimensions():
    update = extract_profile(
        LearnerProfile(),
        "我是软件工程大一学生，Python 会一点，想完成课程项目，"
        "喜欢视频和图解，每周能学 6 小时，神经网络比较薄弱，对机器人感兴趣。",
    )

    assert len(update.profile.dimensions) >= 6
    assert update.profile.dimensions["编程基础"].value == "入门"
    assert update.profile.dimensions["学习目标"].value == "完成项目"


def test_low_information_message_keeps_existing_dimensions():
    initial = extract_profile(LearnerProfile(), "我零基础，目标是准备考试。").profile

    update = extract_profile(initial, "好的")

    assert update.profile.dimensions["编程基础"].value == "零基础"
    assert update.profile.dimensions["学习目标"].value == "准备考试"
    assert update.changed_dimensions == []


def test_question_requests_a_missing_dimension():
    profile = extract_profile(LearnerProfile(), "我零基础，刚接触 AI。").profile

    question = next_profile_question(profile)

    assert "学习目标" in question
