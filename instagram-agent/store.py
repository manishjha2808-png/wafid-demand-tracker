"""State (agent ki yaaddasht) aur Telegram notifications."""
import hashlib
import html
import json
from datetime import datetime

import requests

import config

STATE_FILE = config.STATE_DIR / "state.json"


def log(*a):
    print(*a, flush=True)


def now_ist():
    return datetime.now(config.IST)


def load_state():
    if STATE_FILE.exists():
        try:
            return json.loads(STATE_FILE.read_text())
        except Exception as e:  # kharab file: backup rakh ke naye se shuru
            log("state.json padh nahi paaye:", e)
            STATE_FILE.rename(STATE_FILE.with_suffix(".broken.json"))
    return {}


def state_hash(state):
    return hashlib.sha1(json.dumps(state, sort_keys=True, default=str).encode()).hexdigest()


def save_state(state):
    config.STATE_DIR.mkdir(parents=True, exist_ok=True)
    tmp = STATE_FILE.with_suffix(".tmp")
    tmp.write_text(json.dumps(state, ensure_ascii=False, indent=1, default=str))
    tmp.replace(STATE_FILE)


# ---------------- Telegram ----------------
def _tg(method, data=None, files=None):
    if not (config.TELEGRAM_BOT_TOKEN and config.TELEGRAM_CHAT_ID):
        log("[telegram off]", (data or {}).get("text") or (data or {}).get("caption") or method)
        return None
    url = f"https://api.telegram.org/bot{config.TELEGRAM_BOT_TOKEN}/{method}"
    data = dict(data or {}, chat_id=config.TELEGRAM_CHAT_ID)
    try:
        r = requests.post(url, data=data, files=files, timeout=120)
        if not r.ok:
            log("Telegram error:", r.status_code, r.text[:300])
        return r
    except Exception as e:
        log("Telegram error:", e)
        return None


def esc(s):
    return html.escape(str(s), quote=False)


def tg_text(text):
    """text HTML mein hai (<b>, <i>, <a>). 4096 char limit ke hisaab se tod ke bhejta hai."""
    chunks, cur = [], ""
    for line in text.split("\n"):
        if len(cur) + len(line) + 1 > 3900:
            chunks.append(cur)
            cur = ""
        cur += line + "\n"
    if cur.strip():
        chunks.append(cur)
    for c in chunks:
        r = _tg("sendMessage", {"text": c, "parse_mode": "HTML", "disable_web_page_preview": "true"})
        if r is not None and not r.ok:  # HTML galat ho to plain bhej do
            _tg("sendMessage", {"text": c})


def tg_video(path, caption=""):
    with open(path, "rb") as f:
        _tg("sendVideo", {"caption": caption[:1000], "supports_streaming": "true"}, {"video": f})


def tg_photos(paths, caption=""):
    paths = list(paths)[:10]
    if len(paths) == 1:
        with open(paths[0], "rb") as f:
            _tg("sendPhoto", {"caption": caption[:1000]}, {"photo": f})
        return
    files, media = {}, []
    for i, p in enumerate(paths):
        files[f"p{i}"] = open(p, "rb")
        item = {"type": "photo", "media": f"attach://p{i}"}
        if i == 0:
            item["caption"] = caption[:1000]
        media.append(item)
    try:
        _tg("sendMediaGroup", {"media": json.dumps(media)}, files)
    finally:
        for f in files.values():
            f.close()


def tg_document(path, caption=""):
    with open(path, "rb") as f:
        _tg("sendDocument", {"caption": caption[:1000]}, {"document": f})
