import sqlite3
from datetime import UTC, datetime, timedelta

import pytest
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.learning_domain import ImportJobItem, PreviewCourse, PreviewFile
from app.learning_store import LearningStore


def _store(tmp_path, key: bytes | None = b"k" * 32) -> LearningStore:
    store = LearningStore(tmp_path / "learnflow.sqlite3", connector_key=key)
    store.initialize()
    return store


def _future(hours: int = 1) -> str:
    return (datetime.now(UTC) + timedelta(hours=hours)).isoformat()


def _connect(store: LearningStore) -> None:
    store.save_connection(
        workspace_id="w1",
        user_id="u1",
        remote_nickname="Fake account",
        cookies={"auth": "session-token"},
        expires_at=_future(),
    )


def test_connection_session_is_encrypted_and_scoped(tmp_path):
    store = _store(tmp_path)
    store.save_connection(
        workspace_id="w1",
        user_id="u1",
        remote_nickname="同学",
        cookies={"auth": "secret-cookie"},
        expires_at=_future(),
        account_fingerprint="fingerprint",
    )

    loaded = store.load_connection("w1", "u1")

    assert loaded is not None
    assert loaded.cookies == {"auth": "secret-cookie"}
    assert loaded.remote_nickname == "同学"
    assert store.load_connection("w2", "u1") is None
    assert (
        "secret-cookie"
        not in (tmp_path / "learnflow.sqlite3")
        .read_bytes()
        .decode("utf-8", errors="ignore")
    )

    store.revoke_connection("w1", "u1")
    assert store.load_connection("w1", "u1") is None


def test_connection_requires_key_and_fails_closed_without_it(tmp_path):
    store = _store(tmp_path, key=None)
    store.save_connection(
        workspace_id="w1",
        user_id="u1",
        remote_nickname=None,
        cookies={"auth": "secret"},
        expires_at=_future(),
    )

    loaded = store.load_connection("w1", "u1")

    assert loaded is not None
    assert loaded.status == "error"
    assert loaded.cookies is None


def test_tampered_ciphertext_fails_closed(tmp_path):
    store = _store(tmp_path)
    store.save_connection(
        workspace_id="w1",
        user_id="u1",
        remote_nickname=None,
        cookies={"auth": "secret"},
        expires_at=_future(),
    )
    with store.connection:
        store.connection.execute(
            "UPDATE learning_connections SET session_ciphertext = x'00'"
        )

    loaded = store.load_connection("w1", "u1")

    assert loaded is not None
    assert loaded.status == "error"
    assert loaded.cookies is None


def test_expired_connection_is_marked_and_never_returns_cookies(tmp_path):
    store = _store(tmp_path)
    store.save_connection(
        workspace_id="w1",
        user_id="u1",
        remote_nickname=None,
        cookies={"auth": "secret"},
        expires_at=_future(),
    )
    with store.connection:
        store.connection.execute(
            "UPDATE learning_connections SET expires_at = ?",
            ((datetime.now(UTC) - timedelta(seconds=1)).isoformat(),),
        )

    loaded = store.load_connection("w1", "u1")

    assert loaded is not None
    assert loaded.status == "expired"
    assert loaded.cookies is None


def test_preview_round_trip_is_scoped_to_workspace_and_user(tmp_path):
    store = _store(tmp_path)
    course = PreviewCourse(
        id="course-1",
        title="高等数学",
        teacher="张老师",
        documents=[
            PreviewFile(
                id="file-1",
                name="第一章.pdf",
                extension=".pdf",
                size_bytes=120,
                supported=True,
            )
        ],
        video_links=["https://example.chaoxing.com/video/1"],
    )
    preview = store.create_preview(
        workspace_id="w1",
        user_id="u1",
        courses=[course],
        expires_at=_future(),
    )

    loaded = store.get_preview("w1", "u1", preview.id)

    assert loaded is not None
    assert loaded.total_documents == 1
    assert loaded.total_video_links == 1
    assert loaded.courses[0].documents[0].name == "第一章.pdf"
    assert store.get_preview("w2", "u1", preview.id) is None
    assert store.get_preview("w1", "u2", preview.id) is None


def test_import_job_and_items_are_scoped_and_updatable(tmp_path):
    store = _store(tmp_path)
    job = store.create_job(
        workspace_id="w1",
        user_id="u1",
        preview_id="preview-1",
        total_items=2,
        items=[
            ImportJobItem(
                id="item-1",
                job_id="ignored",
                kind="file",
                title="讲义.pdf",
                external_course_id="c1",
                external_file_id="f1",
                target_course_id="course-1",
            ),
            ImportJobItem(
                id="item-2",
                job_id="ignored",
                kind="video_links",
                title="视频资料链接",
                external_course_id="c1",
                external_file_id=None,
                target_course_id="course-1",
            ),
        ],
    )

    assert store.get_job("w2", "u1", job.id) is None
    assert store.get_job("w1", "u2", job.id) is None
    assert [item.id for item in store.list_job_items("w1", "u1", job.id)] == [
        "item-1",
        "item-2",
    ]

    store.update_job_item(
        workspace_id="w1",
        user_id="u1",
        job_id=job.id,
        item_id="item-1",
        status="completed",
        asset_id="asset-1",
        checksum="abc",
    )
    updated = store.update_job(
        workspace_id="w1",
        user_id="u1",
        job_id=job.id,
        status="completed",
        progress=100,
        completed_items=2,
    )

    assert updated is not None
    assert updated.status == "completed"
    assert updated.progress == 100
    items = store.list_job_items("w1", "u1", job.id)
    assert items[0].status == "completed"
    assert items[0].asset_id == "asset-1"


def test_invalid_connection_expiry_is_rejected(tmp_path):
    store = _store(tmp_path)

    with pytest.raises(ValueError, match="invalid_expiry"):
        store.save_connection(
            workspace_id="w1",
            user_id="u1",
            remote_nickname=None,
            cookies={"auth": "secret"},
            expires_at="not-a-date",
        )


def test_latest_course_contents_survive_a_new_preview(tmp_path):
    """Re-opening the dialog must not discard fetched documents.

    Regression: every 读取课程资料 built a brand-new preview with empty
    courses, so documents read a moment earlier disappeared and each course
    had to be fetched again.
    """
    store = _store(tmp_path)
    _connect(store)
    detail_rich = PreviewCourse(
        id="c1:k1",
        title="Python基础",
        teacher="程老师",
        documents=[
            PreviewFile(
                id="f1",
                name="第1章.pptx",
                extension=".pptx",
                size_bytes=900,
                supported=True,
            )
        ],
    )
    first = store.create_preview(
        workspace_id="w1",
        user_id="u1",
        courses=[detail_rich],
        expires_at=_future(),
    )

    cached = store.latest_course_contents("w1", "u1")
    assert cached["c1:k1"].documents[0].name == "第1章.pptx"

    # A later preview created with the shallow (document-less) catalog entry.
    shallow = PreviewCourse(id="c1:k1", title="Python基础", teacher="程老师")
    second = store.create_preview(
        workspace_id="w1",
        user_id="u1",
        courses=[cached.get(shallow.id, shallow)],
        expires_at=_future(),
    )

    reopened = store.get_preview("w1", "u1", second.id)
    assert reopened is not None
    assert reopened.courses[0].documents[0].name == "第1章.pptx"
    assert first.total_documents == 1


def test_latest_course_contents_are_scoped_to_the_user(tmp_path):
    store = _store(tmp_path)
    _connect(store)
    store.create_preview(
        workspace_id="w1",
        user_id="u1",
        courses=[
            PreviewCourse(
                id="c1:k1",
                title="课程",
                documents=[
                    PreviewFile(
                        id="f1",
                        name="a.pdf",
                        extension=".pdf",
                        size_bytes=1,
                        supported=True,
                    )
                ],
            )
        ],
        expires_at=_future(),
    )

    assert store.latest_course_contents("w1", "u2") == {}
    assert "c1:k1" in store.latest_course_contents("w1", "u1")


def test_additive_migration_preserves_legacy_session_and_preview_snapshot(tmp_path):
    db_path = tmp_path / "learnflow.sqlite3"
    now = datetime.now(UTC).isoformat()
    nonce = b"n" * 12
    ciphertext = AESGCM(b"k" * 32).encrypt(
        nonce, b'{"auth":"legacy-session-token"}', None
    )
    with sqlite3.connect(db_path) as legacy:
        legacy.executescript(
            """
            CREATE TABLE learning_connections (
                provider TEXT NOT NULL,
                workspace_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                remote_nickname TEXT,
                account_fingerprint TEXT,
                status TEXT NOT NULL,
                session_nonce BLOB,
                session_ciphertext BLOB,
                key_version INTEGER NOT NULL DEFAULT 1,
                expires_at TEXT NOT NULL,
                last_synced_at TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY (workspace_id, user_id, provider)
            );
            CREATE TABLE learning_previews (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                archive_relpath TEXT,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE learning_preview_courses (
                id TEXT NOT NULL,
                preview_id TEXT NOT NULL,
                workspace_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                external_id TEXT NOT NULL,
                title TEXT NOT NULL,
                teacher TEXT NOT NULL DEFAULT '',
                video_links_json TEXT NOT NULL,
                position INTEGER NOT NULL,
                PRIMARY KEY (preview_id, id)
            );
            """
        )
        legacy.execute(
            """
            INSERT INTO learning_connections
            VALUES ('chaoxing', 'w1', 'u1', 'Legacy account', NULL,
                    'connected', ?, ?, 1, ?, NULL, ?, ?)
            """,
            (nonce, ciphertext, _future(), now, now),
        )
        legacy.execute(
            """
            INSERT INTO learning_previews
            VALUES ('legacy-preview', 'w1', 'u1', NULL, ?, ?)
            """,
            (_future(), now),
        )
        legacy.execute(
            """
            INSERT INTO learning_preview_courses
            VALUES ('c1:k1', 'legacy-preview', 'w1', 'u1', 'c1:k1',
                    'Legacy course', 'Legacy teacher',
                    '["https://mooc1.chaoxing.com/video/legacy"]', 0)
            """
        )
    store = _store(tmp_path)

    connection = store.load_connection("w1", "u1")
    assert connection is not None
    assert connection.cookies == {"auth": "legacy-session-token"}
    generation = connection.connection_generation
    assert generation
    assert store.latest_course_contents("w1", "u1") == {}
    preview = store.get_preview("w1", "u1", "legacy-preview")
    assert preview is not None
    assert preview.courses[0].title == "Legacy course"
    assert preview.courses[0].video_links == [
        "https://mooc1.chaoxing.com/video/legacy"
    ]
    job = store.create_job(
        workspace_id="w1",
        user_id="u1",
        preview_id="legacy-preview",
        total_items=1,
        items=[
            ImportJobItem(
                id="legacy-item",
                job_id="",
                kind="video_links",
                title="Legacy video links",
                external_course_id="c1:k1",
                target_course_id="target-course",
            )
        ],
    )
    store.close()
    store.initialize()

    reopened_connection = store.load_connection("w1", "u1")
    assert reopened_connection is not None
    assert reopened_connection.cookies == {"auth": "legacy-session-token"}
    assert reopened_connection.connection_generation == generation
    assert store.get_preview("w1", "u1", "legacy-preview") is not None
    assert store.get_job("w1", "u1", job.id) is not None
    assert store.list_job_items("w1", "u1", job.id)[0].title == "Legacy video links"


def test_read_completion_migration_keeps_nonempty_cache_behind_unread_preview(tmp_path):
    now = datetime.now(UTC)
    with sqlite3.connect(tmp_path / "learnflow.sqlite3") as legacy:
        legacy.executescript(
            """
            CREATE TABLE learning_previews (
                id TEXT PRIMARY KEY,
                workspace_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                archive_relpath TEXT,
                connection_generation TEXT,
                expires_at TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            CREATE TABLE learning_preview_courses (
                id TEXT NOT NULL,
                preview_id TEXT NOT NULL,
                workspace_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                external_id TEXT NOT NULL,
                title TEXT NOT NULL,
                teacher TEXT NOT NULL DEFAULT '',
                cpi TEXT NOT NULL DEFAULT '',
                video_links_json TEXT NOT NULL,
                position INTEGER NOT NULL,
                PRIMARY KEY (preview_id, id)
            );
            """
        )
        for preview_id, created_at, videos in [
            (
                "completed",
                (now - timedelta(seconds=1)).isoformat(),
                '["https://mooc1.chaoxing.com/video/lecture"]',
            ),
            ("unread", now.isoformat(), "[]"),
        ]:
            legacy.execute(
                """
                INSERT INTO learning_previews
                VALUES (?, 'w1', 'u1', NULL, NULL, ?, ?)
                """,
                (preview_id, _future(), created_at),
            )
            legacy.execute(
                """
                INSERT INTO learning_preview_courses
                VALUES ('c1:k1', ?, 'w1', 'u1', 'c1:k1',
                        'Existing course', '', '', ?, 0)
                """,
                (preview_id, videos),
            )
    store = _store(tmp_path)
    _connect(store)
    connection = store.load_connection("w1", "u1")
    assert connection is not None
    with store.connection:
        store.connection.execute(
            "UPDATE learning_previews SET connection_generation = ?",
            (connection.connection_generation,),
        )

    cached = store.latest_course_contents("w1", "u1")

    assert cached["c1:k1"].video_links == [
        "https://mooc1.chaoxing.com/video/lecture"
    ]
    store.close()
    store.initialize()
    assert store.latest_course_contents("w1", "u1")["c1:k1"].video_links == [
        "https://mooc1.chaoxing.com/video/lecture"
    ]
