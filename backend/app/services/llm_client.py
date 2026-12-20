"""OpenAI 兼容模型适配层。

该模块只负责模型调用与模式探测，业务服务在调用失败时必须继续使用本地
通用解析器，确保未配置 Key 的离线环境也能运行。
"""

from __future__ import annotations

import json
import os
from typing import Any

import httpx

try:
    from dotenv import load_dotenv

    load_dotenv()
except Exception:  # pragma: no cover - dotenv 为可选运行时依赖
    pass


class LLMClient:
    """轻量 OpenAI-compatible Chat Completions 客户端。"""

    def __init__(
        self,
        api_key: str | None = None,
        base_url: str | None = None,
        model: str | None = None,
        timeout: float = 30.0,
    ) -> None:
        self.api_key = (api_key if api_key is not None else os.getenv("LLM_API_KEY", "")).strip()
        self.base_url = (base_url or os.getenv("LLM_BASE_URL", "https://api.openai.com/v1")).rstrip("/")
        self.model = model or os.getenv("LLM_MODEL", "gpt-4o-mini")
        self.timeout = timeout

    @property
    def engine_mode(self) -> str:
        return "llm" if self.api_key else "local_engine"

    def request_json(self, system_prompt: str, user_prompt: str) -> dict[str, Any] | list[Any] | None:
        """调用模型并解析 JSON。任何网络、格式错误均返回 None。"""

        if not self.api_key:
            return None
        payload = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
            "temperature": 0,
            "response_format": {"type": "json_object"},
        }
        try:
            response = httpx.post(
                f"{self.base_url}/chat/completions",
                headers={"Authorization": f"Bearer {self.api_key}", "Content-Type": "application/json"},
                json=payload,
                timeout=self.timeout,
            )
            response.raise_for_status()
            body = response.json()
            content = body.get("choices", [{}])[0].get("message", {}).get("content", "")
            if isinstance(content, (dict, list)):
                return content
            content = str(content).strip()
            if content.startswith("```"):
                content = content.strip("`")
                if content.lstrip().startswith("json"):
                    content = content.lstrip()[4:].lstrip()
            parsed = json.loads(content)
            return parsed if isinstance(parsed, (dict, list)) else None
        except Exception:
            return None


def get_llm_client() -> LLMClient:
    return LLMClient()


def get_engine_mode() -> str:
    return get_llm_client().engine_mode

