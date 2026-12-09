from __future__ import annotations

import base64
import binascii
import hashlib
import html as html_module
import ipaddress
import json
import os
import re
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from html.parser import HTMLParser
from pathlib import Path
from threading import RLock
from typing import Any
from urllib.parse import quote, unquote, urljoin, urlparse
from uuid import uuid4

import httpx

from .chaoxing_materials import (
    material_extension,
    navigation_url,
    parse_materials_page,
    parse_response_html,
    size_bytes,
)
from .ingestion import SUPPORTED_EXTENSIONS
from .learning_domain import FinishLogin, PreviewCourse, PreviewFile, QrLoginTicket

DEFAULT_LOGIN_URL = (
    "https://passport2.chaoxing.com/login"
    "?fid=&refer=http%3A%2F%2Fi.mooc.chaoxing.com%2Fspace%2Findex"
)
DEFAULT_STATUS_URL = "https://passport2.chaoxing.com/getauthstatus/v2"
DEFAULT_COURSE_API_URL = (
    "https://mooc1-api.chaoxing.com/mycourse/backclazzdata?view=json&rss=1"
)
DEFAULT_FOLDER_URL = (
    "https://mooc2-ans.chaoxing.com/mooc2-ans/mycourse/studentcourse"
    "?courseid={course_id}&clazzid={class_id}&cpi={cpi}"
)
DEFAULT_MATERIALS_URL = (
    "https://mooc2-ans.chaoxing.com/mooc2-ans/coursedata/stu-datalist"
    "?courseid={course_id}&clazzid={class_id}&cpi={cpi}&ut=s&pages=1"
)
MAX_IMPORT_FILE_BYTES = 100 * 1024 * 1024
MAX_QR_BYTES = 1024 * 1024
MAX_CATALOG_RESPONSE_BYTES = 2 * 1024 * 1024
MAX_CATALOG_TOTAL_PAGES = 80
CATALOG_DEADLINE_SECONDS = 45
MAX_CATALOG_PAGES_PER_COURSE = 8
MAX_CHAPTERS_PER_COURSE = 40
LOGIN_TTL = timedelta(minutes=5)
ALLOWED_HOST_SUFFIXES = (".chaoxing.com", ".cldisk.com")
VIDEO_EXTENSIONS = {".mp4", ".m3u8", ".flv", ".avi", ".mov", ".mkv", ".webm"}
IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp"}
INLINE_NOTE_URL_PREFIX = "learnflow-note:"
MAX_CHAPTER_INLINE_NOTE_BYTES = 256 * 1024
MAX_CHAPTER_INLINE_IMAGES = 20
_RESOURCE_ID_PATTERN = re.compile(r"^[A-Za-z0-9._-]{1,256}$")


class ChaoxingAdapterError(ValueError):
    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def _host_is_allowed(host: str, allowed_hosts: set[str] | None) -> bool:
    normalized = host.casefold().rstrip(".")
    if normalized in {"localhost"}:
        return False
    try:
        ipaddress.ip_address(normalized)
    except ValueError:
        pass
    else:
        return False
    if allowed_hosts and normalized in {item.casefold() for item in allowed_hosts}:
        return True
    return any(
        normalized == suffix.lstrip(".") or normalized.endswith(suffix)
        for suffix in ALLOWED_HOST_SUFFIXES
    )


def validate_chaoxing_url(
    value: str,
    *,
    allowed_hosts: set[str] | None = None,
) -> httpx.URL:
    try:
        parsed = httpx.URL(value)
    except (httpx.InvalidURL, TypeError) as exc:
        raise ChaoxingAdapterError("invalid_upstream_url") from exc
    if parsed.scheme != "https":
        raise ChaoxingAdapterError("upstream_host_not_allowed")
    if parsed.userinfo:
        raise ChaoxingAdapterError("upstream_host_not_allowed")
    if not _host_is_allowed(parsed.host, allowed_hosts):
        raise ChaoxingAdapterError("upstream_host_not_allowed")
    return parsed


@dataclass
class _LoginState:
    id: str
    client: httpx.Client
    uuid: str
    enc: str
    qr_png: bytes
    expires_at: datetime
    revision: int = 0
    status: str = "pending"
    remote_nickname: str | None = None
    message: str | None = None
    cookies: dict[str, str] | None = None


@dataclass
class _Anchor:
    href: str
    text: str
    tag: str = "a"


@dataclass
class ChapterAttachmentBatch:
    documents: list[PreviewFile]
    video_links: list[str]
    chapters_read: int
    chapters_total: int
    next_offset: int | None


class _LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[_Anchor] = []
        self._active: tuple[str, str] | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag not in {"a", "iframe", "frame"}:
            return
        values = dict(attrs)
        href = values.get("href") or values.get("src") or ""
        if href:
            if tag == "a":
                self._active = (href, tag)
                self._text = []
            else:
                self.links.append(_Anchor(href=href, text="", tag=tag))

    def handle_data(self, data: str) -> None:
        if self._active:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag != "a" or not self._active:
            return
        href, active_tag = self._active
        self.links.append(
            _Anchor(
                href=href,
                text=" ".join("".join(self._text).split()),
                tag=active_tag,
            )
        )
        self._active = None
        self._text = []


def _attr(tag: str, name: str) -> str | None:
    match = re.search(
        rf"""\b{re.escape(name)}\s*=\s*["']([^"']*)["']""",
        tag,
        flags=re.IGNORECASE,
    )
    return match.group(1).strip() if match else None


def _hidden_value(html: str, element_id: str) -> str | None:
    for tag in re.findall(r"<input\b[^>]*>", html, flags=re.IGNORECASE):
        if _attr(tag, "id") == element_id:
            return _attr(tag, "value")
    return None


def _qr_source(html: str) -> str | None:
    for tag in re.findall(r"<img\b[^>]*>", html, flags=re.IGNORECASE):
        if _attr(tag, "id") == "quickCode":
            return _attr(tag, "src")
    return None


def _file_extension(value: str) -> str:
    name = unquote(urlparse(value).path.rsplit("/", 1)[-1])
    return Path(name).suffix.casefold()


def _display_name(anchor: _Anchor) -> str:
    if anchor.text.strip():
        return anchor.text.strip()[:180]
    name = unquote(urlparse(anchor.href).path.rsplit("/", 1)[-1])
    return name[:180] or "未命名资料"


def _walk_dicts(value: Any):
    if isinstance(value, dict):
        yield value
        for child in value.values():
            yield from _walk_dicts(child)
    elif isinstance(value, list):
        for child in value:
            yield from _walk_dicts(child)


def _first_string(mapping: dict, names: tuple[str, ...]) -> str:
    for name in names:
        value = mapping.get(name)
        if value is not None and str(value).strip():
            return str(value).strip()
    return ""


def _channel_cards(payload: dict) -> list[dict]:
    """Read the shape /mycourse/backclazzdata actually returns.

    The response nests each enrolment as
    ``channelList[i].content`` where ``content.id`` is the class id and
    ``content.course.data[0]`` is the course (its ``id`` is the course id).
    Neither ``courseid`` nor ``clazzid`` appears verbatim, so the generic
    walker below finds nothing and the catalog comes back empty.
    """
    cards: list[dict] = []
    seen: set[str] = set()
    channels = payload.get("channelList")
    if not isinstance(channels, list):
        return cards
    for channel in channels:
        if not isinstance(channel, dict):
            continue
        content = channel.get("content")
        if not isinstance(content, dict):
            continue
        course = content.get("course")
        entries = course.get("data") if isinstance(course, dict) else None
        if not isinstance(entries, list) or not entries:
            continue
        first = next((item for item in entries if isinstance(item, dict)), None)
        if first is None:
            continue
        course_id = _first_string(first, ("courseid", "courseId", "id"))
        class_id = _first_string(content, ("clazzid", "classId", "clazzId", "id"))
        title = _first_string(first, ("name", "courseName", "title")) or _first_string(
            content, ("name",)
        )
        if not course_id or not class_id or not title:
            continue
        key = f"{course_id}:{class_id}"
        if key in seen:
            continue
        seen.add(key)
        cards.append(
            {
                "courseid": course_id,
                "clazzid": class_id,
                "name": title,
                "teacherfactor": _first_string(
                    first, ("teacherfactor", "teacher", "teacherName")
                ),
                "cpi": _first_string(content, ("cpi",))
                or _first_string(channel, ("cpi", "key")),
            }
        )
    return cards


def _course_cards(payload: dict) -> list[dict]:
    cards = _channel_cards(payload)
    if cards:
        return cards
    # Fallback for flatter payloads (and for fixtures).
    cards = []
    seen: set[str] = set()
    for mapping in _walk_dicts(payload):
        title = _first_string(mapping, ("name", "courseName", "title"))
        course_id = _first_string(
            mapping,
            ("courseid", "courseId", "id"),
        )
        class_id = _first_string(mapping, ("clazzid", "classId", "clazzId"))
        if not title or not course_id or not class_id:
            continue
        key = f"{course_id}:{class_id}"
        if key in seen:
            continue
        seen.add(key)
        cards.append(mapping)
    return cards


def _chapter_items(html: str) -> list[tuple[str, str]]:
    """Read the chapter list out of a course page.

    Rows carry ``onclick="toOld(courseid, knowledgeid, clazzid, 0)"`` and the
    chapter title in a ``title`` attribute. There are no anchors to follow, so
    the link walker alone finds nothing on a course page.
    """
    items: list[tuple[str, str]] = []
    seen: set[str] = set()
    pattern = re.compile(
        r"toOld\('(?P<course>\d+)',\s*'(?P<kid>\d+)'[^>]*?title=\"(?P<title>[^\"]*)\"",
        re.S,
    )
    for match in pattern.finditer(html):
        kid = match.group("kid")
        if kid in seen:
            continue
        seen.add(kid)
        items.append((kid, match.group("title").strip()))
    return items


def _parse_chapter_response(html: str):
    page = parse_response_html(html)
    if page.loading or any(
        text.startswith(("访问受限", "请完成验证码", "读取失败，请重试"))
        for text in page.visible_text
    ):
        raise ChaoxingAdapterError("upstream_changed")
    return page


def _card_attachments(html: str, *, strict: bool = False, page=None) -> list[dict]:
    """Extract the attachment JSON embedded in a knowledge/cards response.

    Each resource is a ``data="{...}"`` attribute carrying objectid, name,
    type and size.
    """
    attachments: list[dict] = []
    if page is None and strict:
        page = _parse_chapter_response(html)
    blobs = (
        [attributes["data"] for attributes in page.elements if attributes.get("data", "").strip().startswith("{")]
        if page is not None else re.findall(r'data="(\{[^"]+\})"', html)
    )
    for blob in blobs:
        try:
            payload = json.loads(blob if strict else html_module.unescape(blob))
        except (TypeError, ValueError) as exc:
            if strict:
                raise ChaoxingAdapterError("upstream_changed") from exc
            continue
        if not isinstance(payload, dict):
            continue
        object_id = str(payload.get("objectid") or "").strip()
        name = str(payload.get("name") or "").strip()
        if not object_id or not name:
            if strict and ("objectid" in payload or "name" in payload):
                raise ChaoxingAdapterError("upstream_changed")
            continue
        try:
            size = int(payload.get("size") or 0)
        except (TypeError, ValueError):
            size = 0
        attachments.append(
            {
                "objectid": object_id,
                "name": name,
                "type": str(payload.get("type") or "").strip(),
                "size": size,
            }
        )
    if page is not None and not attachments and not any(
        "ans-cc" in attributes.get("class", "").split() for attributes in page.elements
    ) and not any(text in {"暂无附件", "本章节暂无资料"} for text in page.visible_text):
        raise ChaoxingAdapterError("upstream_changed")
    return attachments


def _safe_resource_id(value: str) -> str:
    if (
        not isinstance(value, str)
        or value in {".", ".."}
        or not _RESOURCE_ID_PATTERN.fullmatch(value)
    ):
        raise ChaoxingAdapterError("upstream_changed")
    return quote(value, safe="")


def _https_url(value: str) -> str:
    """Upgrade an http URL to https.

    chaoxing hands out http:// download links (d*.cldisk.com) and redirects
    course pages to http:// even for https requests. The hosts serve https
    fine, so upgrading keeps the https-only policy without discarding a valid
    resource.
    """
    if value.startswith("http://"):
        return "https://" + value[len("http://"):]
    return value


def _bounded_get(
    client: httpx.Client,
    url: str,
    *,
    allowed_hosts: set[str] | None,
    max_bytes: int,
    headers: dict[str, str] | None = None,
    query_scope: dict[str, str] | None = None,
) -> tuple[str, str]:
    current = url
    for _redirect in range(4):
        safe_url = validate_chaoxing_url(
            current,
            allowed_hosts=allowed_hosts,
        )
        if query_scope and any(
            key.casefold() in query_scope and value != query_scope[key.casefold()]
            for key, value in safe_url.params.multi_items()
        ):
            raise ChaoxingAdapterError("upstream_changed")
        with client.stream(
            "GET",
            safe_url,
            headers=headers,
            follow_redirects=False,
        ) as response:
            if response.status_code in {301, 302, 303, 307, 308}:
                location = response.headers.get("location")
                if not location:
                    raise ChaoxingAdapterError("invalid_upstream_redirect")
                current = urljoin(str(safe_url), location)
                # chaoxing answers course pages with an http:// redirect even
                # when the request was https. Upgrade in place instead of
                # failing: the host is unchanged and https is what we send.
                if current.startswith("http://"):
                    current = "https://" + current[len("http://"):]
                continue
            response.raise_for_status()
            content_length = int(
                response.headers.get("content-length", "0") or 0
            )
            if content_length > max_bytes:
                raise ChaoxingAdapterError("upstream_response_too_large")
            chunks: list[bytes] = []
            size = 0
            for chunk in response.iter_bytes(64 * 1024):
                size += len(chunk)
                if size > max_bytes:
                    raise ChaoxingAdapterError("upstream_response_too_large")
                chunks.append(chunk)
            payload = b"".join(chunks)
            encoding = response.charset_encoding or "utf-8"
            try:
                text = payload.decode(encoding)
            except (LookupError, UnicodeDecodeError):
                text = payload.decode("utf-8", errors="replace")
            return str(response.url), text
    raise ChaoxingAdapterError("too_many_upstream_redirects")


class ChaoxingAdapter:
    def __init__(
        self,
        *,
        enabled: bool = True,
        client: httpx.Client | None = None,
        login_url: str = DEFAULT_LOGIN_URL,
        status_url: str = DEFAULT_STATUS_URL,
        course_api_url: str = DEFAULT_COURSE_API_URL,
        folder_url_template: str = DEFAULT_FOLDER_URL,
        materials_url_template: str | None = DEFAULT_MATERIALS_URL,
        allowed_hosts: set[str] | None = None,
    ):
        self.enabled = enabled
        self.client = client
        self.login_url = login_url
        self.status_url = status_url
        self.course_api_url = course_api_url
        self.folder_url_template = folder_url_template
        self.materials_url_template = materials_url_template
        self.allowed_hosts = allowed_hosts
        self._logins: dict[str, _LoginState] = {}
        self._lock = RLock()

    def _new_client(self) -> httpx.Client:
        if self.client is not None:
            return self.client
        return httpx.Client(
            timeout=httpx.Timeout(20.0, connect=8.0),
            headers={
                "User-Agent": (
                    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
                    "AppleWebKit/537.36 (KHTML, like Gecko) "
                    "Chrome/124.0 Safari/537.36"
                ),
                "Accept-Language": "zh-CN,zh;q=0.9",
            },
        )

    def start_login(self) -> QrLoginTicket:
        if not self.enabled:
            raise ChaoxingAdapterError("connector_disabled")
        self.sweep_expired()
        login_id = uuid4().hex
        state = self._create_login_state(login_id=login_id, revision=0)
        with self._lock:
            self._logins[login_id] = state
        return QrLoginTicket(
            id=state.id,
            qr_png=state.qr_png,
            expires_at=state.expires_at.isoformat(),
            revision=state.revision,
        )

    def refresh_login(self, login_id: str) -> QrLoginTicket:
        self.sweep_expired()
        with self._lock:
            previous = self._logins.get(login_id)
        if previous is None:
            raise ChaoxingAdapterError("login_not_found")
        revision = previous.revision + 1 if previous else 0
        state = self._create_login_state(login_id=login_id, revision=revision)
        with self._lock:
            current = self._logins.get(login_id)
            if current is None:
                stale = state
                state = None
            else:
                self._logins[login_id] = state
                stale = current
        if state is None:
            if self.client is None:
                stale.client.close()
            raise ChaoxingAdapterError("login_not_found")
        if stale and stale is not state and self.client is None:
            stale.client.close()
        return QrLoginTicket(
            id=state.id,
            qr_png=state.qr_png,
            expires_at=state.expires_at.isoformat(),
            revision=state.revision,
        )

    def _create_login_state(self, *, login_id: str, revision: int) -> _LoginState:
        client = self._new_client()
        try:
            response = client.get(self.login_url)
            response.raise_for_status()
            html = response.text
            login_uuid = _hidden_value(html, "uuid")
            enc = _hidden_value(html, "enc")
            qr_source = _qr_source(html)
            if not login_uuid or not enc or not qr_source:
                raise ChaoxingAdapterError("upstream_changed")
            qr_url = urljoin(str(response.url), qr_source)
            qr_response = client.get(qr_url, headers={"Referer": str(response.url)})
            qr_response.raise_for_status()
            if not qr_response.content.startswith(b"\x89PNG"):
                raise ChaoxingAdapterError("upstream_changed")
            if len(qr_response.content) > MAX_QR_BYTES:
                raise ChaoxingAdapterError("upstream_response_too_large")
            return _LoginState(
                id=login_id,
                client=client,
                uuid=login_uuid,
                enc=enc,
                qr_png=qr_response.content,
                expires_at=datetime.now(UTC) + LOGIN_TTL,
                revision=revision,
            )
        except Exception:
            if self.client is None:
                client.close()
            raise

    def qr_image(self, login_id: str) -> bytes:
        with self._lock:
            state = self._logins.get(login_id)
            expired = bool(
                state and datetime.now(UTC) >= state.expires_at
            )
            if expired:
                state = self._logins.pop(login_id)
        if state and expired:
            if self.client is None:
                state.client.close()
            raise ChaoxingAdapterError("login_expired")
        self.sweep_expired()
        state = self._require_login(login_id)
        return state.qr_png

    def login_status(self, login_id: str) -> FinishLogin:
        self.sweep_expired()
        state = self._require_login(login_id)
        with self._lock:
            expired = (
                datetime.now(UTC) >= state.expires_at
                and state.status != "connected"
            )
            if expired:
                self._logins.pop(login_id, None)
        if expired:
            if self.client is None:
                state.client.close()
            return FinishLogin(status="expired", message="login_expired")
        if state.status in {"cancelled", "expired", "verification_required"}:
            return FinishLogin(
                status=state.status,
                remote_nickname=state.remote_nickname,
                message=state.message,
            )
        if state.status == "connected":
            return FinishLogin(
                status="connected",
                remote_nickname=state.remote_nickname,
                message=state.message,
            )
        try:
            response = state.client.post(
                self.status_url,
                data={
                    "enc": state.enc,
                    "uuid": state.uuid,
                    "doubleFactorLogin": "0",
                    "forbidotherlogin": "0",
                },
                headers={"Referer": self.login_url},
            )
            response.raise_for_status()
            payload = response.json()
        except (httpx.HTTPError, ValueError):
            state.message = "upstream_unavailable"
            return FinishLogin(status=state.status, message=state.message)
        if payload.get("containTwoFactorLogin") or payload.get("doubleFactorLogin"):
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "verification_required"
                state.message = "verification_required"
            return FinishLogin(status="verification_required", message=state.message)
        if bool(payload.get("status")):
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "connected"
                state.remote_nickname = (
                    str(payload.get("nickname") or "").strip() or None
                )
                state.cookies = {
                    cookie.name: cookie.value
                    for cookie in state.client.cookies.jar
                }
            return FinishLogin(status="connected", remote_nickname=state.remote_nickname)
        response_type = payload.get("type")
        if response_type == 4:
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "confirming"
                state.remote_nickname = (
                    str(payload.get("nickname") or "").strip() or None
                )
            return FinishLogin(status="confirming", remote_nickname=state.remote_nickname)
        if response_type == 6:
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "cancelled"
                state.message = "login_cancelled"
            return FinishLogin(status="cancelled", message=state.message)
        if response_type == 2:
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "expired"
                state.message = "login_expired"
            return FinishLogin(status="expired", message=state.message)
        if response_type == 7:
            with self._lock:
                if self._logins.get(login_id) is not state:
                    raise ChaoxingAdapterError("login_not_found")
                state.status = "verification_required"
                state.message = str(
                    payload.get("mes") or "verification_required"
                )
            return FinishLogin(status="verification_required", message=state.message)
        with self._lock:
            if self._logins.get(login_id) is not state:
                raise ChaoxingAdapterError("login_not_found")
            state.status = "pending"
        return FinishLogin(status="pending")

    def take_cookies(self, login_id: str) -> dict[str, str]:
        with self._lock:
            state = self._logins.get(login_id)
            if state is None:
                raise ChaoxingAdapterError("login_not_found")
            if state.status != "connected" or not state.cookies:
                raise ChaoxingAdapterError("login_not_connected")
            cookies = dict(state.cookies)
            self._logins.pop(login_id, None)
        if self.client is None:
            state.client.close()
        return cookies

    def cancel_login(self, login_id: str) -> None:
        self._drop_login(login_id)

    def sweep_expired(self) -> int:
        now = datetime.now(UTC)
        with self._lock:
            expired_ids = [
                login_id
                for login_id, state in self._logins.items()
                if now >= state.expires_at and state.status != "connected"
            ]
            expired_states = [
                self._logins.pop(login_id)
                for login_id in expired_ids
            ]
        if self.client is None:
            for state in expired_states:
                state.client.close()
        return len(expired_states)

    def _require_login(self, login_id: str) -> _LoginState:
        with self._lock:
            state = self._logins.get(login_id)
        if state is None:
            raise ChaoxingAdapterError("login_not_found")
        return state

    def _drop_login(self, login_id: str) -> None:
        with self._lock:
            state = self._logins.pop(login_id, None)
        if state and self.client is None:
            state.client.close()

    def _client_with_cookies(self, cookies: dict[str, str]) -> httpx.Client:
        client = self._new_client()
        client.cookies.update(cookies)
        return client

    def catalog(
        self,
        cookies: dict[str, str],
        *,
        deep_course_ids: set[str] | None = None,
    ) -> list[PreviewCourse]:
        """List the learner's courses.

        Course pages are walked only for the ids in ``deep_course_ids``. A real
        account can hold dozens of courses and every chapter costs a request,
        so listing stays fast and documents are fetched per course on demand.
        """
        deep = deep_course_ids or set()
        client = self._client_with_cookies(cookies)
        owned = self.client is None
        try:
            _, response_text = _bounded_get(
                client,
                self.course_api_url,
                allowed_hosts=self.allowed_hosts,
                max_bytes=MAX_CATALOG_RESPONSE_BYTES,
            )
            try:
                payload = json.loads(response_text)
            except (TypeError, ValueError):
                payload = {}
            if isinstance(payload, dict) and payload.get("status") is False:
                message = str(payload.get("msg") or payload.get("errorMsg") or "")
                if "登录" in message:
                    raise ChaoxingAdapterError("session_expired")
                raise ChaoxingAdapterError("upstream_changed")
            cards = _course_cards(payload if isinstance(payload, dict) else {})
            deadline = time.monotonic() + CATALOG_DEADLINE_SECONDS
            budget = {"pages": 0}
            courses: list[PreviewCourse] = []
            for card in cards:
                course_id = _first_string(card, ("courseid", "courseId", "id"))
                class_id = _first_string(card, ("clazzid", "classId", "clazzId"))
                key = f"{course_id}:{class_id}" if class_id else course_id
                if key not in deep and course_id not in deep:
                    courses.append(
                        PreviewCourse(
                            id=key,
                            title=_first_string(
                                card, ("name", "courseName", "title")
                            )
                            or "未命名课程",
                            teacher=_first_string(
                                card, ("teacherfactor", "teacher", "teacherName")
                            ),
                            cpi=_first_string(card, ("cpi", "cpiId")),
                        )
                    )
                    continue
                courses.append(
                    self._course_from_card(
                        client,
                        card,
                        cookies,
                        deadline=deadline,
                        budget=budget,
                    )
                )
            return courses
        finally:
            if owned:
                client.close()

    def course_documents(
        self,
        cookies: dict[str, str],
        *,
        course_id: str,
        class_id: str,
        cpi: str,
        title: str = "",
        teacher: str = "",
        include_chapters: bool = True,
    ) -> PreviewCourse:
        """Fetch one course's resources, optionally including chapter attachments."""
        client = self._client_with_cookies(cookies)
        owned = self.client is None
        try:
            card = {
                "courseid": course_id,
                "clazzid": class_id,
                "cpi": cpi,
                "name": title,
                "teacherfactor": teacher,
            }
            return self._course_from_card(
                client,
                card,
                cookies,
                deadline=time.monotonic() + CATALOG_DEADLINE_SECONDS * 2,
                budget={"pages": 0},
                include_chapters=include_chapters,
            )
        finally:
            if owned:
                client.close()

    def course_materials(
        self,
        cookies: dict[str, str],
        *,
        course_id: str,
        class_id: str,
        cpi: str,
        title: str = "",
        teacher: str = "",
    ) -> PreviewCourse:
        """Read Materials independently of the course's chapter count."""
        return self.course_documents(
            cookies, course_id=course_id, class_id=class_id, cpi=cpi,
            title=title, teacher=teacher,
            include_chapters=self.materials_url_template is None,
        )

    def chapter_materials(
        self, cookies: dict[str, str], *, course_id: str, class_id: str,
        cpi: str, title: str = "", teacher: str = "", offset: int = 0,
        max_chapters: int = 5,
    ) -> ChapterAttachmentBatch:
        """Read a resumable, bounded batch of authorized chapter attachments."""
        if isinstance(offset, bool) or not isinstance(offset, int) or offset < 0:
            raise ValueError("invalid_chapter_offset")
        if isinstance(max_chapters, bool) or not isinstance(max_chapters, int) or max_chapters < 1:
            raise ValueError("invalid_chapter_batch_size")
        if not course_id or not class_id:
            raise ChaoxingAdapterError("upstream_changed")
        client = self._client_with_cookies(cookies)
        owned = self.client is None
        deadline = time.monotonic() + CATALOG_DEADLINE_SECONDS * 2
        budget = {"pages": 1}
        try:
            if MAX_CATALOG_TOTAL_PAGES < 1:
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            course_url = self.folder_url_template.format(
                course_id=quote(course_id, safe=""), class_id=quote(class_id, safe=""),
                cpi=quote(cpi, safe=""),
            )
            _, body = _bounded_get(
                client, course_url, allowed_hosts=self.allowed_hosts,
                max_bytes=MAX_CATALOG_RESPONSE_BYTES,
                headers={"Referer": self.course_api_url},
                query_scope={"courseid": course_id, "clazzid": class_id, "classid": class_id},
            )
            if time.monotonic() >= deadline:
                raise ChaoxingAdapterError("upstream_timeout")
            if "登录" in body and "二维码" in body:
                raise ChaoxingAdapterError("session_expired")
            page = _parse_chapter_response(body)
            for key, expected in (("courseid", course_id), ("classid", class_id), ("clazzid", class_id)):
                if page.values.get(key) and page.values[key] != expected:
                    raise ChaoxingAdapterError("upstream_changed")
            chapters: dict[str, str] = {}
            for attributes in page.elements:
                callback = attributes.get("onclick", "")
                if "toOld" not in callback:
                    continue
                call = re.fullmatch(
                    r"\s*(?:return\s+)?toOld\s*\(\s*(?P<cq>['\"]?)(?P<course>\d+)(?P=cq)\s*,"
                    r"\s*(?P<kq>['\"]?)(?P<knowledge>\d+)(?P=kq)\s*,"
                    r"\s*(?P<lq>['\"]?)(?P<class>\d+)(?P=lq)"
                    r"(?:\s*,[^)]*)?\)\s*;?\s*",
                    callback,
                )
                if not call or call["course"] != course_id or call["class"] != class_id:
                    raise ChaoxingAdapterError("upstream_changed")
                chapters.setdefault(call["knowledge"], attributes.get("title", "").strip())
            if not chapters and not any(
                text in {
                    "暂无章节", "暂无章节内容", "暂无课程章节",
                    "课程暂无章节", "尚未发布章节",
                }
                for text in page.visible_text
            ):
                raise ChaoxingAdapterError("upstream_changed")
            total = len(chapters)
            if offset > total:
                raise ChaoxingAdapterError("upstream_changed")
            selected = list(chapters.items())[offset:offset + min(max_chapters, 5)]
            documents, videos = self._collect_chapter_attachments(
                client, chapters=selected, course_id=course_id, class_id=class_id,
                cpi=cpi, documents=[], videos=[], seen_documents=set(), seen_videos=set(),
                deadline=deadline, budget=budget, strict=True,
            )
            read = offset + len(selected)
            return ChapterAttachmentBatch(
                documents=documents, video_links=videos, chapters_read=read,
                chapters_total=total, next_offset=read if read < total else None,
            )
        except httpx.TimeoutException as exc:
            raise ChaoxingAdapterError("upstream_timeout") from exc
        except httpx.HTTPError as exc:
            raise ChaoxingAdapterError("upstream_unavailable") from exc
        except ChaoxingAdapterError:
            raise
        except ValueError as exc:
            raise ChaoxingAdapterError("upstream_changed") from exc
        finally:
            if owned:
                client.close()

    def _course_from_card(
        self,
        client: httpx.Client,
        card: dict,
        cookies: dict[str, str],
        *,
        deadline: float,
        budget: dict[str, int],
        include_chapters: bool = True,
    ) -> PreviewCourse:
        course_id = _first_string(card, ("courseid", "courseId", "id"))
        class_id = _first_string(card, ("clazzid", "classId", "clazzId"))
        cpi = _first_string(card, ("cpi", "cpiId"))
        title = _first_string(card, ("name", "courseName", "title")) or "未命名课程"
        teacher = _first_string(card, ("teacherfactor", "teacher", "teacherName"))
        candidates: list[str] = []
        card_url = _first_string(card, ("url", "courseUrl"))
        if card_url:
            candidates.append(card_url)
        if class_id:
            candidates.append(
                self.folder_url_template.format(
                    course_id=course_id,
                    class_id=class_id,
                    cpi=cpi,
                )
            )
        documents: list[PreviewFile] = []
        videos: list[str] = []
        seen_documents: set[str] = set()
        seen_videos: set[str] = set()
        queue = [(url, 0) for url in candidates if url]
        visited: set[str] = set()
        pages = 0
        chapters: dict[str, str] = {}
        material_entries: list[str] = []
        while queue:
            candidate, depth = queue.pop(0)
            try:
                safe_page = validate_chaoxing_url(
                    candidate,
                    allowed_hosts=self.allowed_hosts,
                )
            except ChaoxingAdapterError:
                continue
            normalized_page = str(safe_page)
            if normalized_page in visited:
                continue
            if time.monotonic() >= deadline:
                raise ChaoxingAdapterError("upstream_timeout")
            if (
                pages >= MAX_CATALOG_PAGES_PER_COURSE
                or budget["pages"] >= MAX_CATALOG_TOTAL_PAGES
            ):
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            visited.add(normalized_page)
            pages += 1
            budget["pages"] += 1
            try:
                response_url, response_text = _bounded_get(
                    client,
                    normalized_page,
                    allowed_hosts=self.allowed_hosts,
                    max_bytes=MAX_CATALOG_RESPONSE_BYTES,
                    headers={"Referer": self.course_api_url},
                    query_scope={
                        "courseid": course_id, "classid": class_id, "clazzid": class_id,
                    },
                )
            except ChaoxingAdapterError:
                raise
            except httpx.TimeoutException as exc:
                raise ChaoxingAdapterError("upstream_timeout") from exc
            except httpx.HTTPError as exc:
                raise ChaoxingAdapterError("upstream_unavailable") from exc
            if "登录" in response_text and "二维码" in response_text:
                raise ChaoxingAdapterError("session_expired")
            if include_chapters:
                for knowledge_id, chapter_title in _chapter_items(response_text):
                    chapters.setdefault(knowledge_id, chapter_title)
            parser = _LinkParser()
            try:
                parser.feed(response_text)
            except Exception:
                continue
            for anchor in parser.links:
                link = urljoin(response_url, anchor.href)
                if urlparse(link).path.rstrip("/").endswith(("/coursedata", "/coursedata/stu-datalist")):
                    if link not in material_entries:
                        material_entries.append(link)
                    continue
                if not include_chapters:
                    continue
                extension = _file_extension(link)
                if extension in VIDEO_EXTENSIONS:
                    try:
                        safe_video = str(
                            validate_chaoxing_url(
                                link,
                                allowed_hosts=self.allowed_hosts,
                            )
                        )
                    except ChaoxingAdapterError:
                        continue
                    if safe_video not in seen_videos:
                        seen_videos.add(safe_video)
                        videos.append(safe_video)
                    continue
                if extension and (
                    extension in SUPPORTED_EXTENSIONS
                    or extension
                    in {
                        ".zip",
                        ".rar",
                        ".7z",
                        ".xls",
                        ".xlsx",
                        ".ppt",
                        ".doc",
                        ".wps",
                    }
                ):
                    try:
                        safe_file = str(
                            validate_chaoxing_url(
                                link,
                                allowed_hosts=self.allowed_hosts,
                            )
                        )
                    except ChaoxingAdapterError:
                        continue
                    file_id = hashlib.sha256(
                        f"{course_id}:{safe_file}".encode()
                    ).hexdigest()[:24]
                    if file_id in seen_documents:
                        continue
                    seen_documents.add(file_id)
                    supported = extension in SUPPORTED_EXTENSIONS
                    documents.append(
                        PreviewFile(
                            id=file_id,
                            name=_display_name(anchor),
                            extension=extension,
                            size_bytes=0,
                            supported=supported,
                            excluded_reason=(
                                None if supported else "unsupported_file_type"
                            ),
                            remote_url=safe_file,
                        )
                    )
                    continue
                if depth >= 1 or not extension:
                    text = anchor.text.casefold()
                    if not extension and any(
                        word in text for word in ("资料", "文件", "课程", "附件")
                    ):
                        try:
                            safe_next = str(
                                validate_chaoxing_url(
                                    link,
                                    allowed_hosts=self.allowed_hosts,
                                )
                            )
                        except ChaoxingAdapterError:
                            continue
                        if safe_next not in visited:
                            queue.append((safe_next, depth + 1))

        self._collect_course_materials(
            client, course_id=course_id, class_id=class_id, cpi=cpi,
            entries=material_entries, documents=documents, seen_documents=seen_documents,
            videos=videos, seen_videos=seen_videos,
            deadline=deadline, budget=budget,
        )
        if include_chapters:
            # Chapter attachments require a separate knowledge/cards request.
            documents, videos = self._collect_chapter_attachments(
                client,
                chapters=list(chapters.items()),
                course_id=course_id,
                class_id=class_id,
                cpi=cpi,
                documents=documents,
                videos=videos,
                seen_documents=seen_documents,
                seen_videos=seen_videos,
                deadline=deadline,
                budget=budget,
            )
        return PreviewCourse(
            # A course can have several classes; the pair is the real identity.
            id=f"{course_id}:{class_id}" if class_id else course_id,
            title=title,
            teacher=teacher,
            cpi=cpi,
            contents_read_at=datetime.now(UTC).isoformat(),
            documents=documents,
            video_links=videos,
        )

    def _collect_course_materials(
        self, client: httpx.Client, *, course_id: str, class_id: str, cpi: str,
        entries: list[str], documents: list[PreviewFile], seen_documents: set[str],
        videos: list[str], seen_videos: set[str],
        deadline: float, budget: dict[str, int],
    ) -> None:
        if self.materials_url_template is None or not class_id:
            return
        scope = {"courseid": course_id, "classid": class_id, "clazzid": class_id}
        roots = []
        for entry in entries:
            safe = validate_chaoxing_url(_https_url(entry), allowed_hosts=self.allowed_hosts)
            if any(
                key.casefold() in scope and value != scope[key.casefold()]
                for key, value in safe.params.multi_items()
            ):
                raise ChaoxingAdapterError("upstream_changed")
            params = {key.casefold(): value for key, value in safe.params.multi_items()}
            if params.get("dataid", "0") in {"", "0"}:
                roots.append(navigation_url(str(safe), pages="1"))
        roots = roots or [self.materials_url_template.format(
            course_id=quote(course_id, safe=""), class_id=quote(class_id, safe=""),
            cpi=quote(cpi, safe=""),
        )]
        queue = [(url, "") for url in roots]
        visited: set[tuple[str, str, str]] = set()
        while queue:
            candidate, folder_path = queue.pop(0)
            safe = validate_chaoxing_url(_https_url(candidate), allowed_hosts=self.allowed_hosts)
            if any(
                key.casefold() in scope and value != scope[key.casefold()]
                for key, value in safe.params.multi_items()
            ):
                raise ChaoxingAdapterError("upstream_changed")
            params = {key.casefold(): value for key, value in safe.params.multi_items()}
            key = (safe.path, params.get("dataid", "0"), params.get("pages", "1"))
            if key in visited:
                continue
            if time.monotonic() >= deadline:
                raise ChaoxingAdapterError("upstream_timeout")
            if budget["pages"] >= MAX_CATALOG_TOTAL_PAGES:
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            visited.add(key)
            budget["pages"] += 1
            try:
                final_url, body = _bounded_get(
                    client, str(safe), allowed_hosts=self.allowed_hosts,
                    max_bytes=MAX_CATALOG_RESPONSE_BYTES,
                    headers={"Referer": self.folder_url_template.format(
                        course_id=course_id, class_id=class_id, cpi=cpi,
                    )},
                    query_scope={
                        **scope,
                        "dataid": params.get("dataid", "0"),
                        "pages": params.get("pages", "1"),
                    },
                )
                if time.monotonic() >= deadline:
                    raise ChaoxingAdapterError("upstream_timeout")
                if "登录" in body and "二维码" in body:
                    raise ChaoxingAdapterError("session_expired")
                page = parse_materials_page(body, final_url, course_id=course_id, class_id=class_id)
            except httpx.TimeoutException as exc:
                raise ChaoxingAdapterError("upstream_timeout") from exc
            except httpx.HTTPError as exc:
                raise ChaoxingAdapterError("upstream_unavailable") from exc
            except ChaoxingAdapterError:
                raise
            except ValueError as exc:
                raise ChaoxingAdapterError("upstream_changed") from exc
            for row in page.rows:
                attributes = row.attributes
                identity = attributes.get("objectid") or f"material:{attributes['id']}"
                file_id = hashlib.sha256(f"{course_id}:{class_id}:{identity}".encode()).hexdigest()[:24]
                if file_id in seen_documents:
                    continue
                suffix = material_extension(row)
                permitted = attributes.get("isdown", "1") != "0"
                remote_url = None
                if suffix != ".url" and (permitted or suffix in VIDEO_EXTENSIONS):
                    remote_url = next((
                        urljoin(final_url, link) for link in row.links
                        if urlparse(link).path.endswith("/coursedata/downloadData")
                    ), None) or navigation_url(
                        "https://mooc1.chaoxing.com/coursedata/downloadData",
                        courseId=course_id, classId=class_id,
                        dataId=attributes["id"], cpi=cpi, ut="s",
                    )
                    safe_download = validate_chaoxing_url(
                        _https_url(remote_url), allowed_hosts=self.allowed_hosts,
                    )
                    download_scope = {**scope, "dataid": attributes["id"]}
                    if any(
                        key.casefold() in download_scope and value != download_scope[key.casefold()]
                        for key, value in safe_download.params.multi_items()
                    ):
                        raise ChaoxingAdapterError("upstream_changed")
                    remote_url = str(safe_download)
                if suffix in VIDEO_EXTENSIONS:
                    if remote_url and remote_url not in seen_videos:
                        seen_videos.add(remote_url)
                        videos.append(remote_url)
                    continue
                supported = permitted and suffix in SUPPORTED_EXTENSIONS and remote_url is not None
                reason = (
                    "download_not_allowed" if not permitted else
                    "external_link" if suffix == ".url" else
                    None if supported else "unsupported_file_type"
                )
                name = attributes["dataname"]
                documents.append(PreviewFile(
                    id=file_id, name=f"{folder_path}/{name}" if folder_path else name,
                    extension=suffix, size_bytes=size_bytes(row.size_text),
                    supported=supported, excluded_reason=reason, remote_url=remote_url,
                ))
                seen_documents.add(file_id)
            if page.next_page:
                queue.append((page.next_page, folder_path))
            for url, label in page.folders:
                queue.append((url, f"{folder_path}/{label}" if folder_path else label))

    def _collect_chapter_attachments(
        self,
        client: httpx.Client,
        *,
        chapters: list[tuple[str, str]],
        course_id: str,
        class_id: str,
        cpi: str,
        documents: list[PreviewFile],
        videos: list[str],
        seen_documents: set[str],
        seen_videos: set[str],
        deadline: float,
        budget: dict[str, int],
        strict: bool = False,
    ) -> tuple[list[PreviewFile], list[str]]:
        """Walk the chapter list and pull each chapter's attachments.

        A course page lists chapters but no files; the files live behind
        knowledge/cards, one request per chapter. Work stops at the chapter
        cap, the global page budget, or the deadline so a large course cannot
        hold the preview open indefinitely.
        """
        if not chapters:
            return documents, videos
        if len(chapters) > MAX_CHAPTERS_PER_COURSE:
            raise ChaoxingAdapterError("catalog_budget_exceeded")

        cards_url = (
            "https://mooc1.chaoxing.com/knowledge/cards"
            f"?clazzid={class_id}&courseid={course_id}&ut=s&num=0"
        )
        for knowledge_id, title in chapters:
            if time.monotonic() >= deadline:
                raise ChaoxingAdapterError("upstream_timeout")
            if budget["pages"] >= MAX_CATALOG_TOTAL_PAGES:
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            public_chapter_url = f"{cards_url}&knowledgeid={knowledge_id}"
            chapter_url = f"{public_chapter_url}&cpi={cpi}"
            budget["pages"] += 1
            try:
                _, body = _bounded_get(
                    client,
                    chapter_url,
                    allowed_hosts=self.allowed_hosts,
                    max_bytes=MAX_CATALOG_RESPONSE_BYTES,
                    headers={"Referer": self.folder_url_template.format(
                        course_id=course_id, class_id=class_id, cpi=cpi
                    )},
                    query_scope={
                        "courseid": course_id, "clazzid": class_id, "classid": class_id,
                        "knowledgeid": knowledge_id,
                    },
                )
            except httpx.TimeoutException as exc:
                raise ChaoxingAdapterError("upstream_timeout") from exc
            except httpx.HTTPError as exc:
                raise ChaoxingAdapterError("upstream_unavailable") from exc
            if "登录" in body and "二维码" in body:
                raise ChaoxingAdapterError("session_expired")
            if time.monotonic() >= deadline:
                raise ChaoxingAdapterError("upstream_timeout")
            page = _parse_chapter_response(body) if strict else None
            attachments = _card_attachments(body, strict=strict, page=page)
            if page is not None:
                self._chapter_page_content(
                    page=page,
                    chapter_url=chapter_url,
                    course_id=course_id,
                    class_id=class_id,
                    knowledge_id=knowledge_id,
                    title=title,
                    documents=documents,
                    seen_documents=seen_documents,
                )
            for attachment in attachments:
                name = attachment["name"]
                # Prefix with the chapter so an imported file is traceable back
                # to where it came from.
                label = f"{title} · {name}" if title else name
                suffix = Path(name).suffix.casefold() or attachment["type"].casefold()
                if not suffix.startswith("."):
                    suffix = f".{suffix}" if suffix else ""
                if suffix in VIDEO_EXTENSIONS:
                    identity = attachment["objectid"]
                    if identity in seen_videos:
                        continue
                    seen_videos.add(identity)
                    videos.append(
                        self._resource_url(
                            client, attachment["objectid"], deadline,
                            budget=budget if strict else None,
                        )
                        or f"{public_chapter_url}#{attachment['objectid']}"
                    )
                    continue
                file_id = hashlib.sha256(
                    f"{course_id}:{class_id}:{attachment['objectid']}".encode()
                ).hexdigest()[:24]
                if file_id in seen_documents:
                    continue
                seen_documents.add(file_id)
                remote = self._resource_url(
                    client, attachment["objectid"], deadline, budget=budget if strict else None,
                )
                supported = suffix in SUPPORTED_EXTENSIONS and remote is not None
                documents.append(
                    PreviewFile(
                        id=file_id,
                        name=label[:120],
                        extension=suffix,
                        size_bytes=attachment["size"],
                        supported=supported,
                        excluded_reason=(
                            None if supported else
                            "source_unavailable" if remote is None else "unsupported_file_type"
                        ),
                        remote_url=remote,
                    )
                )
        return documents, videos

    def _chapter_page_content(
        self,
        *,
        page,
        chapter_url: str,
        course_id: str,
        class_id: str,
        knowledge_id: str,
        title: str,
        documents: list[PreviewFile],
        seen_documents: set[str],
    ) -> None:
        """Turn a text/image-only chapter card into importable local content."""
        text = "\n".join(part for part in page.card_text if part).strip()
        if text:
            body = f"# {title or '章节正文'}\n\n{text}\n".encode()
            if len(body) > MAX_CHAPTER_INLINE_NOTE_BYTES:
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            token = base64.urlsafe_b64encode(body).decode().rstrip("=")
            file_id = hashlib.sha256(
                f"{course_id}:{class_id}:{knowledge_id}:chapter-note".encode()
            ).hexdigest()[:24]
            if file_id not in seen_documents:
                seen_documents.add(file_id)
                documents.append(PreviewFile(
                    id=file_id,
                    name=f"{title or '章节'} · 章节正文.md"[:120],
                    extension=".md",
                    size_bytes=len(body),
                    supported=True,
                    remote_url=f"{INLINE_NOTE_URL_PREFIX}{token}",
                ))

        image_number = 0
        for source in page.card_images:
            if image_number >= MAX_CHAPTER_INLINE_IMAGES:
                break
            try:
                safe_url = str(validate_chaoxing_url(
                    _https_url(urljoin(chapter_url, source)),
                    allowed_hosts=self.allowed_hosts,
                ))
            except ChaoxingAdapterError:
                continue
            suffix = Path(urlparse(safe_url).path).suffix.casefold()
            if suffix not in IMAGE_EXTENSIONS:
                continue
            image_number += 1
            file_id = hashlib.sha256(
                f"{course_id}:{class_id}:{knowledge_id}:image:{safe_url}".encode()
            ).hexdigest()[:24]
            if file_id in seen_documents:
                continue
            seen_documents.add(file_id)
            documents.append(PreviewFile(
                id=file_id,
                name=f"{title or '章节'} · 内嵌图片{image_number}{suffix}"[:120],
                extension=suffix,
                size_bytes=0,
                supported=True,
                remote_url=safe_url,
            ))

    def _resource_url(
        self,
        client: httpx.Client,
        object_id: str,
        deadline: float,
        *, budget: dict[str, int] | None = None,
    ) -> str | None:
        """Resolve an attachment's download URL through ananas/status."""
        resource_id = _safe_resource_id(object_id)
        if time.monotonic() >= deadline:
            raise ChaoxingAdapterError("upstream_timeout")
        if budget is not None:
            if budget["pages"] >= MAX_CATALOG_TOTAL_PAGES:
                raise ChaoxingAdapterError("catalog_budget_exceeded")
            budget["pages"] += 1
        try:
            _, body = _bounded_get(
                client,
                f"https://mooc1.chaoxing.com/ananas/status/{resource_id}?flag=normal",
                allowed_hosts=self.allowed_hosts,
                max_bytes=64 * 1024,
                # Without a chaoxing referer the status endpoint answers 403.
                headers={"Referer": "https://mooc1.chaoxing.com/"},
            )
        except httpx.TimeoutException as exc:
            raise ChaoxingAdapterError("upstream_timeout") from exc
        except httpx.HTTPStatusError as exc:
            if exc.response.status_code in {404, 410}:
                if time.monotonic() >= deadline:
                    raise ChaoxingAdapterError("upstream_timeout") from exc
                return None
            raise ChaoxingAdapterError("upstream_unavailable") from exc
        except httpx.HTTPError as exc:
            raise ChaoxingAdapterError("upstream_unavailable") from exc
        if time.monotonic() >= deadline:
            raise ChaoxingAdapterError("upstream_timeout")
        if "登录" in body and "二维码" in body:
            raise ChaoxingAdapterError("session_expired")
        try:
            payload = json.loads(body)
        except (TypeError, ValueError) as exc:
            raise ChaoxingAdapterError("upstream_changed") from exc
        if not isinstance(payload, dict):
            raise ChaoxingAdapterError("upstream_changed")
        download = payload.get("download") or payload.get("downloadUrl")
        if not isinstance(download, str) or not download.strip():
            return None
        try:
            return str(
                validate_chaoxing_url(
                    _https_url(download.strip()),
                    allowed_hosts=self.allowed_hosts,
                )
            )
        except ChaoxingAdapterError:
            return None

    def download(
        self,
        cookies: dict[str, str],
        source_url: str,
        destination: Path,
        *,
        expected_size: int = 0,
    ) -> str:
        if source_url.startswith(INLINE_NOTE_URL_PREFIX):
            return self._download_inline_note(
                source_url[len(INLINE_NOTE_URL_PREFIX):],
                destination,
                expected_size=expected_size,
            )
        if expected_size > MAX_IMPORT_FILE_BYTES:
            destination.unlink(missing_ok=True)
            raise ChaoxingAdapterError("file_too_large")
        client = self._client_with_cookies(cookies)
        owned = self.client is None
        temporary = destination.with_suffix(destination.suffix + ".part")
        temporary.parent.mkdir(parents=True, exist_ok=True)
        temporary.unlink(missing_ok=True)
        digest = hashlib.sha256()
        size = 0
        current = _https_url(source_url)
        try:
            for _redirect in range(4):
                safe_url = validate_chaoxing_url(
                    current,
                    allowed_hosts=self.allowed_hosts,
                )
                with client.stream(
                    "GET",
                    safe_url,
                    headers={"Referer": self.course_api_url},
                    follow_redirects=False,
                ) as response:
                    if response.status_code in {301, 302, 303, 307, 308}:
                        location = response.headers.get("location")
                        if not location:
                            raise ChaoxingAdapterError("invalid_upstream_redirect")
                        current = _https_url(urljoin(str(safe_url), location))
                        continue
                    response.raise_for_status()
                    content_length = int(response.headers.get("content-length", "0") or 0)
                    if content_length > MAX_IMPORT_FILE_BYTES:
                        raise ChaoxingAdapterError("file_too_large")
                    with temporary.open("wb") as stream:
                        for chunk in response.iter_bytes(64 * 1024):
                            size += len(chunk)
                            if size > MAX_IMPORT_FILE_BYTES:
                                raise ChaoxingAdapterError("file_too_large")
                            digest.update(chunk)
                            stream.write(chunk)
                    if size <= 0:
                        raise ChaoxingAdapterError("empty_file")
                    os.replace(temporary, destination)
                    return digest.hexdigest()
            raise ChaoxingAdapterError("too_many_upstream_redirects")
        except Exception:
            temporary.unlink(missing_ok=True)
            destination.unlink(missing_ok=True)
            raise
        finally:
            if owned:
                client.close()

    def _download_inline_note(
        self,
        token: str,
        destination: Path,
        *,
        expected_size: int,
    ) -> str:
        """Materialize an adapter-generated chapter note without a network fetch."""
        try:
            content = base64.b64decode(
                token + "=" * (-len(token) % 4),
                altchars=b"-_",
                validate=True,
            )
        except (binascii.Error, ValueError) as exc:
            raise ChaoxingAdapterError("upstream_changed") from exc
        if (
            not content
            or len(content) > MAX_CHAPTER_INLINE_NOTE_BYTES
            or len(content) > MAX_IMPORT_FILE_BYTES
            or (expected_size and len(content) != expected_size)
        ):
            raise ChaoxingAdapterError("file_too_large" if content else "empty_file")
        temporary = destination.with_suffix(destination.suffix + ".part")
        temporary.parent.mkdir(parents=True, exist_ok=True)
        try:
            temporary.write_bytes(content)
            os.replace(temporary, destination)
            return hashlib.sha256(content).hexdigest()
        except Exception:
            temporary.unlink(missing_ok=True)
            destination.unlink(missing_ok=True)
            raise


def decode_connector_key(value: str | None) -> bytes | None:
    if not value:
        return None
    import base64

    try:
        decoded = base64.urlsafe_b64decode(value + "=" * (-len(value) % 4))
    except ValueError:
        return None
    return decoded if len(decoded) == 32 else None


def wait_for_retry(seconds: float) -> None:
    time.sleep(seconds)
