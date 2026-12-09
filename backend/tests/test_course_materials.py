from datetime import UTC, datetime, timedelta

import httpx
import pytest

import app.chaoxing_adapter as adapter_module
from app.chaoxing_adapter import ChaoxingAdapter
from app.knowledge_store import KnowledgeStore
from app.learning_domain import PreviewCourse
from app.learning_service import LearningService
from app.learning_store import LearningStore


def listing(rows="", *, folder="0", page=1, total=1, course="100", class_id="200", enc="page-signature"):
    if not rows:
        rows = '<div class="NoResult">暂无资料</div>'
    return (
        f'<input id="courseid" value="{course}">'
        f'<input id="classId" value="{class_id}">'
        '<input id="cpi" value="private-cpi">'
        f'<input id="dataId" value="{folder}">'
        f'<input id="enc" value="{enc}">'
        f'<input id="currentPageNo" value="{page}">'
        f'<input id="totalPages" value="{total}">{rows}'
    )


def resource(identifier, name, kind, *, down="1", extra=""):
    return (
        f'<ul class="dataBody_td" id="{identifier}" dataname="{name}"'
        f' type="{kind}" objectid="object-{identifier}" isdown="{down}">'
        f'<li class="dataBody_size_stu">2 MB</li>{extra}</ul>'
    )


def folder(identifier="10", name="教师课件", signature="folder-signature"):
    return (
        f'<ul class="dataBody_td" type="afolder" id="{identifier}" dataname="{name}">'
        f"""<li onclick="toOpen('{name}','afolder',{identifier},'','','',200,100,'2','{signature}')">"""
        "</li></ul>"
    )


def adapter(handler):
    return ChaoxingAdapter(client=httpx.Client(transport=httpx.MockTransport(handler)))


def read_course(subject):
    return subject.course_documents(
        {"auth": "sample-session"}, course_id="100", class_id="200",
        cpi="private-cpi", title="C++程序设计",
    )


def test_materials_walks_teacher_folders_and_pages_without_dropping_other_resource_types():
    seen = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html><h1>章节</h1></html>")
        assert request.url.path.endswith("/coursedata/stu-datalist")
        assert request.url.params["courseid"] == "100"
        assert request.url.params["clazzid"] == "200"
        assert request.url.params["cpi"] == "private-cpi"
        key = (request.url.params.get("dataId", "0"), request.url.params.get("pages", "1"))
        seen.append(key)
        if key == ("0", "1"):
            return httpx.Response(200, text=listing(
                folder() + resource("11", "C++在线编译器", "url")
                + resource("12", "Dev-Cpp Setup.exe", "exe"),
            ))
        if key == ("10", "1"):
            assert request.url.params["enc"] == "folder-signature"
            return httpx.Response(200, text=listing(
                resource("20", "课程说明.pdf", "pdf"), folder="10", total=2,
            ))
        assert key == ("10", "2")
        assert request.url.params["enc"] == "page-signature"
        return httpx.Response(200, text=listing(
            resource("20", "课程说明.pdf", "pdf") + resource("21", "实验要求.md", "md"),
            folder="10", page=2, total=2,
        ))

    course = read_course(adapter(handler))
    assert seen == [("0", "1"), ("10", "1"), ("10", "2")]
    assert [file.name for file in course.documents] == [
        "C++在线编译器", "Dev-Cpp Setup.exe",
        "教师课件/课程说明.pdf", "教师课件/实验要求.md",
    ]
    assert [file.supported for file in course.documents] == [False, False, True, True]
    assert course.documents[1].size_bytes == 2 * 1024 * 1024
    assert course.documents[2].remote_url.startswith(
        "https://mooc1.chaoxing.com/coursedata/downloadData?"
    )
    public = course.model_dump_json(by_alias=True)
    assert "private-cpi" not in public
    assert "signature" not in public
    assert "downloadData" not in public
    assert course.model_dump(by_alias=True)["contentsLoaded"] is True


def test_materials_uses_the_signed_course_menu_entry_when_present():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/mooc-ans/coursedata'
                '?courseId=100&amp;classId=200&amp;cpi=private-cpi&amp;enc=signed-entry">资料</a>'
            ))
        assert request.url.path == "/mooc-ans/coursedata"
        assert request.url.params["enc"] == "signed-entry"
        return httpx.Response(200, text=listing(resource("30", "教学大纲.pdf", "pdf")))

    assert [file.name for file in read_course(adapter(handler)).documents] == ["教学大纲.pdf"]


def test_materials_download_permission_is_preserved_without_attempting_a_download():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        assert request.url.path.endswith("/stu-datalist")
        return httpx.Response(200, text=listing(resource("40", "只读课件.pdf", "pdf", down="0")))

    course = read_course(adapter(handler))
    assert len(course.documents) == 1
    assert course.documents[0].supported is False
    assert course.documents[0].excluded_reason == "download_not_allowed"
    assert course.documents[0].remote_url is None


@pytest.mark.parametrize("empty", [False, True])
@pytest.mark.parametrize("unrelated_link", [False, True])
def test_course_materials_do_not_depend_on_unrelated_chapters(tmp_path, empty, unrelated_link):
    requested = []

    def handler(request):
        requested.append(request.url.path)
        if "backclazzdata" in request.url.path:
            return httpx.Response(200, json={"channelList": [{"content": {
                "id": "200", "cpi": "private-cpi",
                "course": {"data": [{"id": "100", "name": "课程资料"}]},
            }}]})
        if request.url.path.endswith("/studentcourse"):
            chapters = "".join(
                f"""<div onclick="toOld('100','{number}','200',0)" title="章节 {number}">章节 {number}</div>"""
                for number in range(80)
            )
            if unrelated_link:
                chapters += '<a href="/unrelated-course-page">课程章节</a>'
            return httpx.Response(200, text=chapters)
        if request.url.path.endswith("/coursedata/stu-datalist"):
            rows = "" if empty else resource("50", "教学大纲.pdf", "pdf")
            return httpx.Response(200, text=listing(rows))
        return httpx.Response(503, text="Unrelated chapter content is unavailable")

    knowledge = KnowledgeStore(tmp_path / "db.sqlite3", tmp_path / "uploads")
    knowledge.initialize()
    store = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
    store.initialize()
    store.save_connection(
        workspace_id="w", user_id="u", remote_nickname="Sample account",
        cookies={"auth": "sample-session"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    service = LearningService(store, adapter(handler), knowledge)
    preview = service.create_preview("w", "u")

    result = service.load_course_documents("w", "u", preview.id, "100:200")

    assert [file.name for file in result.courses[0].documents] == (
        [] if empty else ["教学大纲.pdf"]
    )
    assert result.courses[0].contents_loaded is True
    assert len(requested) == 3
    assert not any("knowledge" in path or "unrelated" in path for path in requested)


@pytest.mark.parametrize("failure", [
    "unrecognized", "loading", "foreign_course", "repeated_page",
    "nested_http_error", "budget", "foreign_download",
    "changed_rows", "http_200_error", "truncated_second_row", "truncated_container",
    "hidden_empty_attribute", "hidden_empty_style", "hidden_empty_aria", "mismatched_container",
])
def test_incomplete_material_reads_preserve_the_previously_read_course(tmp_path, monkeypatch, failure):
    failing = False

    def handler(request):
        if "backclazzdata" in request.url.path:
            return httpx.Response(200, json={"channelList": [{"content": {
                "id": "200", "cpi": "private-cpi",
                "course": {"data": [{"id": "100", "name": "C++程序设计"}]},
            }}]})
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        if not failing:
            return httpx.Response(200, text=listing(resource("50", "之前成功读取.pdf", "pdf")))
        if failure == "unrecognized":
            return httpx.Response(200, text="<html>unrecognized upstream page</html>")
        if failure == "loading":
            return httpx.Response(200, text=listing('<div>正在加载，请稍后</div>'))
        if failure == "changed_rows":
            return httpx.Response(200, text=listing(
                resource("60", "新资料.pdf", "pdf").replace("dataBody_td", "changedRowClass")
            ))
        if failure == "http_200_error":
            return httpx.Response(200, text=listing('<div class="error">读取失败，请重试</div>'))
        if failure == "truncated_second_row":
            return httpx.Response(200, text=listing(
                resource("60", "新资料.pdf", "pdf") + '<ul class="dataBody_td" id="unfinished"'
            ))
        if failure == "truncated_container":
            return httpx.Response(200, text=listing(resource("60", "新资料.pdf", "pdf")) + "<div>")
        if failure.startswith("hidden_empty_"):
            hidden = {
                "hidden_empty_attribute": "hidden",
                "hidden_empty_style": 'style="DISPLAY: none !important"',
                "hidden_empty_aria": 'aria-hidden="true"',
            }[failure]
            return httpx.Response(200, text=listing(
                resource("60", "新资料.pdf", "pdf").replace("dataBody_td", "changedRowClass")
                + f'<div {hidden}>暂无资料</div>',
            ))
        if failure == "mismatched_container":
            return httpx.Response(200, text=listing(
                "<div>" + resource("60", "新资料.pdf", "pdf") + "</span>"
            ))
        if failure == "foreign_course":
            return httpx.Response(200, text=listing(course="999"))
        if failure == "foreign_download":
            return httpx.Response(200, text=listing(resource(
                "60", "其他课程.pdf", "pdf",
                extra='<li><a href="https://mooc1.chaoxing.com/coursedata/downloadData?courseId=999&amp;classId=200&amp;dataId=60">下载</a></li>',
            )))
        if failure == "repeated_page":
            return httpx.Response(200, text=listing(resource("60", "新资料.pdf", "pdf"), total=2))
        if request.url.params.get("dataId", "0") == "0":
            return httpx.Response(200, text=listing(folder()))
        return httpx.Response(503, text="sample folder failure")

    knowledge = KnowledgeStore(tmp_path / "db.sqlite3", tmp_path / "uploads")
    knowledge.initialize()
    store = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
    store.initialize()
    store.save_connection(
        workspace_id="w", user_id="u", remote_nickname="Sample account",
        cookies={"auth": "sample-session"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    service = LearningService(store, adapter(handler), knowledge)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")
    failing = True
    if failure == "budget":
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_TOTAL_PAGES", 2)
    expected = (
        "catalog_budget_exceeded" if failure == "budget"
        else "upstream_unavailable" if failure == "nested_http_error"
        else "upstream_changed"
    )
    with pytest.raises(ValueError, match=f"^{expected}$"):
        service.load_course_documents("w", "u", preview.id, "100:200")
    retained = store.get_preview("w", "u", preview.id)
    assert [file.name for file in retained.courses[0].documents] == ["之前成功读取.pdf"]


def test_course_read_state_distinguishes_an_unread_course_from_a_successfully_empty_listing():
    unread = PreviewCourse(id="100:200", title="C++程序设计")
    assert unread.model_dump(by_alias=True)["contentsLoaded"] is False

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(200, text=listing())

    empty = read_course(adapter(handler))
    assert empty.documents == []
    assert empty.model_dump(by_alias=True)["contentsLoaded"] is True


@pytest.mark.parametrize("empty_state", [
    '<div class="NoResult">暂无资料</div><script>const loading = "正在加载";</script>',
    '<div class="NoResult">暂无文件。</div>',
])
def test_explicit_empty_states_are_accepted_without_interpreting_scripts(empty_state):
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(200, text=listing(empty_state))

    assert read_course(adapter(handler)).contents_loaded is True


def test_a_script_string_is_not_evidence_of_an_empty_directory():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(200, text=listing(
            '<script>const emptyMessage = "暂无资料";</script>'
        ))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))


def test_material_reads_never_execute_folder_callbacks(tmp_path):
    marker = tmp_path / "must-not-exist"
    seen = []

    def handler(request):
        seen.append(request.url.path)
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(200, text=listing(
            '<ul class="dataBody_td" type="afolder" id="10" dataname="课件">'
            f"""<li onclick="toOpen(__import__('pathlib').Path('{marker}').touch(),'afolder',10,'','','',200,100,'2','signature')"></li></ul>"""
        ))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))
    assert len(seen) == 2
    assert not marker.exists()


def test_material_deadline_does_not_return_a_partial_success(monkeypatch):
    clock = [0]
    monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        clock[0] = 200
        return httpx.Response(200, text=listing(folder()))

    with pytest.raises(ValueError, match="^upstream_timeout$"):
        read_course(adapter(handler))


def test_repeated_folder_references_do_not_loop_or_duplicate_files():
    calls = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        current = request.url.params.get("dataId", "0")
        calls.append(current)
        if current == "0":
            return httpx.Response(200, text=listing(folder()))
        return httpx.Response(200, text=listing(
            resource("80", "实验.pdf", "pdf") + folder("0", "返回根目录"),
            folder="10",
        ))

    result = read_course(adapter(handler))
    assert calls == ["0", "10"]
    assert [file.name for file in result.documents] == ["教师课件/实验.pdf"]


def test_separate_courses_do_not_reuse_a_previously_read_material_listing():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        course_id = request.url.params["courseid"]
        return httpx.Response(200, text=listing(
            resource("90", f"课程{course_id}.pdf", "pdf"), course=course_id,
        ))

    subject = adapter(handler)
    first = read_course(subject)
    second = subject.course_documents(
        {"auth": "sample-session"}, course_id="101", class_id="200",
        cpi="private-cpi", title="另一门课程",
    )
    assert [file.name for file in first.documents] == ["课程100.pdf"]
    assert [file.name for file in second.documents] == ["课程101.pdf"]


def test_a_foreign_materials_menu_is_rejected_before_requesting_that_course():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/mooc-ans/coursedata'
                '?courseId=999&amp;classId=200&amp;enc=foreign-signature">资料</a>'
            ))
        pytest.fail("A different course must not be requested")

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))


def test_legacy_material_rows_keep_the_original_signature_while_paginating():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/mooc-ans/coursedata'
                '?courseId=100&amp;classId=200&amp;cpi=private-cpi&amp;enc=legacy-entry">资料</a>'
            ))
        page = request.url.params.get("pages", "1")
        assert request.url.params["enc"] == ("legacy-entry" if page == "1" else "next-signature")
        fields = (
            '<input id="courseid" value="100"><input id="classId" value="200">'
            '<input id="dataId" value="0"><input id="enc" value="next-signature">'
        )
        return httpx.Response(200, text=(
            fields + f'<table><tr type="pdf" id="legacy-{page}" isdown="1">'
            f'<td><a title="讲义{page}.pdf" name="讲义{page}.pdf"></a></td>'
            '<td class="dataBody_size_stu">512 KB</td></tr></table>'
            f'<script>page.showPage({page},2,"course_change")</script>'
        ))

    course = read_course(adapter(handler))
    assert [file.name for file in course.documents] == ["讲义1.pdf", "讲义2.pdf"]
    assert [file.size_bytes for file in course.documents] == [512 * 1024, 512 * 1024]


def test_shared_material_objects_are_isolated_between_classes(tmp_path):
    def handler(request):
        if "backclazzdata" in request.url.path:
            return httpx.Response(200, json={"channelList": [
                {"content": {
                    "id": class_id, "cpi": "private-cpi",
                    "course": {"data": [{"id": "100", "name": f"课程班级{class_id}"}]},
                }}
                for class_id in ("200", "201")
            ]})
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(200, text=listing(
            resource("90", "共同课件.pdf", "pdf"), class_id=request.url.params["clazzid"],
        ))

    knowledge = KnowledgeStore(tmp_path / "db.sqlite3", tmp_path / "uploads")
    knowledge.initialize()
    store = LearningStore(tmp_path / "db.sqlite3", b"k" * 32)
    store.initialize()
    store.save_connection(
        workspace_id="w", user_id="u", remote_nickname="Sample account",
        cookies={"auth": "sample-session"},
        expires_at=(datetime.now(UTC) + timedelta(hours=1)).isoformat(),
    )
    service = LearningService(store, adapter(handler), knowledge)
    preview = service.create_preview("w", "u")
    service.load_course_documents("w", "u", preview.id, "100:200")

    result = service.load_course_documents("w", "u", preview.id, "100:201")

    files = [course.documents[0] for course in result.courses]
    assert [file.name for file in files] == ["共同课件.pdf", "共同课件.pdf"]
    assert len({file.id for file in files}) == 2
    assert result.total_documents == 2


def test_a_signed_entry_on_page_two_still_reads_the_first_page():
    pages = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/mooc-ans/coursedata'
                '?courseId=100&amp;classId=200&amp;pages=2&amp;enc=signed-entry">资料</a>'
            ))
        current = int(request.url.params.get("pages", "1"))
        pages.append(current)
        return httpx.Response(200, text=listing(
            resource(str(100 + current), f"讲义{current}.pdf", "pdf"), page=current, total=2,
        ))

    result = read_course(adapter(handler))

    assert pages == [1, 2]
    assert [file.name for file in result.documents] == ["讲义1.pdf", "讲义2.pdf"]


def test_a_folder_entry_does_not_replace_the_course_materials_root():
    folders = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/mooc-ans/coursedata'
                '?courseId=100&amp;classId=200&amp;dataId=10&amp;enc=folder-entry">资料</a>'
            ))
        current = request.url.params.get("dataId", "0")
        folders.append(current)
        return httpx.Response(200, text=listing(
            resource("110", "根目录讲义.pdf", "pdf") + folder() if current == "0"
            else resource("111", "教师课件.pdf", "pdf"),
            folder=current,
        ))

    result = read_course(adapter(handler))

    assert folders == ["0", "10"]
    assert [file.name for file in result.documents] == [
        "根目录讲义.pdf", "教师课件/教师课件.pdf",
    ]


def test_materials_redirects_cannot_request_a_foreign_course():
    requested = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        current = request.url.params["courseid"]
        requested.append(current)
        if current == "100":
            return httpx.Response(302, headers={
                "Location": "https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/stu-datalist"
                "?courseid=999&clazzid=200&pages=1",
            })
        return httpx.Response(200, text=listing(course="999"))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))
    assert requested == ["100"]


def test_course_menu_redirects_cannot_request_a_foreign_course():
    requested = []

    def handler(request):
        current = request.url.params["courseid"]
        requested.append(current)
        if current == "100":
            return httpx.Response(302, headers={
                "Location": "https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/studentcourse"
                "?courseid=999&clazzid=200",
            })
        return httpx.Response(200, text="<html></html>")

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))
    assert requested == ["100"]


def test_a_materials_response_after_the_deadline_is_not_accepted(monkeypatch):
    clock = [0]
    monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        clock[0] = 200
        return httpx.Response(200, text=listing(resource("120", "延迟的资料.pdf", "pdf")))

    with pytest.raises(ValueError, match="^upstream_timeout$"):
        read_course(adapter(handler))


def test_legacy_pagination_allows_whitespace_around_the_javascript_call():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        current = int(request.url.params.get("pages", "1"))
        body = listing(resource(str(200 + current), f"第{current}页.pdf", "pdf"))
        body = body.replace('<input id="currentPageNo" value="1">', "")
        body = body.replace('<input id="totalPages" value="1">', "")
        return httpx.Response(200, text=body + f'<script>page . showPage ({current}, 2, "change")</script>')

    result = read_course(adapter(handler))

    assert [file.name for file in result.documents] == ["第1页.pdf", "第2页.pdf"]


def test_unrecognized_pagination_controls_fail_instead_of_silently_reading_only_one_page():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        body = listing(resource("201", "第一页.pdf", "pdf"))
        body = body.replace('<input id="currentPageNo" value="1">', "")
        body = body.replace('<input id="totalPages" value="1">', "")
        return httpx.Response(200, text=body + (
            '<nav class="course-pagination"><button>上一页</button>'
            "<button>下一页</button></nav>"
        ))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read_course(adapter(handler))


def test_lowercase_folder_and_mixed_case_pagination_parameters_are_replaced():
    folders = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=(
                '<a href="https://mooc1.chaoxing.com/coursedata?courseId=100'
                '&amp;classId=200&amp;dataid=0&amp;Pages=2&amp;enc=sample">资料</a>'
            ))
        keys = [key.casefold() for key, _ in request.url.params.multi_items()]
        assert keys.count("dataid") == 1
        assert keys.count("pages") == 1
        current = request.url.params.get("dataId", request.url.params.get("dataid", "0"))
        folders.append(current)
        return httpx.Response(200, text=listing(
            folder() if current == "0" else resource("210", "实验.pdf", "pdf"),
            folder=current,
        ))

    result = read_course(adapter(handler))

    assert folders == ["0", "10"]
    assert [file.name for file in result.documents] == ["教师课件/实验.pdf"]


@pytest.mark.parametrize("shape", ["li", "document", "paragraph", "table"])
def test_optional_html_end_tags_do_not_hide_complete_material_rows(shape):
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        body = listing(resource("220", "完整讲义.pdf", "pdf"))
        if shape == "li":
            body = body.replace("</li>", "")
        elif shape == "document":
            body = "<!doctype html><html><head><title>资料</title></head><body>" + body
        elif shape == "paragraph":
            body = "<div><p>资料说明</div>" + body
        else:
            body = listing(
                '<table><tbody><tr type="pdf" id="220"><td><a title="完整讲义.pdf">文件</a>'
                '<td class="dataBody_size_stu">2 MB</table>'
            )
        return httpx.Response(200, text=body)

    result = read_course(adapter(handler))

    assert [file.name for file in result.documents] == ["完整讲义.pdf"]
    assert result.contents_loaded is True


def test_unmatched_form_close_outside_material_rows_does_not_reject_a_complete_page():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(
            200,
            text=listing(resource("221", "当前页面完整讲义.pdf", "pdf")) + "</form>",
        )

    result = read_course(adapter(handler))

    assert [file.name for file in result.documents] == ["当前页面完整讲义.pdf"]


def test_extra_list_item_close_inside_a_complete_row_is_ignored():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        row = resource("222", "列表结构兼容讲义.pdf", "pdf").replace(
            "</ul>", "</li></ul>"
        )
        return httpx.Response(200, text=listing(row))

    result = read_course(adapter(handler))

    assert [file.name for file in result.documents] == ["列表结构兼容讲义.pdf"]


def test_default_catalog_budget_reads_more_than_forty_pages():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        page = int(request.url.params.get("pages", "1"))
        return httpx.Response(
            200,
            text=listing(
                resource(str(300 + page), f"第{page}页.pdf", "pdf"),
                page=page,
                total=41,
            ),
        )

    result = read_course(adapter(handler))

    assert len(result.documents) == 41


def test_materials_video_rows_are_returned_as_source_links():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text="<html></html>")
        return httpx.Response(
            200,
            text=listing(resource("330", "课程录像.mp4", "mp4")),
        )

    result = read_course(adapter(handler))

    assert result.documents == []
    assert len(result.video_links) == 1
    assert result.video_links[0].startswith(
        "https://mooc1.chaoxing.com/coursedata/downloadData?"
    )
