from datetime import datetime, timezone
from pathlib import Path
import secrets
import sqlite3
from app.models import CategoryType, DeadlineRecord, SourceType, UserRecord

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    telegram_chat_id INTEGER NOT NULL UNIQUE,
    sync_token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deadlines (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    course_name TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    url TEXT NOT NULL,
    opens_at TEXT,
    due_at TEXT NOT NULL,
    is_completed INTEGER NOT NULL DEFAULT 0,
    completed_at TEXT,
    updated_at TEXT NOT NULL,
    UNIQUE(user_id, source, external_id)
);

CREATE TABLE IF NOT EXISTS sent_reminders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    deadline_id INTEGER NOT NULL REFERENCES deadlines(id) ON DELETE CASCADE,
    milestone_hours INTEGER NOT NULL,
    sent_at TEXT NOT NULL,
    UNIQUE(deadline_id, milestone_hours)
);
"""


def normalize_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


def format_iso_utc(dt: datetime) -> str:
    return normalize_utc(dt).isoformat()


def parse_iso_utc(raw: str) -> datetime:
    return normalize_utc(datetime.fromisoformat(raw))


def connect_db(db_path: Path) -> sqlite3.Connection:
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(db_path)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    return conn


def init_db(db_path: Path) -> None:
    with connect_db(db_path) as conn:
        conn.executescript(SCHEMA_SQL)


def _row_to_user(row: sqlite3.Row) -> UserRecord:
    return UserRecord(
        id=int(row["id"]),
        telegram_chat_id=int(row["telegram_chat_id"]),
        sync_token=str(row["sync_token"]),
        created_at=parse_iso_utc(str(row["created_at"])),
    )


def _row_to_deadline(row: sqlite3.Row) -> DeadlineRecord:
    source_val: SourceType = "lms" if str(row["source"]) == "lms" else "fami"
    category_val: CategoryType = "practice" if str(row["category"]) == "practice" else "exam"
    opens_raw = row["opens_at"]
    completed_raw = row["completed_at"]
    return DeadlineRecord(
        id=int(row["id"]),
        user_id=int(row["user_id"]),
        source=source_val,
        external_id=str(row["external_id"]),
        course_name=str(row["course_name"]),
        title=str(row["title"]),
        category=category_val,
        url=str(row["url"]),
        opens_at=parse_iso_utc(str(opens_raw)) if opens_raw else None,
        due_at=parse_iso_utc(str(row["due_at"])),
        is_completed=bool(row["is_completed"]),
        completed_at=parse_iso_utc(str(completed_raw)) if completed_raw else None,
        updated_at=parse_iso_utc(str(row["updated_at"])),
    )


def get_or_create_user(db_path: Path, telegram_chat_id: int, now: datetime) -> UserRecord:
    with connect_db(db_path) as conn:
        existing = conn.execute(
            "SELECT * FROM users WHERE telegram_chat_id = ?",
            (telegram_chat_id,),
        ).fetchone()
        if existing is not None:
            return _row_to_user(existing)
        token = secrets.token_hex(24)
        created_iso = format_iso_utc(now)
        cursor = conn.execute(
            "INSERT INTO users (telegram_chat_id, sync_token, created_at) VALUES (?, ?, ?)",
            (telegram_chat_id, token, created_iso),
        )
        row = conn.execute("SELECT * FROM users WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return _row_to_user(row)


def get_user_by_token(db_path: Path, sync_token: str) -> UserRecord | None:
    with connect_db(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE sync_token = ?",
            (sync_token,),
        ).fetchone()
        return _row_to_user(row) if row is not None else None


def get_deadline_by_external_key(
    conn: sqlite3.Connection,
    user_id: int,
    source: SourceType,
    external_id: str,
) -> DeadlineRecord | None:
    row = conn.execute(
        "SELECT * FROM deadlines WHERE user_id = ? AND source = ? AND external_id = ?",
        (user_id, source, external_id),
    ).fetchone()
    return _row_to_deadline(row) if row is not None else None


def list_upcoming_deadlines(
    db_path: Path,
    telegram_chat_id: int,
    now: datetime,
) -> list[DeadlineRecord]:
    now_iso = format_iso_utc(now)
    with connect_db(db_path) as conn:
        rows = conn.execute(
            """
            SELECT d.*
            FROM deadlines d
            JOIN users u ON u.id = d.user_id
            WHERE u.telegram_chat_id = ?
              AND d.is_completed = 0
              AND d.due_at > ?
            ORDER BY d.due_at ASC
            """,
            (telegram_chat_id, now_iso),
        ).fetchall()
        return [_row_to_deadline(r) for r in rows]


def count_user_deadline_stats(
    db_path: Path,
    telegram_chat_id: int,
    now: datetime,
) -> tuple[int, int, int]:
    now_iso = format_iso_utc(now)
    with connect_db(db_path) as conn:
        row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_count,
                COALESCE(SUM(CASE WHEN d.is_completed = 1 THEN 1 ELSE 0 END), 0) AS completed_count,
                COALESCE(SUM(CASE WHEN d.is_completed = 0 AND d.due_at <= ? THEN 1 ELSE 0 END), 0) AS expired_count
            FROM deadlines d
            JOIN users u ON u.id = d.user_id
            WHERE u.telegram_chat_id = ?
            """,
            (now_iso, telegram_chat_id),
        ).fetchone()
        if row is None:
            return (0, 0, 0)
        return (int(row["total_count"]), int(row["completed_count"]), int(row["expired_count"]))


def list_active_deadlines_with_chat(
    db_path: Path,
    now: datetime,
) -> list[tuple[DeadlineRecord, int]]:
    now_iso = format_iso_utc(now)
    with connect_db(db_path) as conn:
        rows = conn.execute(
            """
            SELECT d.*, u.telegram_chat_id
            FROM deadlines d
            JOIN users u ON u.id = d.user_id
            WHERE d.is_completed = 0
              AND d.due_at > ?
            ORDER BY d.due_at ASC
            """,
            (now_iso,),
        ).fetchall()
        return [(_row_to_deadline(r), int(r["telegram_chat_id"])) for r in rows]


def get_sent_milestones(db_path: Path, deadline_id: int) -> set[int]:
    with connect_db(db_path) as conn:
        rows = conn.execute(
            "SELECT milestone_hours FROM sent_reminders WHERE deadline_id = ?",
            (deadline_id,),
        ).fetchall()
        return {int(r["milestone_hours"]) for r in rows}


def record_sent_milestones(
    db_path: Path,
    deadline_id: int,
    milestone_hours_list: list[int],
    sent_at: datetime,
) -> None:
    sent_iso = format_iso_utc(sent_at)
    with connect_db(db_path) as conn:
        conn.executemany(
            """
            INSERT OR IGNORE INTO sent_reminders (deadline_id, milestone_hours, sent_at)
            VALUES (?, ?, ?)
            """,
            [(deadline_id, hours, sent_iso) for hours in milestone_hours_list],
        )


def set_deadline_completed(
    db_path: Path,
    deadline_id: int,
    telegram_chat_id: int,
    is_completed: bool,
    now: datetime,
) -> DeadlineRecord | None:
    now_iso = format_iso_utc(now)
    completed_iso = now_iso if is_completed else None
    with connect_db(db_path) as conn:
        row = conn.execute(
            """
            SELECT d.id
            FROM deadlines d
            JOIN users u ON u.id = d.user_id
            WHERE d.id = ? AND u.telegram_chat_id = ?
            """,
            (deadline_id, telegram_chat_id),
        ).fetchone()
        if row is None:
            return None
        conn.execute(
            """
            UPDATE deadlines
            SET is_completed = ?, completed_at = ?, updated_at = ?
            WHERE id = ?
            """,
            (int(is_completed), completed_iso, now_iso, deadline_id),
        )
        updated = conn.execute("SELECT * FROM deadlines WHERE id = ?", (deadline_id,)).fetchone()
        return _row_to_deadline(updated) if updated is not None else None
