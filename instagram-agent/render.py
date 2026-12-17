"""
Content ko asli media mein badalna:
- Reel: 1080x1920 MP4 (stock video ya chalta gradient background + bada text + voiceover + progress bar)
- Carousel: 1080x1350 JPEG slides
"""
import asyncio
import json
import random
import re
import shutil
import subprocess
from pathlib import Path

import requests
from PIL import Image, ImageDraw, ImageFont, ImageFilter

import config
from store import log

THEMES = {
    "midnight": ("0x0f2027", "0x2c5364", (255, 214, 10)),
    "sunset": ("0xff5f6d", "0x5b2a86", (255, 255, 255)),
    "ocean": ("0x1a2980", "0x26d0ce", (255, 230, 0)),
    "forest": ("0x134e5e", "0x71b280", (255, 240, 120)),
    "royal": ("0x141e30", "0x6a3093", (255, 200, 60)),
    "fire": ("0xcb2d3e", "0x2b0f0f", (255, 220, 90)),
    "mono": ("0x111111", "0x434343", (0, 230, 160)),
}

FONT_CANDIDATES = [
    "/usr/share/fonts/truetype/noto/NotoSans-Black.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-ExtraBold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf",
    "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf",
]
DEVANAGARI_FONTS = [
    "/usr/share/fonts/truetype/noto/NotoSansDevanagari-Bold.ttf",
    "/usr/share/fonts/truetype/noto/NotoSansDevanagariUI-Bold.ttf",
]
EMOJI_RE = re.compile("[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F\u200d]")


def _font_path(text):
    cands = (DEVANAGARI_FONTS if re.search(r"[\u0900-\u097F]", text) else []) + FONT_CANDIDATES
    for p in cands:
        if Path(p).exists():
            return p
    try:
        out = subprocess.run(["fc-match", "-f", "%{file}", "sans:bold"], capture_output=True, text=True)
        if out.stdout and Path(out.stdout).exists():
            return out.stdout
    except FileNotFoundError:
        pass
    return None


def _font(text, size):
    p = _font_path(text)
    return ImageFont.truetype(p, size) if p else ImageFont.load_default()


def clean(text):
    return re.sub(r"\s+", " ", EMOJI_RE.sub("", text or "")).strip()


def _wrap(draw, text, font, max_w):
    words, lines, cur = text.split(), [], ""
    for w in words:
        t = (cur + " " + w).strip()
        if draw.textlength(t, font=font) <= max_w or not cur:
            cur = t
        else:
            lines.append(cur)
            cur = w
    if cur:
        lines.append(cur)
    return lines


def _fit(draw, text, max_w, max_h, start, minimum=40):
    size = start
    while size > minimum:
        f = _font(text, size)
        lines = _wrap(draw, text, f, max_w)
        lh = int(size * 1.22)
        if lh * len(lines) <= max_h and all(draw.textlength(l, font=f) <= max_w for l in lines):
            return f, lines, lh
        size -= 4
    f = _font(text, minimum)
    return f, _wrap(draw, text, f, max_w), int(minimum * 1.22)


def _hex(c):
    c = c.replace("0x", "")
    return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4))


def _gradient(w, h, c0, c1):
    a, b = _hex(c0), _hex(c1)
    img = Image.new("RGB", (w, h))
    px = ImageDraw.Draw(img)
    for y in range(h):
        t = y / (h - 1)
        px.line([(0, y), (w, y)], fill=tuple(int(a[i] + (b[i] - a[i]) * t) for i in range(3)))
    return img


def _draw_text_block(img, text, box, start_size, accent, highlight_first=False):
    """box = (x, y, w, h). Text ko box ke beech mein, kaale outline ke saath."""
    d = ImageDraw.Draw(img)
    x, y, w, h = box
    f, lines, lh = _fit(d, text, w, h, start_size)
    total = lh * len(lines)
    cy = y + (h - total) // 2
    size = f.size if hasattr(f, "size") else 40
    for i, line in enumerate(lines):
        lw = d.textlength(line, font=f)
        color = accent if (highlight_first and i == 0) else (255, 255, 255)
        d.text((x + (w - lw) / 2, cy + i * lh), line, font=f, fill=color,
               stroke_width=max(3, size // 14), stroke_fill=(0, 0, 0))


# ---------------------------------------------------------------------------
# Reel
# ---------------------------------------------------------------------------
def _slide_overlay(text, idx, total, accent, handle, path):
    W, H = 1080, 1920
    img = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    # text ke peeche halka dark panel taaki kisi bhi video pe padha ja sake
    panel = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    pd = ImageDraw.Draw(panel)
    pd.rounded_rectangle((60, 560, W - 60, 1360), radius=48, fill=(0, 0, 0, 110))
    panel = panel.filter(ImageFilter.GaussianBlur(6))
    img.alpha_composite(panel)
    is_hook = idx == 0
    _draw_text_block(img, text, (110, 600, W - 220, 720), 118 if is_hook else 92, accent, highlight_first=is_hook)
    d = ImageDraw.Draw(img)
    if handle:
        f = _font(handle, 40)
        tw = d.textlength(handle, font=f)
        d.text(((W - tw) / 2, 1610), handle, font=f, fill=(255, 255, 255, 220), stroke_width=2, stroke_fill=(0, 0, 0))
    img.save(path)


def _ffprobe_duration(path):
    out = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "json", str(path)],
                         capture_output=True, text=True)
    try:
        return float(json.loads(out.stdout)["format"]["duration"])
    except Exception:
        return 0.0


def _tts(text, path):
    """Microsoft Edge ki free neural voice (edge-tts). Fail ho to None."""
    try:
        import edge_tts

        async def go():
            await edge_tts.Communicate(text, config.VOICE, rate="+8%").save(str(path))
        asyncio.run(go())
        return path if Path(path).exists() and Path(path).stat().st_size > 1000 else None
    except Exception as e:
        log("TTS fail:", e)
        return None


def _pexels_clip(query, workdir, used_ids):
    if not config.PEXELS_API_KEY:
        return None, None
    try:
        r = requests.get("https://api.pexels.com/videos/search",
                         params={"query": query, "orientation": "portrait", "size": "medium", "per_page": 15},
                         headers={"Authorization": config.PEXELS_API_KEY}, timeout=30)
        r.raise_for_status()
        vids = [v for v in r.json().get("videos", []) if str(v["id"]) not in used_ids and v.get("duration", 0) >= 6]
        random.shuffle(vids)
        for v in vids:
            files = [f for f in v.get("video_files", []) if f.get("height") and f.get("width")
                     and f["height"] > f["width"] and 1280 <= f["height"] <= 2560]
            if not files:
                continue
            f = min(files, key=lambda f: abs(f["height"] - 1920))
            out = workdir / "bg.mp4"
            with requests.get(f["link"], stream=True, timeout=120) as s:
                s.raise_for_status()
                with open(out, "wb") as fh:
                    shutil.copyfileobj(s.raw, fh)
            return out, str(v["id"])
    except Exception as e:
        log("Pexels fail, gradient use karenge:", e)
    return None, None


def render_reel(plan, workdir, handle="", used_bg_ids=()):
    workdir = Path(workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    theme = THEMES.get(plan.get("color_theme"), THEMES["midnight"])
    slides = [s for s in plan["slides"] if clean(s["text"])]

    # 1) voiceover + har slide ka time
    durs, voices = [], []
    for i, s in enumerate(slides):
        words = len(clean(s["text"]).split())
        read_t = min(5.0, max(2.0, 1.0 + words * 0.32))
        vpath = None
        if config.VOICEOVER and clean(s.get("voiceover")):
            vpath = _tts(clean(s["voiceover"]), workdir / f"v{i}.mp3")
        vd = _ffprobe_duration(vpath) if vpath else 0
        d = max(read_t if not vpath else 1.6, vd + 0.25)
        if i == 0:
            d = max(1.6, min(d, 3.5)) if not vpath else d
        durs.append(round(d, 2))
        voices.append(vpath)
    T = round(sum(durs), 2)
    starts = [round(sum(durs[:i]), 2) for i in range(len(durs))]

    # 2) text overlays
    pngs = []
    for i, s in enumerate(slides):
        p = workdir / f"s{i}.png"
        _slide_overlay(clean(s["text"]), i, len(slides), theme[2], handle, p)
        pngs.append(p)

    # 3) background
    bg, bg_id = _pexels_clip(plan.get("background_query", ""), workdir, set(used_bg_ids))
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if bg:
        cmd += ["-stream_loop", "-1", "-i", str(bg)]
        bg_filter = ("[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,"
                     "fps=30,eq=brightness=-0.08:saturation=1.1,setsar=1[bg]")
    else:
        cmd += ["-f", "lavfi", "-i", f"gradients=s=1080x1920:c0={theme[0]}:c1={theme[1]}:speed=0.015:r=30:d={T}"]
        bg_filter = "[0:v]format=yuv420p,setsar=1[bg]"
    for p in pngs:
        cmd += ["-loop", "1", "-t", str(T), "-i", str(p)]
    n_img = len(pngs)

    # audio inputs: voice clips + optional music
    audio_inputs = []
    for v in voices:
        if v:
            audio_inputs.append(len(audio_inputs))
            cmd += ["-i", str(v)]
    music = sorted(config.MUSIC_DIR.glob("*.mp3")) + sorted(config.MUSIC_DIR.glob("*.m4a")) if config.MUSIC_DIR.exists() else []
    music_idx = None
    if music:
        cmd += ["-stream_loop", "-1", "-i", str(random.choice(music))]
        music_idx = 1 + n_img + len(audio_inputs)

    fc = [bg_filter]
    last = "bg"
    for i in range(n_img):
        a, d = starts[i], durs[i]
        fade_out = max(a, a + d - 0.18)
        fc.append(f"[{i + 1}:v]format=rgba,fade=t=in:st={a}:d=0.2:alpha=1,"
                  f"fade=t=out:st={fade_out}:d=0.18:alpha=1[t{i}]")
        fc.append(f"[{last}][t{i}]overlay=0:0:enable='between(t,{a},{a + d})'[o{i}]")
        last = f"o{i}"
    # neeche progress bar (log aakhir tak dekhte hain)
    fc.append(f"[{last}]drawbox=x=0:y=ih-16:w=iw*t/{T}:h=16:color=white@0.85:t=fill,format=yuv420p[vout]")

    amix = []
    vi = 0
    for i, v in enumerate(voices):
        if v:
            idx = 1 + n_img + vi
            ms = int(starts[i] * 1000) + 120
            fc.append(f"[{idx}:a]aresample=48000,adelay={ms}|{ms}[a{vi}]")
            amix.append(f"[a{vi}]")
            vi += 1
    if music_idx is not None:
        fc.append(f"[{music_idx}:a]aresample=48000,volume={config.MUSIC_VOLUME if amix else 0.5},"
                  f"afade=t=out:st={max(0, T - 1)}:d=1[am]")
        amix.append("[am]")
    if amix:
        fc.append(f"{''.join(amix)}amix=inputs={len(amix)}:normalize=0:duration=longest,apad,atrim=0:{T}[aout]")
        amap = ["-map", "[aout]"]
    else:
        cmd += ["-f", "lavfi", "-t", str(T), "-i", "anullsrc=r=48000:cl=stereo"]
        amap = ["-map", f"{1 + n_img + len(audio_inputs) + (1 if music_idx else 0)}:a"]

    out = workdir / "reel.mp4"
    cmd += ["-filter_complex", ";".join(fc), "-map", "[vout]", *amap,
            "-t", str(T), "-r", "30", "-c:v", "libx264", "-preset", "medium", "-crf", "21",
            "-profile:v", "high", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-ar", "48000",
            "-ac", "2", "-movflags", "+faststart", str(out)]
    log("ffmpeg render: slides", n_img, "duration", T, "bg", "pexels" if bg else "gradient")
    r = subprocess.run(cmd, capture_output=True, text=True)
    if r.returncode != 0:
        raise RuntimeError("ffmpeg fail: " + r.stderr[-1500:])
    return out, {"duration": T, "bg_id": bg_id, "voice": any(voices)}


# ---------------------------------------------------------------------------
# Carousel
# ---------------------------------------------------------------------------
def render_carousel(plan, workdir, handle=""):
    workdir = Path(workdir)
    workdir.mkdir(parents=True, exist_ok=True)
    W, H = 1080, 1350
    theme = THEMES.get(plan.get("color_theme"), THEMES["midnight"])
    slides = [s for s in plan["slides"] if clean(s["text"])][:10]
    paths = []
    for i, s in enumerate(slides):
        img = _gradient(W, H, theme[0], theme[1]).convert("RGBA")
        d = ImageDraw.Draw(img)
        is_first, is_last = i == 0, i == len(slides) - 1
        if not is_first:
            f = _font("1", 54)
            d.rounded_rectangle((80, 80, 200, 180), radius=28, fill=theme[2])
            num = str(i)
            d.text((140 - d.textlength(num, font=f) / 2, 98), num, font=f, fill=(0, 0, 0))
        _draw_text_block(img, clean(s["text"]), (90, 230, W - 180, 860), 120 if is_first else 84,
                         theme[2], highlight_first=is_first)
        foot = "Swipe karo  >>" if not is_last else "Save karo  |  Share karo"
        f2 = _font(foot, 40)
        d.text(((W - d.textlength(foot, font=f2)) / 2, H - 170), foot, font=f2, fill=theme[2])
        if handle:
            f3 = _font(handle, 34)
            d.text(((W - d.textlength(handle, font=f3)) / 2, H - 100), handle, font=f3, fill=(255, 255, 255))
        p = workdir / f"c{i}.jpg"
        img.convert("RGB").save(p, "JPEG", quality=92)
        paths.append(p)
    return paths
