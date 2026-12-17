"""
Saari settings yahan env variables se aati hain (GitHub Actions workflow / Secrets mein set karein).
"""
import os
from datetime import timezone, timedelta
from pathlib import Path


def _env(name, default=""):
    v = os.getenv(name)
    return v.strip() if v and v.strip() else default


def _bool(name, default):
    return _env(name, "true" if default else "false").lower() in ("1", "true", "yes", "on")


BASE = Path(__file__).parent
STATE_DIR = BASE / "state"
OUT_DIR = BASE / "out"
MUSIC_DIR = BASE / "music"

RUN_MODE = _env("RUN_MODE", "normal")

# ---- Account / content ----
NICHE = _env("NICHE", "Gulf jobs, WAFID medical aur visa process ki sahi jaankari Indian workers ke liye")
AUDIENCE = _env("AUDIENCE", "India ke 20-40 saal ke log jo Saudi/UAE/Qatar/Kuwait mein naukri ke liye jaana chahte hain")
LANGUAGE = _env("LANGUAGE", "Hinglish (Hindi Roman script mein, simple English words ke saath)")
BRAND_HANDLE = _env("BRAND_HANDLE", "")          # jaise "@gulfjobs.guide" (khali chhodenge to API se le lenge)
TONE = _env("TONE", "dost jaisa, bharosemand, seedha point pe, thoda energetic")
EXTRA_RULES = _env("EXTRA_RULES", "")             # apne niyam, jaise "kabhi agent ka naam mat lo"
POSTS_PER_DAY = max(1, min(3, int(_env("POSTS_PER_DAY", "1"))))
FORMAT_MIX = _env("FORMAT_MIX", "reel:80,carousel:20")
POST_WINDOW = _env("POST_WINDOW", "8-23")         # IST ghante jinke beech post ho sakti hai
EXPLORE_RATE = float(_env("EXPLORE_RATE", "0.15"))  # kitni baar naye time/format try karein (seekhne ke liye)

# ---- Features ----
VOICEOVER = _bool("VOICEOVER", True)
VOICE = _env("VOICE", "hi-IN-MadhurNeural")       # female: hi-IN-SwaraNeural
AUTO_REPLY = _bool("AUTO_REPLY", True)
TREND_RESEARCH = _bool("TREND_RESEARCH", True)
MUSIC_VOLUME = float(_env("MUSIC_VOLUME", "0.12"))

# ---- Claude ----
CLAUDE_MODEL = _env("CLAUDE_MODEL", "claude-opus-5-5")
CLAUDE_EFFORT = _env("CLAUDE_EFFORT", "high")

# ---- Instagram ----
IG_ACCESS_TOKEN = _env("IG_ACCESS_TOKEN")
IG_GRAPH_HOST = _env("IG_GRAPH_HOST", "graph.instagram.com")
IG_API_VERSION = _env("IG_API_VERSION", "v23.0")
ONLINE_FOLLOWERS_TZ_OFFSET = float(_env("ONLINE_FOLLOWERS_TZ_OFFSET", "-8"))  # API ke ghante Pacific time mein aate hain

# ---- Media hosting / stock video ----
CLOUDINARY_CLOUD_NAME = _env("CLOUDINARY_CLOUD_NAME")
CLOUDINARY_API_KEY = _env("CLOUDINARY_API_KEY")
CLOUDINARY_API_SECRET = _env("CLOUDINARY_API_SECRET")
PEXELS_API_KEY = _env("PEXELS_API_KEY")

# ---- Notifications ----
TELEGRAM_BOT_TOKEN = _env("TELEGRAM_BOT_TOKEN")
TELEGRAM_CHAT_ID = _env("TELEGRAM_CHAT_ID")

# ---- Token auto-refresh (optional) ----
GH_PAT = _env("GH_PAT")
GITHUB_REPOSITORY = _env("GITHUB_REPOSITORY")

IST = timezone(timedelta(hours=5, minutes=30))


def window_hours():
    a, b = (int(x) for x in POST_WINDOW.split("-"))
    return list(range(a, b + 1))


def format_mix(override=None):
    src = override or FORMAT_MIX
    mix = {}
    for part in src.split(","):
        if ":" in part:
            k, v = part.split(":", 1)
            k = k.strip().lower()
            if k in ("reel", "carousel"):
                mix[k] = max(0.0, float(v))
    return mix or {"reel": 1.0}
