"""
Instagram Growth Agent - main file.

RUN_MODE:
  normal           har ghante (schedule): token refresh, roz analytics, best time pe post, comment replies, weekly review
  test-connections Telegram / Instagram / Claude / Cloudinary sab connect hote hain ya nahi
  preview          aaj ka content bana ke Telegram pe bhejta hai, Instagram pe POST NAHI karta
  post-now         abhi turant ek post bana ke publish karta hai
  report           abhi analytics le ke weekly-style report bhejta hai
"""
import random
import shutil
import sys
import time
import traceback
from datetime import timedelta

import analytics
import brain
import config
import hosting
import render
from ig_api import IG, IGError
from store import esc, load_state, log, now_ist, save_state, state_hash, tg_document, tg_photos, tg_text, tg_video


# ---------------------------------------------------------------------------
def build_caption(plan):
    tags = " ".join("#" + h.strip().lstrip("#") for h in plan.get("hashtags", []) if h.strip().lstrip("#"))
    cap = plan["caption"].strip()
    return (cap + ("\n\n" + tags if tags else ""))[:2200]


def handle_of(state):
    return config.BRAND_HANDLE or (("@" + state["username"]) if state.get("username") else "")


def make_content(state, fmt=None, rng=random):
    fmt = fmt or analytics.choose_format(state, rng)
    today = now_ist().strftime("%Y-%m-%d")
    trend = state.get("trends", {})
    if config.TREND_RESEARCH and trend.get("date") != today:
        try:
            notes = brain.research_trends([p.get("topic", "") for p in state.get("posts", [])])
            state["trends"] = trend = {"date": today, "notes": notes}
        except Exception as e:
            log("trend research fail (bina iske chalenge):", e)
            trend = {}
    plan = brain.plan_post(fmt, state, trend.get("notes", "") if trend.get("date") == today else "")
    work = config.OUT_DIR / now_ist().strftime("%Y%m%d-%H%M%S")
    if fmt == "reel":
        used = state.get("used_bg_ids", [])
        video, info = render.render_reel(plan, work, handle_of(state), used)
        if info.get("bg_id"):
            state["used_bg_ids"] = (used + [info["bg_id"]])[-300:]
        plan["render"] = info
        return plan, [video]
    return plan, render.render_carousel(plan, work, handle_of(state))


def publish(ig, plan, files):
    caption = build_caption(plan)
    uploaded = []
    try:
        if plan["format"] == "reel":
            url, pid = hosting.upload(files[0], "video")
            uploaded.append((pid, "video"))
            media_id = ig.publish_reel(url, caption)
        else:
            urls = []
            for f in files:
                url, pid = hosting.upload(f, "image")
                uploaded.append((pid, "image"))
                urls.append(url)
            media_id = ig.publish_carousel(urls, caption)
    finally:
        for pid, rt in uploaded:
            hosting.delete(pid, rt)
    return media_id


def do_post(ig, state, slot_hour=None, explored=False):
    used, total = ig.publishing_quota()
    if used >= total:
        tg_text(f"Instagram ki daily publishing limit poori ({used}/{total}). Aaj post skip.")
        return None
    plan, files = make_content(state)
    media_id = publish(ig, plan, files)
    info = {}
    try:
        info = ig.media_info(media_id)
    except IGError:
        pass
    rec = {
        "media_id": media_id, "permalink": info.get("permalink"), "posted_at": now_ist().isoformat(),
        "slot_hour": slot_hour, "explored_time": explored, "format": plan["format"], "topic": plan["topic"],
        "pillar": plan["pillar"], "hook_style": plan["hook_style"], "hook": plan["slides"][0]["text"],
        "duration": (plan.get("render") or {}).get("duration"), "why": plan.get("why_it_will_work"),
    }
    state.setdefault("posts", []).append(rec)
    del state["posts"][:-500]
    tg_text(f"✅ <b>Naya {esc(plan['format'])} post hua</b> ({now_ist():%d %b, %I:%M %p})\n"
            f"Topic: {esc(plan['topic'])}\nHook: <i>{esc(plan['slides'][0]['text'])}</i>\n"
            f"Kyun chalega: {esc(plan.get('why_it_will_work', ''))}\n"
            f"{esc(info.get('permalink', ''))}")
    shutil.rmtree(files[0].parent, ignore_errors=True)
    return rec


# ---------------------------------------------------------------------------
def maybe_refresh_token(ig, state):
    tok = state.setdefault("token", {})
    last = tok.get("refreshed_at", 0)
    if time.time() - last < 5 * 86400:
        return
    try:
        new, expires_in = ig.refresh_token()
    except IGError as e:
        log("token refresh fail:", e)
        if time.time() - last > 40 * 86400 and last:
            tg_text("⚠️ Instagram token refresh nahi ho raha. README ke 'Token' section se naya token daal dijiye.")
        return
    tok["refreshed_at"] = time.time()
    tok["expires_at"] = time.time() + (expires_in or 0)
    if new and new != config.IG_ACCESS_TOKEN:
        if update_github_secret("IG_ACCESS_TOKEN", new):
            log("Naya token GitHub secret mein save ho gaya")
        else:
            tok["needs_manual_update"] = True
            tg_text("⚠️ Instagram ne naya token diya par GH_PAT set nahi hai, isliye save nahi ho saka. "
                    "README ka 'Token auto-refresh' step kar dijiye, warna ~60 din baad posting ruk jaayegi.")


def update_github_secret(name, value):
    if not (config.GH_PAT and config.GITHUB_REPOSITORY):
        return False
    try:
        import base64
        import requests
        from nacl import encoding, public
        h = {"Authorization": f"Bearer {config.GH_PAT}", "Accept": "application/vnd.github+json"}
        api = f"https://api.github.com/repos/{config.GITHUB_REPOSITORY}/actions/secrets"
        k = requests.get(f"{api}/public-key", headers=h, timeout=30).json()
        box = public.SealedBox(public.PublicKey(k["key"].encode(), encoding.Base64Encoder()))
        enc = base64.b64encode(box.encrypt(value.encode())).decode()
        r = requests.put(f"{api}/{name}", headers=h, json={"encrypted_value": enc, "key_id": k["key_id"]}, timeout=30)
        return r.status_code in (201, 204)
    except Exception as e:
        log("GitHub secret update fail:", e)
        return False


def reply_to_comments(ig, state):
    me = ig.me()
    replied = set(state.get("replied_comments", []))
    meta = {p["media_id"]: p for p in state.get("posts", []) if p.get("media_id")}
    items = []
    try:
        media = ig.recent_media(limit=8)
    except IGError as e:
        log("comments: media list fail", e)
        return
    cutoff = now_ist() - timedelta(days=4)
    for m in media:
        if analytics._parse_ts(m["timestamp"]) < cutoff or not m.get("comments_count"):
            continue
        try:
            cs = ig.comments(m["id"])
        except IGError as e:
            log("comments fail:", e)
            continue
        for c in cs:
            if c["id"] in replied or c.get("username") == me.get("username"):
                continue
            if any(r.get("username") == me.get("username") for r in (c.get("replies") or {}).get("data", [])):
                replied.add(c["id"])
                continue
            items.append({"comment_id": c["id"], "username": c.get("username"), "text": c.get("text", "")[:400],
                          "post_topic": meta.get(m["id"], {}).get("topic") or (m.get("caption") or "")[:120]})
    items = items[:25]
    if not items:
        state["replied_comments"] = list(replied)[-3000:]
        return
    drafts = brain.draft_replies(items)
    n = 0
    for it in items:
        cid = it["comment_id"]
        if cid in drafts:
            try:
                ig.reply_comment(cid, drafts[cid])
                n += 1
                time.sleep(random.uniform(4, 10))  # insaani raftaar
            except IGError as e:
                log("reply fail:", e)
                continue
        replied.add(cid)
    state["replied_comments"] = list(replied)[-3000:]
    log(f"{n} comments ka reply diya")


def daily_analytics(ig, state):
    snap = analytics.collect(ig, state)
    m = analytics.milestone_crossed(state)
    if m:
        tg_text(f"🎉 <b>{m:,} followers poore!</b>\nAb Instagram app → Professional dashboard → "
                f"Monetisation status dekhiye, aur bio mein contact/email daal ke brand collab ke liye taiyaar rahiye.")
    return snap


def weekly(ig, state, force=False):
    s = analytics.summary(state)
    rev = brain.weekly_review(state, s)
    state["strategy"] = rev["strategy"]
    mix = config.format_mix(rev.get("format_mix"))
    state["format_mix"] = ",".join(f"{k}:{v:g}" for k, v in mix.items())
    gain = (s["followers_now"] or 0) - (s["followers_7d_ago"] or s["followers_now"] or 0)
    best_h = ", ".join(f"{h}:00" for h, _ in s["best_hours_now"])
    msg = [f"📊 <b>Weekly Instagram Report</b> ({now_ist():%d %b %Y})",
           f"Followers: <b>{s['followers_now']}</b> ({gain:+d} is hafte)",
           f"Is hafte posts: {s['posts_this_week']} | views: {s['views_this_week']:,} "
           f"(pichhla hafta {s['views_prev_week']:,}) | shares: {s['shares_this_week']} | saves: {s['saves_this_week']}",
           f"Best time ab (IST): {best_h}", "", esc(rev["report"]), "",
           f"<b>Agle hafte ka format mix:</b> {esc(state['format_mix'])}",
           "<b>Experiments:</b>"] + [f"• {esc(x)}" for x in rev["strategy"]["experiments"]] + [
           "", "<b>💰 Paise kaise:</b>", esc(rev["monetization"]), "",
           "<b>📝 Aapke karne ke kaam (ye agent nahi kar sakta):</b>"] + [f"• {esc(x)}" for x in rev["manual_todo"]]
    tg_text("\n".join(msg))


# ---------------------------------------------------------------------------
def run_normal(ig, state):
    now = now_ist()
    today = now.strftime("%Y-%m-%d")
    maybe_refresh_token(ig, state)

    # 1) roz ek baar analytics (subah 4 baje ke baad pehla run)
    if state.get("last_daily") != today and now.hour >= 4:
        try:
            daily_analytics(ig, state)
        except Exception as e:
            log("daily analytics fail:", e)
            traceback.print_exc()
        state["last_daily"] = today
        save_state(state)

    # 2) hafte mein ek baar (Ravivaar subah) review + strategy update + backup
    week = now.strftime("%G-W%V")
    if now.weekday() == 6 and now.hour >= 9 and state.get("last_weekly") != week:
        try:
            weekly(ig, state)
            state["last_weekly"] = week
            save_state(state)
            tg_document(str(config.STATE_DIR / "state.json"), "Agent ki memory ka backup (sambhal ke rakhein)")
        except Exception as e:
            log("weekly review fail:", e)
            traceback.print_exc()

    # 3) aaj ke posting slots
    plan = state.setdefault("day_plan", {})
    if plan.get("date") != today and now.hour >= 4:  # analytics ke baad, taaki taaza data se time chune
        rng = random.Random(today)
        slots, explored, scores = analytics.choose_slots(state, config.POSTS_PER_DAY, rng)
        plan.clear()
        plan.update({"date": today, "slots": slots, "explored": explored, "done": []})
        log("Aaj ke slots (IST):", slots, f"(explore: {explored})" if explored is not None else "")
        save_state(state)

    # 4) slot aa gaya ho to post (slot se ~15 min pehle shuru, kyunki banane mein kuch minute lagte hain)
    for h in (plan["slots"] if plan.get("date") == today else []):
        if h in plan["done"]:
            continue
        start = now.replace(hour=h, minute=0, second=0, microsecond=0) - timedelta(minutes=15)
        if now >= start:
            plan.setdefault("attempts", {})
            tries = plan["attempts"].get(str(h), 0)
            if tries >= 3:
                plan["done"].append(h)
                tg_text(f"❌ {h}:00 wala post 3 baar fail hua, aaj ke liye chhod diya.")
                continue
            plan["attempts"][str(h)] = tries + 1
            save_state(state)
            try:
                do_post(ig, state, slot_hour=h, explored=plan.get("explored") == h)
                plan["done"].append(h)
            except Exception as e:
                traceback.print_exc()
                tg_text(f"❌ Post fail ({h}:00 slot, try {tries + 1}/3): {esc(str(e)[:600])}\nAgle ghante dobara try hoga.")
            save_state(state)
            break  # ek run mein ek hi post

    # 5) har 2 ghante comments ka reply
    if config.AUTO_REPLY and now.hour % 2 == 0:
        try:
            reply_to_comments(ig, state)
        except Exception as e:
            log("auto reply fail:", e)


def test_connections():
    lines = ["🔧 <b>Connection test</b>"]
    lines.append("Telegram: ✅ (ye message aa gaya)")
    try:
        me = IG().me()
        lines.append(f"Instagram: ✅ @{esc(me.get('username'))} ({esc(me.get('account_type'))}), "
                     f"followers {me.get('followers_count')}")
    except Exception as e:
        lines.append(f"Instagram: ❌ {esc(e)}")
    try:
        r = brain._call([{"role": "user", "content": "Sirf 'OK' likho."}], max_tokens=2000, effort="low")
        lines.append(f"Claude: ✅ {esc(brain._text(r).strip()[:20])}")
    except Exception as e:
        lines.append(f"Claude: ❌ {esc(e)}")
    lines.append("Cloudinary: " + ("✅ set hai" if hosting.enabled() else "❌ secrets missing"))
    lines.append("Pexels (stock video): " + ("✅" if config.PEXELS_API_KEY else "➖ set nahi (gradient background use hoga)"))
    tg_text("\n".join(lines))


def main():
    mode = config.RUN_MODE
    log("RUN_MODE =", mode)
    if mode == "test-connections":
        return test_connections()

    state = load_state()
    before = state_hash(state)
    try:
        if mode == "preview":
            try:
                state["username"] = state.get("username") or IG().me().get("username")
            except Exception:
                pass
            plan, files = make_content(state)
            cap = f"PREVIEW ({plan['format']}) - post NAHI hua\n\n{build_caption(plan)}"
            if plan["format"] == "reel":
                tg_video(files[0], cap)
            else:
                tg_photos(files, cap)
            tg_text(f"<b>Topic:</b> {esc(plan['topic'])}\n<b>Pillar:</b> {esc(plan['pillar'])}\n"
                    f"<b>Kyun chalega:</b> {esc(plan['why_it_will_work'])}")
            return
        ig = IG()
        state["username"] = ig.me().get("username")
        if mode == "post-now":
            do_post(ig, state)
        elif mode == "report":
            daily_analytics(ig, state)
            state["last_daily"] = now_ist().strftime("%Y-%m-%d")
            weekly(ig, state)
        else:
            run_normal(ig, state)
    except Exception as e:
        traceback.print_exc()
        tg_text(f"❌ <b>Instagram agent FAILED</b> ({esc(mode)}): {esc(str(e)[:800])}")
        raise
    finally:
        if state_hash(state) != before:
            save_state(state)


if __name__ == "__main__":
    sys.exit(main())
