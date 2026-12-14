from datetime import datetime, timezone
import html
from pathlib import Path
from telegram import Bot, InlineKeyboardButton, InlineKeyboardMarkup, Update
from telegram.constants import ParseMode
from telegram.ext import Application, CallbackQueryHandler, CommandHandler, ContextTypes
from app.db import (
    count_user_deadline_stats,
    get_or_create_user,
    list_upcoming_deadlines,
    normalize_utc,
    set_deadline_completed,
)
from app.models import DeadlineRecord, UserRecord
from app.scheduler import category_badge, format_local_datetime, format_remaining_vi, source_label


def build_completion_keyboard(deadline_id: int, is_completed: bool) -> InlineKeyboardMarkup:
    if is_completed:
        button = InlineKeyboardButton("↩️ Hoàn tác (Chưa làm)", callback_data=f"undo:{deadline_id}")
    else:
        button = InlineKeyboardButton("✅ Đã làm xong", callback_data=f"done:{deadline_id}")
    return InlineKeyboardMarkup([[button]])


def render_start_message(user: UserRecord) -> str:
    return (
        "👋 <b>Chào mừng đến với HUST Test Reminder!</b>\n\n"
        "🔑 <b>Sync Token của bạn:</b>\n"
        f"<code>{user.sync_token}</code>\n\n"
        "Dán token này vào Chrome Extension để đồng bộ lịch bài kiểm tra từ LMS & FaMI.\n"
        "Gõ /list để xem các bài sắp tới hạn."
    )


def render_upcoming_list_message(
    deadlines: list[DeadlineRecord],
    now: datetime,
    tz_name: str,
    stats: tuple[int, int, int] = (0, 0, 0),
) -> str:
    if not deadlines:
        total_count, completed_count, expired_count = stats
        if total_count > 0:
            return (
                "🎉 Hiện không có bài kiểm tra hay bài ôn tập nào sắp tới hạn!\n"
                f"<i>(Hệ thống đã lưu {total_count} bài: {completed_count} đã làm xong, {expired_count} đã qua hạn nộp.)</i>"
            )
        return "🎉 Hiện chưa có bài nào sắp tới hạn. Hãy dùng Chrome Extension để đồng bộ từ LMS / FaMI!"

    lines: list[str] = [f"📋 <b>Danh sách bài sắp tới hạn ({len(deadlines)} bài):</b>\n"]
    now_utc = normalize_utc(now)
    for idx, item in enumerate(deadlines[:25], start=1):
        remaining = format_remaining_vi((normalize_utc(item.due_at) - now_utc).total_seconds())
        due_str = format_local_datetime(item.due_at, tz_name)
        badge = category_badge(item.category)
        src = source_label(item.source)
        course = html.escape(item.course_name)
        title = html.escape(item.title)
        url = html.escape(item.url, quote=True)
        lines.append(
            f"{idx}. {badge} | <b>{course}</b> ({src})\n"
            f"   <a href=\"{url}\">{title}</a>\n"
            f"   🗓 <code>{due_str}</code> (còn {remaining})"
        )
    if len(deadlines) > 25:
        lines.append(f"\n<i>...và {len(deadlines) - 25} bài khác.</i>")
    return "\n\n".join(lines)


def handle_start(db_path: Path, chat_id: int, now: datetime) -> str:
    user = get_or_create_user(db_path, chat_id, now)
    return render_start_message(user)


def handle_list(db_path: Path, chat_id: int, now: datetime, tz_name: str) -> str:
    get_or_create_user(db_path, chat_id, now)
    deadlines = list_upcoming_deadlines(db_path, chat_id, now)
    stats = count_user_deadline_stats(db_path, chat_id, now)
    return render_upcoming_list_message(deadlines, now, tz_name, stats)


def parse_callback_data(callback_data: str) -> tuple[bool, int] | None:
    parts = callback_data.split(":", maxsplit=1)
    if len(parts) != 2 or not parts[1].isdigit():
        return None
    action, raw_id = parts
    if action == "done":
        return (True, int(raw_id))
    if action == "undo":
        return (False, int(raw_id))
    return None


def handle_callback_action(
    db_path: Path,
    chat_id: int,
    callback_data: str,
    now: datetime,
) -> tuple[DeadlineRecord | None, str]:
    parsed = parse_callback_data(callback_data)
    if parsed is None:
        return (None, "Dữ liệu nút bấm không hợp lệ.")
    target_completed, deadline_id = parsed
    updated = set_deadline_completed(db_path, deadline_id, chat_id, target_completed, now)
    if updated is None:
        return (None, "Không tìm thấy bài kiểm tra này.")
    toast = "Đã đánh dấu hoàn thành! Sẽ ngừng nhắc bài này." if target_completed else "Đã bật nhắc lại cho bài này."
    return (updated, toast)


async def send_telegram_reminder(bot: Bot, chat_id: int, html_text: str, deadline_id: int) -> None:
    await bot.send_message(
        chat_id=chat_id,
        text=html_text,
        parse_mode=ParseMode.HTML,
        disable_web_page_preview=True,
        reply_markup=build_completion_keyboard(deadline_id, is_completed=False),
    )


def create_telegram_application(bot_token: str, db_path: Path, tz_name: str) -> Application:
    app = Application.builder().token(bot_token).build()

    async def on_start(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if update.effective_chat is None or update.message is None:
            return
        text = handle_start(db_path, update.effective_chat.id, datetime.now(timezone.utc))
        await update.message.reply_text(text, parse_mode=ParseMode.HTML)

    async def on_list(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        if update.effective_chat is None or update.message is None:
            return
        text = handle_list(db_path, update.effective_chat.id, datetime.now(timezone.utc), tz_name)
        await update.message.reply_text(
            text,
            parse_mode=ParseMode.HTML,
            disable_web_page_preview=True,
        )

    async def on_callback(update: Update, context: ContextTypes.DEFAULT_TYPE) -> None:
        query = update.callback_query
        if query is None or query.data is None or update.effective_chat is None:
            return
        updated, toast = handle_callback_action(
            db_path=db_path,
            chat_id=update.effective_chat.id,
            callback_data=query.data,
            now=datetime.now(timezone.utc),
        )
        await query.answer(toast)
        if updated is not None:
            await query.edit_message_reply_markup(
                reply_markup=build_completion_keyboard(updated.id, updated.is_completed),
            )

    app.add_handler(CommandHandler("start", on_start))
    app.add_handler(CommandHandler("list", on_list))
    app.add_handler(CallbackQueryHandler(on_callback))
    return app
