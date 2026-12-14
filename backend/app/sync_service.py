from datetime import datetime
from pathlib import Path
from app.db import connect_db, format_iso_utc, get_deadline_by_external_key, normalize_utc
from app.models import SyncItemInput, SyncResponse


def deduplicate_sync_items(items: list[SyncItemInput]) -> list[SyncItemInput]:
    deduped: dict[tuple[str, str], SyncItemInput] = {}
    for item in items:
        deduped[(item.source, item.external_id)] = item
    return list(deduped.values())


def sync_user_deadlines(
    db_path: Path,
    user_id: int,
    items: list[SyncItemInput],
    now: datetime,
) -> SyncResponse:
    unique_items = deduplicate_sync_items(items)
    now_iso = format_iso_utc(now)
    added = 0
    updated = 0
    unchanged = 0

    with connect_db(db_path) as conn:
        for item in unique_items:
            due_utc = normalize_utc(item.due_at)
            opens_utc = normalize_utc(item.opens_at) if item.opens_at is not None else None
            due_iso = format_iso_utc(due_utc)
            opens_iso = format_iso_utc(opens_utc) if opens_utc is not None else None

            existing = get_deadline_by_external_key(conn, user_id, item.source, item.external_id)
            if existing is None:
                completed_iso = now_iso if item.is_completed else None
                conn.execute(
                    """
                    INSERT INTO deadlines (
                        user_id, source, external_id, course_name, title,
                        category, url, opens_at, due_at, is_completed,
                        completed_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        user_id,
                        item.source,
                        item.external_id,
                        item.course_name,
                        item.title,
                        item.category,
                        item.url,
                        opens_iso,
                        due_iso,
                        int(item.is_completed),
                        completed_iso,
                        now_iso,
                    ),
                )
                added += 1
                continue

            merged_completed = existing.is_completed or item.is_completed
            due_changed = existing.due_at != due_utc
            meta_changed = (
                existing.course_name != item.course_name
                or existing.title != item.title
                or existing.category != item.category
                or existing.url != item.url
                or existing.opens_at != opens_utc
                or existing.is_completed != merged_completed
            )

            if not due_changed and not meta_changed:
                unchanged += 1
                continue

            completed_iso = (
                format_iso_utc(existing.completed_at)
                if existing.completed_at is not None
                else (now_iso if merged_completed else None)
            )
            conn.execute(
                """
                UPDATE deadlines
                SET course_name = ?, title = ?, category = ?, url = ?,
                    opens_at = ?, due_at = ?, is_completed = ?,
                    completed_at = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    item.course_name,
                    item.title,
                    item.category,
                    item.url,
                    opens_iso,
                    due_iso,
                    int(merged_completed),
                    completed_iso,
                    now_iso,
                    existing.id,
                ),
            )
            if due_changed:
                conn.execute("DELETE FROM sent_reminders WHERE deadline_id = ?", (existing.id,))
            updated += 1

        upcoming_row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM deadlines WHERE user_id = ? AND is_completed = 0 AND due_at > ?",
            (user_id, now_iso),
        ).fetchone()
        upcoming_count = int(upcoming_row["cnt"]) if upcoming_row is not None else 0

    return SyncResponse(
        added=added,
        updated=updated,
        unchanged=unchanged,
        total=len(unique_items),
        upcoming=upcoming_count,
    )
