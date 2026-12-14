import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import datetime, timezone
import logging
from fastapi import Depends, FastAPI, Header, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from app.config import AppConfig, load_config
from app.db import get_user_by_token, init_db
from app.models import SyncRequest, SyncResponse, UserRecord
from app.scheduler import ReminderSender, process_due_reminders
from app.sync_service import sync_user_deadlines
from app.telegram_bot import create_telegram_application, send_telegram_reminder

logger = logging.getLogger("hust_reminder")


def extract_bearer_token(authorization: str | None) -> str:
    if not authorization:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Missing Authorization header")
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid Bearer token")
    return token.strip()


async def run_scheduler_loop(
    config: AppConfig,
    send_fn: ReminderSender,
    stop_event: asyncio.Event,
) -> None:
    while not stop_event.is_set():
        try:
            await process_due_reminders(
                db_path=config.db_path,
                now=datetime.now(timezone.utc),
                tz_name=config.timezone,
                send_fn=send_fn,
            )
        except Exception:
            logger.exception("Scheduler tick failed")
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=config.scheduler_interval_seconds)
        except TimeoutError:
            continue


def create_app(config: AppConfig, enable_workers: bool = True) -> FastAPI:
    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        init_db(config.db_path)
        app.state.config = config
        app.state.reminder_sender = None

        tg_app = None
        scheduler_task: asyncio.Task[None] | None = None
        stop_event = asyncio.Event()

        if enable_workers and config.telegram_bot_token:
            tg_app = create_telegram_application(
                bot_token=config.telegram_bot_token,
                db_path=config.db_path,
                tz_name=config.timezone,
            )
            await tg_app.initialize()
            await tg_app.start()
            if tg_app.updater is not None:
                await tg_app.updater.start_polling(drop_pending_updates=True)

            async def bot_sender(chat_id: int, html_text: str, deadline_id: int) -> None:
                await send_telegram_reminder(tg_app.bot, chat_id, html_text, deadline_id)

            app.state.reminder_sender = bot_sender
            scheduler_task = asyncio.create_task(run_scheduler_loop(config, bot_sender, stop_event))
        elif enable_workers:
            logger.warning("TELEGRAM_BOT_TOKEN is empty; running API without Telegram polling")

        try:
            yield
        finally:
            stop_event.set()
            if scheduler_task is not None:
                await scheduler_task
            if tg_app is not None:
                if tg_app.updater is not None and tg_app.updater.running:
                    await tg_app.updater.stop()
                await tg_app.stop()
                await tg_app.shutdown()

    app = FastAPI(title="HUST Test Reminder API", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )

    def require_user(
        request: Request,
        authorization: str | None = Header(default=None),
    ) -> UserRecord:
        token = extract_bearer_token(authorization)
        cfg: AppConfig = request.app.state.config
        user = get_user_by_token(cfg.db_path, token)
        if user is None:
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid sync token")
        return user

    @app.get("/api/health")
    def health_check() -> dict[str, str]:
        return {"status": "ok"}

    @app.post("/api/sync", response_model=SyncResponse)
    async def sync_deadlines(
        payload: SyncRequest,
        request: Request,
        user: UserRecord = Depends(require_user),
    ) -> SyncResponse:
        cfg: AppConfig = request.app.state.config
        now = datetime.now(timezone.utc)
        result = sync_user_deadlines(cfg.db_path, user.id, payload.items, now)
        sender: ReminderSender | None = request.app.state.reminder_sender
        if sender is not None:
            await process_due_reminders(cfg.db_path, now, cfg.timezone, sender)
        return result

    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(name)s: %(message)s")
    config = load_config()
    app = create_app(config, enable_workers=True)
    uvicorn.run(app, host=config.host, port=config.port)


if __name__ == "__main__":
    main()
