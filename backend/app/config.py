from pathlib import Path
import os
from dotenv import load_dotenv

# 项目根目录为 backend 的上一级目录
BACKEND_DIR = Path(__file__).resolve().parents[1]
PROJECT_ROOT = BACKEND_DIR.parent
STORAGE_DIR = BACKEND_DIR / "storage"
UPLOAD_DIR = STORAGE_DIR / "uploads"
DATA_DIR = PROJECT_ROOT / "data"

load_dotenv(PROJECT_ROOT / ".env")

APP_DB_PATH = Path(os.getenv("APP_DB_PATH", "backend/storage/app.db"))
if not APP_DB_PATH.is_absolute():
    APP_DB_PATH = PROJECT_ROOT / APP_DB_PATH
LLM_API_KEY = os.getenv("LLM_API_KEY", "").strip()
LLM_BASE_URL = os.getenv("LLM_BASE_URL", "https://api.openai.com/v1").rstrip("/")
LLM_MODEL = os.getenv("LLM_MODEL", "gpt-4o-mini")

STORAGE_DIR.mkdir(parents=True, exist_ok=True)
UPLOAD_DIR.mkdir(parents=True, exist_ok=True)
APP_DB_PATH.parent.mkdir(parents=True, exist_ok=True)
