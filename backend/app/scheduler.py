from collections.abc import Awaitable, Callable
from datetime import datetime, timedelta, timezone, tzinfo
import html
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from app.config import EXAM_MILESTONE_HOURS, PRACTICE_MILESTONE_HOURS
from app.db import (
    get_sent_milestones,
    list_active_deadlines_with_chat,
    normalize_utc,
    record_sent_milestones,
)
from app.models import CategoryType, DeadlineRecord

ReminderSender = Callable[[int, str, int], Awaitable[None]]


def resolve_timezone(tz_name: str) -> tzinfo:
    try:
        return ZoneInfo(tz_name)
    except ZoneInfoNotFoundError:
        if tz_name == "Asia/Ho_Chi_Minh":
            return timezone(timedelta(hours=7))
        return timezone.utc


def get_milestones_for_category(category: CategoryType) -> tuple[int, ...]:
    return PRACTICE_MILESTONE_HOURS if category == "practice" else EXAM_MILESTONE_HOURS


def select_due_milestone(
    due_at: datetime,
    category: CategoryType,
    sent_milestones: set[int],
    now: datetime,
) -> tuple[int | None, list[int]]:
    remaining_seconds = (normalize_utc(due_at) - normalize_utc(now)).total_seconds()
    if remaining_seconds <= 0:
        return (None, [])

    milestones = get_milestones_for_category(category)
    reached = [hours for hours in milestones if remaining_seconds <= hours * 3600]
    if not reached:
        return (None, [])

    tightest = min(reached)
    if any(sent <= tightest for sent in sent_milestones):
        return (None, [])
    return (tightest, reached)


def format_remaining_vi(remaining_seconds: float) -> str:
    total_minutes = max(1, int(remaining_seconds // 60))
    days, rem_minutes = divmod(total_minutes, 1440)
    hours, minutes = divmod(rem_minutes, 60)
    parts: list[str] = []
    if days > 0:
        parts.append(f"{days} ngày")
    if hours > 0:
        parts.append(f"{hours} giờ")
    if days == 0 and minutes > 0:
        parts.append(f"{minutes} phút")
    return " ".join(parts)


def format_local_datetime(dt: datetime, tz_name: str) -> str:
    local_dt = normalize_utc(dt).astimezone(resolve_timezone(tz_name))
    return local_dt.strftime("%H:%M %d/%m/%Y")


def category_badge(category: CategoryType) -> str:
    return "📝 Ôn tập" if category == "practice" else "🔴 Kiểm tra"


def source_label(source: str) -> str:
    return "LMS HUST" if source == "lms" else "FaMI Số hóa"


def format_reminder_html(
    deadline: DeadlineRecord,
    milestone_hours: int,
    now: datetime,
    tz_name: str,
) -> str:
    remaining_seconds = (normalize_utc(deadline.due_at) - normalize_utc(now)).total_seconds()
    remaining_text = format_remaining_vi(remaining_seconds)
    due_text = format_local_datetime(deadline.due_at, tz_name)
    badge = category_badge(deadline.category)
    src = source_label(deadline.source)
    course = html.escape(deadline.course_name)
    title = html.escape(deadline.title)
    url = html.escape(deadline.url, quote=True)
    return (
        f"⏰ <b>Nhắc hạn ({badge} • mốc {milestone_hours}h)</b>\n"
        f"📚 <b>{course}</b> ({src})\n"
        f"📌 <a href=\"{url}\">{title}</a>\n"
        f"⏳ Còn lại: <b>{remaining_text}</b>\n"
        f"🗓 Hạn chót: <code>{due_text}</code>"
    )


async def process_due_reminders(
    db_path: Path,
    now: datetime,
    tz_name: str,
    send_fn: ReminderSender,
) -> int:
    sent_count = 0
    active_items = list_active_deadlines_with_chat(db_path, now)
    for deadline, chat_id in active_items:
        sent_milestones = get_sent_milestones(db_path, deadline.id)
        milestone_to_send, reached_milestones = select_due_milestone(
            due_at=deadline.due_at,
            category=deadline.category,
            sent_milestones=sent_milestones,
            now=now,
        )
        if milestone_to_send is None:
            continue
        message_html = format_reminder_html(deadline, milestone_to_send, now, tz_name)
        await send_fn(chat_id, message_html, deadline.id)
        record_sent_milestones(db_path, deadline.id, reached_milestones, now)
        sent_count += 1
    return sent_count
