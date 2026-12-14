import asyncio
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
from fastapi.testclient import TestClient
from app.config import AppConfig
from app.db import init_db
from app.main import create_app
from app.scheduler import process_due_reminders
from app.telegram_bot import handle_callback_action, handle_list, handle_start


def extract_token_from_start_html(message_html: str) -> str:
    match = re.search(r"<code>([0-9a-f]+)</code>", message_html)
    assert match is not None
    return match.group(1)


def make_test_config(tmp_path: Path) -> AppConfig:
    return AppConfig(
        telegram_bot_token="",
        db_path=tmp_path / "test_reminders.db",
        host="127.0.0.1",
        port=8000,
        scheduler_interval_seconds=300,
        timezone="Asia/Ho_Chi_Minh",
    )


def test_end_to_end_sync_schedule_and_completion(tmp_path: Path) -> None:
    config = make_test_config(tmp_path)
    init_db(config.db_path)
    base_now = datetime(2026, 12, 14, 7, 0, 0, tzinfo=timezone.utc)

    start_msg = handle_start(config.db_path, chat_id=1001, now=base_now)
    token = extract_token_from_start_html(start_msg)
    assert extract_token_from_start_html(handle_start(config.db_path, chat_id=1001, now=base_now)) == token

    app = create_app(config, enable_workers=False)
    with TestClient(app) as client:
        unauth = client.post("/api/sync", json={"items": []})
        assert unauth.status_code == 401

        exam_due = base_now + timedelta(hours=47, minutes=30)
        practice_due = base_now + timedelta(hours=47, minutes=30)
        payload = {
            "items": [
                {
                    "external_id": "lms:603:87504",
                    "source": "lms",
                    "course_name": "BL-MI2020-172869 - Xác suất thống kê",
                    "title": "Bài kiểm tra trắc nghiệm số 8",
                    "category": "exam",
                    "url": "https://lms.hust.edu.vn/mod/quiz/view.php?id=87504",
                    "due_at": exam_due.isoformat(),
                    "is_completed": False,
                },
                {
                    "external_id": "lms:603:87501",
                    "source": "lms",
                    "course_name": "BL-MI2020-172869 - Xác suất thống kê",
                    "title": "Ôn tập kiến thức tuần 12",
                    "category": "practice",
                    "url": "https://lms.hust.edu.vn/mod/quiz/view.php?id=87501",
                    "due_at": practice_due.isoformat(),
                    "is_completed": False,
                },
            ]
        }
        headers = {"Authorization": f"Bearer {token}"}
        res1 = client.post("/api/sync", json=payload, headers=headers)
        assert res1.status_code == 200
        assert res1.json() == {"added": 2, "updated": 0, "unchanged": 0, "total": 2, "upcoming": 2}

        res2 = client.post("/api/sync", json=payload, headers=headers)
        assert res2.json() == {"added": 0, "updated": 0, "unchanged": 2, "total": 2, "upcoming": 2}

        sent_messages: list[tuple[int, str, int]] = []

        async def fake_sender(chat_id: int, html_text: str, deadline_id: int) -> None:
            sent_messages.append((chat_id, html_text, deadline_id))

        count_t0 = asyncio.run(process_due_reminders(config.db_path, base_now, config.timezone, fake_sender))
        assert count_t0 == 1
        assert "Bài kiểm tra trắc nghiệm số 8" in sent_messages[0][1]
        assert "mốc 48h" in sent_messages[0][1]
        exam_deadline_id = sent_messages[0][2]

        count_repeat = asyncio.run(process_due_reminders(config.db_path, base_now, config.timezone, fake_sender))
        assert count_repeat == 0

        t_23h_left = exam_due - timedelta(hours=23)
        count_24h = asyncio.run(process_due_reminders(config.db_path, t_23h_left, config.timezone, fake_sender))
        assert count_24h == 2

        updated_record, toast = handle_callback_action(
            config.db_path,
            chat_id=1001,
            callback_data=f"done:{exam_deadline_id}",
            now=t_23h_left,
        )
        assert updated_record is not None and updated_record.is_completed is True
        assert "ngừng nhắc" in toast

        res3 = client.post("/api/sync", json=payload, headers=headers)
        assert res3.json()["unchanged"] == 2

        list_html = handle_list(config.db_path, chat_id=1001, now=t_23h_left, tz_name=config.timezone)
        assert "Ôn tập kiến thức tuần 12" in list_html
        assert "Bài kiểm tra trắc nghiệm số 8" not in list_html

        t_5h_left = exam_due - timedelta(hours=5)
        count_6h = asyncio.run(process_due_reminders(config.db_path, t_5h_left, config.timezone, fake_sender))
        assert count_6h == 1
        assert "Ôn tập kiến thức tuần 12" in sent_messages[-1][1]


def test_late_sync_catchup_without_spam_and_deadline_reschedule(tmp_path: Path) -> None:
    config = make_test_config(tmp_path)
    init_db(config.db_path)
    now = datetime(2026, 12, 14, 10, 0, 0, tzinfo=timezone.utc)
    token = extract_token_from_start_html(handle_start(config.db_path, chat_id=2002, now=now))
    headers = {"Authorization": f"Bearer {token}"}

    app = create_app(config, enable_workers=False)
    with TestClient(app) as client:
        due_in_5h = now + timedelta(hours=5)
        item = {
            "external_id": "fami:5499:cd-4",
            "source": "fami",
            "course_name": "MI2010 - Phương pháp tính",
            "title": "CĐ 4 - Phương pháp Gauss và phương pháp Gauss-Jordan",
            "category": "exam",
            "url": "https://fami.hust.edu.vn/sohoa/phong-hoc/kiem-tra/5499",
            "due_at": due_in_5h.isoformat(),
            "is_completed": False,
        }
        client.post("/api/sync", json={"items": [item]}, headers=headers)

        sent: list[str] = []

        async def fake_sender(chat_id: int, html_text: str, deadline_id: int) -> None:
            sent.append(html_text)

        assert asyncio.run(process_due_reminders(config.db_path, now, config.timezone, fake_sender)) == 1
        assert "mốc 6h" in sent[-1]
        assert asyncio.run(process_due_reminders(config.db_path, now + timedelta(minutes=5), config.timezone, fake_sender)) == 0

        t_45m_left = due_in_5h - timedelta(minutes=45)
        assert asyncio.run(process_due_reminders(config.db_path, t_45m_left, config.timezone, fake_sender)) == 1
        assert "mốc 1h" in sent[-1]

        extended_due = now + timedelta(hours=23)
        item["due_at"] = extended_due.isoformat()
        res_ext = client.post("/api/sync", json={"items": [item]}, headers=headers)
        assert res_ext.json()["updated"] == 1

        assert asyncio.run(process_due_reminders(config.db_path, now + timedelta(minutes=10), config.timezone, fake_sender)) == 1
        assert "mốc 24h" in sent[-1]
