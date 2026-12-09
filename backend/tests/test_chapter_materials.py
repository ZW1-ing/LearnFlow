import html
import json
from urllib.parse import unquote

import httpx
import pytest

import app.chaoxing_adapter as adapter_module
from app.chaoxing_adapter import ChaoxingAdapter


def chapters(count):
    return "".join(
        f'<div title="章节{number}" onclick="toOld(\'100\',\'{number}\',\'200\',0)"></div>'
        for number in range(1, count + 1)
    )


def attachment(object_id, name="讲义.pdf"):
    return '<div data="' + html.escape(json.dumps({
        "objectid": object_id, "name": name, "type": name.rsplit(".", 1)[-1], "size": 8,
    }), quote=True) + '"></div>'


def subject(handler):
    return ChaoxingAdapter(client=httpx.Client(transport=httpx.MockTransport(handler)))


def read(subject, **kwargs):
    return subject.chapter_materials(
        {"auth": "synthetic-session"}, course_id="100", class_id="200", cpi="private-cpi",
        **kwargs,
    )


def test_chapter_batches_are_bounded_and_report_absolute_resume_progress():
    requested = []

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(43))
        if request.url.path == "/knowledge/cards":
            number = request.url.params["knowledgeid"]
            requested.append(number)
            return httpx.Response(200, text=attachment(f"file-{number}"))
        return httpx.Response(200, json={"download": "https://d0.cldisk.com/lecture.pdf"})

    adapter = subject(handler)
    first = read(adapter, max_chapters=100)
    final = read(adapter, offset=40)

    assert requested == ["1", "2", "3", "4", "5", "41", "42", "43"]
    assert [file.name for file in first.documents] == [f"章节{i} · 讲义.pdf" for i in range(1, 6)]
    assert (first.chapters_read, first.chapters_total, first.next_offset) == (5, 43, 5)
    assert (final.chapters_read, final.chapters_total, final.next_offset) == (43, 43, None)
    assert len(final.documents) == 3


def test_an_explicitly_empty_chapter_list_is_complete():
    adapter = subject(lambda request: httpx.Response(200, text="<div>暂无章节</div>"))

    result = read(adapter)

    assert result.documents == []
    assert result.video_links == []
    assert (result.chapters_read, result.chapters_total, result.next_offset) == (0, 0, None)


@pytest.mark.parametrize("body,code", [
    ("<html>upstream response changed</html>", "upstream_changed"),
    ("<html>登录已过期，请使用二维码登录</html>", "session_expired"),
    (chapters(1) + '<div onclick="toOld(', "upstream_changed"),
    (chapters(1).replace("'100'", "'999'"), "upstream_changed"),
])
def test_unrecognized_truncated_or_foreign_chapter_lists_are_not_empty_success(body, code):
    adapter = subject(lambda request: httpx.Response(200, text=body))

    with pytest.raises(ValueError, match=f"^{code}$"):
        read(adapter)


@pytest.mark.parametrize("body", [
    "<html>upstream response changed</html>",
    '<div data="{broken}"></div>',
    attachment("file-1") + "<div>",
])
def test_malformed_chapter_cards_do_not_advance_progress(body):
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        return httpx.Response(200, text=body)

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))


def test_chapter_documents_without_a_download_url_are_not_importable_html():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=attachment("file-1"))
        return httpx.Response(404, json={})

    result = read(subject(handler))

    assert len(result.documents) == 1
    assert result.documents[0].supported is False
    assert result.documents[0].remote_url is None
    assert result.documents[0].excluded_reason == "source_unavailable"
    assert result.next_offset is None


def test_different_videos_with_the_same_filename_are_preserved():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(2))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=attachment(
                "video-" + request.url.params["knowledgeid"], "lecture.mp4",
            ))
        return httpx.Response(200, json={
            "download": f"https://d0.cldisk.com/{request.url.path.rsplit('/', 1)[-1]}.mp4",
        })

    result = read(subject(handler))

    assert result.video_links == [
        "https://d0.cldisk.com/video-1.mp4", "https://d0.cldisk.com/video-2.mp4",
    ]


@pytest.mark.parametrize("boundary", ["deadline", "resolver_budget", "chapter_http"])
def test_chapter_batch_failures_do_not_return_partial_progress(monkeypatch, boundary):
    clock = [0]
    monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])
    if boundary == "resolver_budget":
        monkeypatch.setattr(adapter_module, "MAX_CATALOG_TOTAL_PAGES", 3)

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(2))
        if request.url.path == "/knowledge/cards":
            number = request.url.params["knowledgeid"]
            if number == "2" and boundary == "chapter_http":
                return httpx.Response(503, text="unavailable")
            return httpx.Response(200, text=attachment("file-" + number))
        if boundary == "deadline":
            clock[0] = 200
        return httpx.Response(200, json={"download": "https://d0.cldisk.com/lecture.pdf"})

    code = {
        "deadline": "upstream_timeout", "resolver_budget": "catalog_budget_exceeded",
        "chapter_http": "upstream_unavailable",
    }[boundary]
    with pytest.raises(ValueError, match=f"^{code}$"):
        read(subject(handler))


def test_chapter_attachment_json_attributes_allow_single_quotes():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=(
                "<div data='" + json.dumps({
                    "objectid": "file-1", "name": "notes.md", "type": "md", "size": 8,
                }) + "'></div>"
            ))
        return httpx.Response(200, json={"download": "https://d0.cldisk.com/notes.md"})

    result = read(subject(handler))

    assert [file.name for file in result.documents] == ["章节1 · notes.md"]
    assert result.documents[0].supported is True


def test_a_late_unavailable_resource_does_not_complete_a_chapter(monkeypatch):
    clock = [0]
    monkeypatch.setattr(adapter_module.time, "monotonic", lambda: clock[0])

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=attachment("file-1"))
        clock[0] = 200
        return httpx.Response(404, json={})

    with pytest.raises(ValueError, match="^upstream_timeout$"):
        read(subject(handler))


def test_an_incomplete_attachment_record_is_not_a_successful_empty_chapter():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        return httpx.Response(200, text=(
            '<div class="ans-cc"><div data="{&quot;name&quot;:&quot;notes.pdf&quot;,'
            '&quot;type&quot;:&quot;pdf&quot;}"></div></div>'
        ))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))


def test_hidden_or_script_empty_messages_cannot_complete_an_unknown_course():
    adapter = subject(lambda request: httpx.Response(200, text=(
        '<div hidden>暂无章节</div><script>var empty = "暂无章节"</script>'
    )))

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(adapter)


def test_a_text_only_recognized_chapter_has_no_attachments_but_advances_progress():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        return httpx.Response(200, text='<div class="ans-cc"><p>章节正文，无文件附件</p></div>')

    result = read(subject(handler))

    assert len(result.documents) == 1
    assert result.documents[0].extension == ".md"
    assert result.documents[0].supported is True
    assert result.documents[0].remote_url is not None
    assert result.documents[0].remote_url.startswith("learnflow-note:")
    assert (result.chapters_read, result.chapters_total, result.next_offset) == (1, 1, None)


def test_unmatched_form_close_outside_chapter_content_is_ignored():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1) + "</form>")
        return httpx.Response(
            200,
            text='<div class="ans-cc"><p>章节正文仍然完整</p></div></form>',
        )

    result = read(subject(handler))

    assert len(result.documents) == 1
    assert result.documents[0].extension == ".md"
    assert (result.chapters_read, result.chapters_total, result.next_offset) == (1, 1, None)


def test_explicit_empty_chapter_page_finishes_without_an_error():
    adapter = subject(lambda request: httpx.Response(
        200,
        text="<div class=\"fanyaChapter\">暂无章节内容</div>",
    ))

    result = read(adapter)

    assert result.documents == []
    assert (result.chapters_read, result.chapters_total, result.next_offset) == (0, 0, None)


def test_chapter_body_and_inline_images_are_importable_content(tmp_path):
    image_url = "https://p.ananas.chaoxing.com/star3/origin/illustration.png"

    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=(
                '<div class="ans-cc"><h2>链表导读</h2>'
                "<p>链表插入不需要搬移其余元素。</p>"
                f'<img src="{image_url}">'
                f"{attachment('file-1')}</div>"
            ))
        return httpx.Response(200, json={"download": "https://d0.cldisk.com/讲义.pdf"})

    adapter = subject(handler)
    result = read(adapter)

    names = [file.name for file in result.documents]
    assert names == ["章节1 · 章节正文.md", "章节1 · 内嵌图片1.png", "章节1 · 讲义.pdf"]
    note = result.documents[0]
    destination = tmp_path / "chapter.md"
    adapter.download({}, note.remote_url or "", destination)
    content = destination.read_text()
    assert "# 章节1" in content
    assert "链表插入不需要搬移其余元素。" in content
    assert result.documents[1].remote_url == image_url
    assert result.documents[1].supported is True


def test_attachment_object_id_cannot_escape_the_status_endpoint():
    requested = []

    def handler(request):
        requested.append(str(request.url))
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=attachment("../../logout", "讲义.pdf"))
        pytest.fail("A traversing object id must not reach the provider")

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))

    assert not any("/logout" in unquote(url) for url in requested)


def test_attachment_object_id_with_a_period_stays_on_the_status_endpoint():
    requested = []

    def handler(request):
        requested.append(request.url.path)
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=attachment("file.v2"))
        if request.url.path == "/ananas/status/file.v2":
            return httpx.Response(200, json={"download": "https://d0.cldisk.com/讲义.pdf"})
        pytest.fail(f"unexpected path: {request.url.path}")

    result = read(subject(handler))

    assert unquote(result.documents[0].remote_url or "") == "https://d0.cldisk.com/讲义.pdf"
    assert requested[-1] == "/ananas/status/file.v2"


def test_chapter_card_redirects_cannot_request_a_different_course():
    requested = []

    def handler(request):
        requested.append(str(request.url))
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        return httpx.Response(302, headers={
            "location": "https://mooc1.chaoxing.com/knowledge/cards?courseid=999&clazzid=200&knowledgeid=1",
        })

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))
    assert len(requested) == 2
    assert not any("courseid=999" in url for url in requested)


@pytest.mark.parametrize("arguments,code", [
    ({"offset": -1}, "invalid_chapter_offset"),
    ({"offset": True}, "invalid_chapter_offset"),
    ({"max_chapters": 0}, "invalid_chapter_batch_size"),
])
def test_invalid_batch_arguments_are_rejected_before_upstream_requests(arguments, code):
    def handler(request):
        pytest.fail("Invalid batch arguments must not reach the provider")

    with pytest.raises(ValueError, match=f"^{code}$"):
        read(subject(handler), **arguments)


@pytest.mark.parametrize("body", [
    '<input id="courseid" value="999">' + chapters(1),
    chapters(1).replace("'100'", "'100&quot;"),
])
def test_chapter_identity_and_callback_syntax_must_both_be_valid(body):
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=body)
        pytest.fail("Invalid course identity or callback must be rejected before chapter requests")

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))


def test_a_blocked_card_is_not_accepted_as_a_text_only_chapter():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        return httpx.Response(200, text='<div class="ans-cc">访问受限，请完成验证码</div>')

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))


@pytest.mark.parametrize("boundary", ["chapter_list", "chapter_card", "blocked_empty"])
def test_loading_or_blocked_responses_cannot_publish_complete_chapter_progress(boundary):
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            if boundary == "blocked_empty":
                return httpx.Response(200, text="<div>访问受限，请完成验证码</div><div>暂无章节</div>")
            return httpx.Response(200, text=(
                chapters(1) + ("<div>正在加载</div>" if boundary == "chapter_list" else "")
            ))
        return httpx.Response(200, text='<div class="ans-cc">正在加载</div>')

    with pytest.raises(ValueError, match="^upstream_changed$"):
        read(subject(handler))


def test_an_attachment_with_an_unknown_extension_is_reported_instead_of_dropped():
    def handler(request):
        if request.url.path.endswith("/studentcourse"):
            return httpx.Response(200, text=chapters(1))
        if request.url.path == "/knowledge/cards":
            return httpx.Response(200, text=(
                '<div data="{&quot;objectid&quot;:&quot;file-1&quot;,'
                '&quot;name&quot;:&quot;未命名附件&quot;}"></div>'
            ))
        return httpx.Response(200, json={"download": "https://d0.cldisk.com/attachment"})

    result = read(subject(handler))

    assert len(result.documents) == 1
    assert result.documents[0].name == "章节1 · 未命名附件"
    assert result.documents[0].supported is False
    assert result.documents[0].excluded_reason == "unsupported_file_type"
