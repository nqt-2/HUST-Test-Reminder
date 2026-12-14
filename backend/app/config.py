from dataclasses import dataclass
from pathlib import Path
import os
from dotenv import load_dotenv

EXAM_MILESTONE_HOURS: tuple[int, ...] = (48, 24, 6, 1)
PRACTICE_MILESTONE_HOURS: tuple[int, ...] = (24, 6)


@dataclass(frozen=True)
class AppConfig:
    telegram_bot_token: str
    db_path: Path
    host: str
    port: int
    scheduler_interval_seconds: int
    timezone: str


def load_config(env_file: Path | None = None) -> AppConfig:
    load_dotenv(dotenv_path=env_file)
    base_dir = Path(__file__).resolve().parent.parent
    raw_db_path = Path(os.getenv("DB_PATH", "data/reminders.db"))
    resolved_db_path = raw_db_path if raw_db_path.is_absolute() else (base_dir / raw_db_path)
    return AppConfig(
        telegram_bot_token=os.getenv("TELEGRAM_BOT_TOKEN", "").strip(),
        db_path=resolved_db_path,
        host=os.getenv("HOST", "0.0.0.0"),
        port=int(os.getenv("PORT", "8000")),
        scheduler_interval_seconds=int(os.getenv("SCHEDULER_INTERVAL_SECONDS", "300")),
        timezone=os.getenv("TIMEZONE", "Asia/Ho_Chi_Minh"),
    )
