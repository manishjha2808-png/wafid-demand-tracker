"""
Account aur har post ka data (insights) ikattha karna, best posting time nikalna, reports.
"""
import random
import statistics
import time
from datetime import datetime, timedelta

import config
from ig_api import IGError
from store import log, now_ist

REEL_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions",
                "ig_reels_avg_watch_time", "ig_reels_video_view_total_time", "follows", "profile_visits"]
FEED_METRICS = ["views", "reach", "likes", "comments", "shares", "saved", "total_interactions",
                "follows", "profile_visits"]

# Jab tak apna data na ho, India ke audience ke liye aam taur pe achhe ghante (IST)
PRIOR = {7: .45, 8: .55, 9: .55, 10: .5, 11: .5, 12: .65, 13: .7, 14: .55, 15: .5, 16: .55,
         17: .65, 18: .8, 19: .9, 20: 1.0, 21: 1.0, 22: .85, 23: .6}


def _parse_ts(ts):
    # Instagram format: 2026-12-17T14:30:00+0000
    return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%S%z")


def _media_insights(ig, state, m):
    kind = "reel" if m.get("media_product_type") == "REELS" else "feed"
    metrics = REEL_METRICS if kind == "reel" else FEED_METRICS
    bad = set(state.setdefault("unsupported_metrics", {}).get(kind, []))
    metrics = [x for x in metrics if x not in bad]
    try:
        return ig.media_insights(m["id"], metrics)
    except IGError:
        pass
    # ek saath fail hua -> ek-ek karke try, jo na chale use yaad rakho
    res = {}
    for x in metrics:
        try:
            res.update(ig.media_insights(m["id"], [x]))
        except IGError as e:
            if "metric" in str(e).lower() or e.code == 100:
                state["unsupported_metrics"].setdefault(kind, [])
                if x not in state["unsupported_metrics"][kind]:
                    state["unsupported_metrics"][kind].append(x)
    return res


def collect(ig, state):
    """Roz ek baar: followers, account insights, har post ke metrics, online followers."""
    me = ig.me(refresh=True)
    state["username"] = me.get("username")
    today = now_ist().strftime("%Y-%m-%d")
    snap = {"date": today, "followers": me.get("followers_count"), "media_count": me.get("media_count")}

    # account level (pichhle 1 din)
    until = int(time.time())
    since = until - 86400
    for metric in ["reach", "views", "accounts_engaged", "profile_views", "total_interactions",
                   "follows_and_unfollows", "website_clicks"]:
        try:
            j = ig.user_insights(metric, period="day", metric_type="total_value", since=since, until=until)
            for d in j.get("data", []):
                tv = d.get("total_value") or {}
                if "breakdowns" in tv and tv["breakdowns"]:
                    for b in tv["breakdowns"][0].get("results", []):
                        snap[f"{metric}_{'_'.join(b.get('dimension_values', []))}".lower()] = b.get("value")
                snap[metric] = tv.get("value")
        except IGError as e:
            log(f"account metric {metric} nahi mila:", e)

    daily = state.setdefault("account_daily", [])
    daily[:] = [d for d in daily if d.get("date") != today] + [snap]
    del daily[:-400]

    # followers kab online hote hain (lifetime, hourly)
    try:
        j = ig.user_insights("online_followers", period="lifetime")
        vals = (j.get("data") or [{}])[0].get("values") or []
        agg = {}
        for v in vals:
            for h, c in (v.get("value") or {}).items():
                ist_h = int((int(h) - config.ONLINE_FOLLOWERS_TZ_OFFSET + 5.5) // 1) % 24
                agg.setdefault(ist_h, []).append(c)
        if agg:
            state["online_followers"] = {str(h): statistics.mean(c) for h, c in agg.items()}
    except IGError as e:
        log("online_followers nahi mila (100+ followers chahiye ho sakte hain):", e)

    # posts ke metrics (60 din tak ke)
    mm = state.setdefault("media_metrics", {})
    try:
        media = ig.recent_media(limit=60)
    except IGError as e:
        log("media list fail:", e)
        media = []
    cutoff = datetime.now(config.IST) - timedelta(days=60)
    for m in media:
        ts = _parse_ts(m["timestamp"])
        if ts < cutoff:
            continue
        rec = mm.get(m["id"], {})
        age_h = (datetime.now(config.IST) - ts).total_seconds() / 3600
        # naye posts roz update, 14 din se purane hafte mein ek baar
        if rec.get("fetched_at") and age_h > 24 * 14 and \
                (time.time() - rec["fetched_at"]) < 6 * 86400:
            continue
        ins = _media_insights(ig, state, m)
        rec.update(ins)
        rec.update({"timestamp": m["timestamp"], "media_type": m.get("media_type"),
                    "product": m.get("media_product_type"), "permalink": m.get("permalink"),
                    "caption": (m.get("caption") or "")[:200], "likes_count": m.get("like_count"),
                    "comments_count": m.get("comments_count"), "fetched_at": time.time(),
                    "age_hours": round(age_h, 1)})
        mm[m["id"]] = rec
    # bahut purane hatao
    for k in [k for k, v in mm.items() if _parse_ts(v["timestamp"]) < cutoff - timedelta(days=60)]:
        mm.pop(k)
    return snap


# ---------------------------------------------------------------------------
def _score(rec):
    """Ek post ka 'reach power' score: views (ya reach) + shares/saves ko zyada wazan."""
    base = rec.get("views") or rec.get("reach") or 0
    return base + 20 * (rec.get("shares") or 0) + 10 * (rec.get("saved") or 0) + 30 * (rec.get("follows") or 0)


def post_rows(state):
    """Agent ke posts + account ke baaki posts, metrics ke saath (naye pehle)."""
    meta = {p["media_id"]: p for p in state.get("posts", []) if p.get("media_id")}
    rows = []
    for mid, rec in state.get("media_metrics", {}).items():
        ts = _parse_ts(rec["timestamp"]).astimezone(config.IST)
        p = meta.get(mid, {})
        rows.append({
            "id": mid, "when": ts, "hour": ts.hour, "dow": ts.strftime("%a"),
            "format": p.get("format") or ("reel" if rec.get("product") == "REELS" else rec.get("media_type", "").lower()),
            "topic": p.get("topic") or rec.get("caption", "")[:60].replace("\n", " "),
            "pillar": p.get("pillar", "-"), "hook_style": p.get("hook_style", "-"),
            "by_agent": bool(p), "score": _score(rec), "age_h": rec.get("age_hours", 0), **{
                k: rec.get(k) for k in ["views", "reach", "likes", "comments", "shares", "saved",
                                        "follows", "ig_reels_avg_watch_time", "permalink"]},
        })
    rows.sort(key=lambda r: r["when"], reverse=True)
    return rows


def performance_table(state, limit=25):
    rows = post_rows(state)[:limit]
    if not rows:
        return ""
    lines = ["date hour | format | pillar | hook | views | reach | likes | cmts | shares | saves | follows | avg_watch_s | topic"]
    for r in rows:
        aw = r.get("ig_reels_avg_watch_time")
        aw = f"{aw / 1000:.1f}" if isinstance(aw, (int, float)) else "-"
        lines.append(" | ".join(str(x) for x in [
            r["when"].strftime("%m-%d %a") + f" {r['hour']:02d}h", r["format"], r["pillar"], r["hook_style"],
            r.get("views") or "-", r.get("reach") or "-", r.get("likes") or "-", r.get("comments") or "-",
            r.get("shares") or "-", r.get("saved") or "-", r.get("follows") or "-", aw, r["topic"]]))
    return "\n".join(lines)


# ---------------------------------------------------------------------------
def hour_scores(state):
    hours = config.window_hours()
    prior = {h: PRIOR.get(h, 0.4) for h in hours}

    online = {int(h): v for h, v in (state.get("online_followers") or {}).items()}
    if online:
        mx = max(online.values()) or 1
        # thoda pehle post karo taaki peak ke waqt post fresh ho aur shuru ki engagement mile
        on = {h: (online.get(h, 0) + online.get((h + 1) % 24, 0)) / (2 * mx) for h in hours}
    else:
        on = prior

    rows = [r for r in post_rows(state) if r["age_h"] >= 24]
    perf = {}
    if len(rows) >= 5:
        med = statistics.median([r["score"] for r in rows]) or 1
        by_h = {}
        for r in rows[:60]:
            by_h.setdefault(r["hour"], []).append(r["score"] / med)
        k = 2  # thode data pe zyada bharosa nahi (shrinkage)
        perf = {h: (sum(v) + k) / (len(v) + k) for h, v in by_h.items()}
    perf_n = {h: min(perf.get(h, 1.0), 3.0) / 3.0 for h in hours} if perf else prior

    w_prior, w_on, w_perf = (0.2, 0.4, 0.4) if perf else (0.4, 0.6, 0.0) if online else (1, 0, 0)
    return {h: round(w_prior * prior[h] + w_on * on[h] + w_perf * perf_n[h], 4) for h in hours}


def choose_slots(state, n, rng=random):
    scores = hour_scores(state)
    ranked = sorted(scores, key=scores.get, reverse=True)
    slots = []
    for h in ranked:
        if all(abs(h - s) >= 3 for s in slots):
            slots.append(h)
        if len(slots) == n:
            break
    explored = None
    if rng.random() < config.EXPLORE_RATE and len(ranked) > n:
        alt = [h for h in ranked[:10] if h not in slots and all(abs(h - s) >= 3 for s in slots[1:])]
        if alt:
            slots[0] = explored = rng.choice(alt)  # seekhne ke liye kabhi-kabhi naya time
    return sorted(slots), explored, scores


def choose_format(state, rng=random):
    mix = config.format_mix(state.get("format_mix"))
    total = sum(mix.values()) or 1
    x, acc = rng.random() * total, 0
    for k, v in mix.items():
        acc += v
        if x <= acc:
            return k
    return "reel"


# ---------------------------------------------------------------------------
def summary(state):
    daily = state.get("account_daily", [])
    rows = post_rows(state)
    week_ago = now_ist() - timedelta(days=7)
    wk = [r for r in rows if r["when"] >= week_ago]
    prev = [r for r in rows if week_ago - timedelta(days=7) <= r["when"] < week_ago]

    def f_at(days):
        target = (now_ist() - timedelta(days=days)).strftime("%Y-%m-%d")
        c = [d for d in daily if d["date"] <= target and d.get("followers") is not None]
        return c[-1]["followers"] if c else None

    cur = daily[-1]["followers"] if daily else None
    s = {
        "followers_now": cur,
        "followers_7d_ago": f_at(7),
        "followers_30d_ago": f_at(30),
        "posts_this_week": len(wk),
        "views_this_week": sum(r.get("views") or 0 for r in wk),
        "views_prev_week": sum(r.get("views") or 0 for r in prev),
        "shares_this_week": sum(r.get("shares") or 0 for r in wk),
        "saves_this_week": sum(r.get("saved") or 0 for r in wk),
        "best_hours_now": sorted(hour_scores(state).items(), key=lambda x: -x[1])[:4],
        "online_followers_known": bool(state.get("online_followers")),
        "account_last_days": daily[-7:],
    }
    if wk:
        b = max(wk, key=lambda r: r["score"])
        s["best_post_this_week"] = {k: b.get(k) for k in ["topic", "format", "pillar", "views", "shares", "saved", "permalink"]}
    return s


MILESTONES = [100, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 250000, 500000, 1000000]


def milestone_crossed(state):
    daily = state.get("account_daily", [])
    if len(daily) < 2:
        return None
    a, b = daily[-2].get("followers") or 0, daily[-1].get("followers") or 0
    hit = [m for m in MILESTONES if a < m <= b]
    return hit[-1] if hit else None
