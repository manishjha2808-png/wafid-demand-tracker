"""
Agent ka dimaag: Claude se content ideas, script, caption, comment replies aur weekly strategy.
"""
import json

import anthropic

import config

_client = None

# Instagram ke public taur pe bataye gaye ranking signals (Adam Mosseri / Creators account):
# watch time, sends/shares per reach, likes per reach, saves; original content ko boost;
# pehle 3 second ka hook; reposted/watermarked content ko kam reach.
SYSTEM = f"""Tum ek expert Instagram growth strategist aur scriptwriter ho jo ek real account ke liye roz content banata hai.

ACCOUNT
- Niche: {config.NICHE}
- Audience: {config.AUDIENCE}
- Bhasha: {config.LANGUAGE}
- Tone: {config.TONE}
{('- Account ke apne niyam: ' + config.EXTRA_RULES) if config.EXTRA_RULES else ''}

INSTAGRAM ALGORITHM KYA INAAM DETA HAI (isi hisaab se likho)
1. Pehle 1-2 second ka HOOK: scroll rokne wali line (curiosity, galti, number, "ye mat karna"). Hook mein seedha fayda ya dar.
2. Watch time / retention: har slide chhoti, tez, agli slide dekhne ki wajah ho. Filler nahi.
3. Shares/sends sabse bada signal hai non-followers tak pahunchne ka: content aisa ho jo log dost ko bhejein ("ye us dost ko bhejo jo ...").
4. Saves: practical checklist, steps, numbers jo baad mein kaam aayein.
5. Comments: ek seedha sawaal ya "comment mein X likho" jo naturally jawaab maange.
6. Original content: kisi aur ka copy nahi, apni value.
7. Caption: pehli line bhi hook ho; keywords daalo (Instagram search caption padhta hai); 3-5 relevant hashtags kaafi hain.

SACHCHAI KE NIYAM (bahut zaroori)
- Sirf wahi facts likho jin par tum pakka ho. Fees, dates, rules, kanoon jaisi baatein agar pakki na hon to number mat do, "official site pe check karein" bolo.
- Fake promise nahi ("100% visa guarantee", "ghar baithe lakhon"), clickbait jo jhooth ho nahi. Misleading content se account ki reach aur bharosa dono girte hain.
- Kisi asli insaan/brand ka naam lekar jhoothi baat nahi. Nafrat, dar phailana ya medical/legal/financial galat salah nahi.
"""


def client():
    global _client
    if _client is None:
        _client = anthropic.Anthropic()
    return _client


def _call(messages, schema=None, max_tokens=16000, tools=None, system=SYSTEM, effort=None):
    """Claude ko call karta hai. Refusal aane par server-side fallback model try hota hai."""
    kwargs = dict(
        model=config.CLAUDE_MODEL,
        max_tokens=max_tokens,
        system=system,
        messages=messages,
        thinking={"type": "adaptive"},
        output_config={"effort": effort or config.CLAUDE_EFFORT},
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
    )
    if schema:
        kwargs["output_config"]["format"] = {"type": "json_schema", "schema": schema}
    if tools:
        kwargs["tools"] = tools
    try:
        with client().beta.messages.stream(**kwargs) as stream:
            resp = stream.get_final_message()
    except anthropic.BadRequestError as e:
        # agar account pe fallback beta allowed na ho to bina uske dobara
        if "fallback" not in str(e).lower():
            raise
        kwargs.pop("betas"), kwargs.pop("fallbacks")
        with client().messages.stream(**kwargs) as stream:
            resp = stream.get_final_message()
    if resp.stop_reason == "refusal":
        raise RuntimeError(f"Claude ne mana kiya: {getattr(resp.stop_details, 'explanation', '')}")
    if resp.stop_reason == "max_tokens":
        raise RuntimeError("Claude ka jawaab max_tokens pe kat gaya")
    return resp


def _text(resp):
    return "".join(b.text for b in resp.content if b.type == "text")


def _json(resp):
    return json.loads(_text(resp))


# ---------------------------------------------------------------------------
def research_trends(recent_topics):
    """Web search se is hafte ke trending topics / news / sawaal dhundhta hai."""
    today = config_date()
    prompt = (f"Aaj {today} hai. Mere Instagram niche ke liye India mein abhi kya trending hai, "
              f"web search karke pata karo: taaza news/rule changes, aane wali dates/tyohaar, "
              f"log kya sawaal pooch rahe hain. Niche: {config.NICHE}.\n"
              f"Ye topics hum haal hi mein cover kar chuke hain: {', '.join(recent_topics[-15:]) or 'koi nahi'}.\n"
              f"Jawaab: 5-8 chhote bullet points, har ek mein ek content idea + source ka naam. "
              f"Sirf pakki, haal ki baatein. Agar kuch khaas na mile to evergreen ideas do.")
    messages = [{"role": "user", "content": prompt}]
    tools = [{"type": "web_search_20260318", "name": "web_search", "max_uses": 5,
              "user_location": {"type": "approximate", "country": "IN"}}]
    resp = None
    for _ in range(4):  # pause_turn aaye to aage chalao
        resp = _call(messages, tools=tools, effort="medium")
        if resp.stop_reason != "pause_turn":
            break
        messages.append({"role": "assistant", "content": resp.content})
    return _text(resp).strip()


def config_date():
    from store import now_ist
    return now_ist().strftime("%A, %d %B %Y")


POST_SCHEMA = {
    "type": "object",
    "properties": {
        "topic": {"type": "string", "description": "chhota topic naam (repeat check ke liye)"},
        "pillar": {"type": "string", "description": "content pillar/category"},
        "hook_style": {"type": "string", "description": "hook ka type: question / mistake / number / story / myth / secret"},
        "slides": {
            "type": "array",
            "description": "Pehli slide = HOOK. Aakhri slide = CTA. Reel ke liye 4-7, carousel ke liye 5-9 slides.",
            "items": {
                "type": "object",
                "properties": {
                    "text": {"type": "string", "description": "screen pe text, max ~16 shabd, emoji nahi"},
                    "voiceover": {"type": "string", "description": "is slide pe bola jaane wala vaakya (natural, bolchaal)"},
                },
                "required": ["text", "voiceover"],
                "additionalProperties": False,
            },
        },
        "caption": {"type": "string", "description": "pehli line hook, phir value, keywords, CTA. Hashtags NAHI (wo alag)."},
        "hashtags": {"type": "array", "items": {"type": "string"}, "description": "3-5 relevant hashtags bina # ke"},
        "background_query": {"type": "string", "description": "stock video search ke liye 2-4 English shabd (jaise 'dubai skyline night')"},
        "color_theme": {"type": "string", "enum": ["midnight", "sunset", "ocean", "forest", "royal", "fire", "mono"]},
        "why_it_will_work": {"type": "string", "description": "1-2 line: is post se reach/followers kyun aayenge"},
    },
    "required": ["topic", "pillar", "hook_style", "slides", "caption", "hashtags",
                 "background_query", "color_theme", "why_it_will_work"],
    "additionalProperties": False,
}


def plan_post(fmt, state, trend_notes=""):
    from analytics import performance_table  # circular import se bachne ke liye
    strategy = state.get("strategy", {})
    posts = state.get("posts", [])
    recent = [p.get("topic", "") for p in posts[-30:]]
    table = performance_table(state, limit=25)
    handle = state.get("username") and "@" + state["username"]
    prompt = f"""Aaj {config_date()} hai. Aaj ke liye ek {'REEL (vertical video, 9:16)' if fmt == 'reel' else 'CAROUSEL (swipe wali image post)'} banao.

ACCOUNT HANDLE: {config.BRAND_HANDLE or handle or '(not set)'}

CURRENT STRATEGY (pichhle hafte ke analysis se):
{json.dumps(strategy, ensure_ascii=False, indent=1) if strategy else 'Abhi koi data nahi - alag-alag pillars aur hook styles try karo taaki seekh sakein.'}

PICHHLE POSTS KA PERFORMANCE (naye pehle; views/reach/shares/saves/follows):
{table or 'Abhi koi post data nahi.'}

HAAL HI KE TOPICS (inhe repeat mat karo, angle alag ho to chalega):
{', '.join(recent) or 'koi nahi'}

TRENDING / TAAZA (web research):
{trend_notes or 'available nahi'}

ZAROORI:
- Jo pichhle posts mein sabse achha chala (khaas kar shares/saves/views), uska pattern use karo, par copy nahi.
- {'Reel: total 12-30 second. Har slide ka voiceover 1 chhota vaakya.' if fmt == 'reel' else 'Carousel: har slide ek point, pehli slide pe bada hook, beech mein value, aakhri pe save/share/follow CTA.'}
- Aakhri slide CTA: follow + share/save karne ki wajah.
- Caption mein ek sawaal daalo jisse comments aayein.
"""
    resp = _call([{"role": "user", "content": prompt}], schema=POST_SCHEMA)
    plan = _json(resp)
    plan["format"] = fmt
    plan["hashtags"] = [h.lstrip("#").replace(" ", "") for h in plan.get("hashtags", []) if h.strip()][:5]
    return plan


REPLY_SCHEMA = {
    "type": "object",
    "properties": {
        "replies": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "comment_id": {"type": "string"},
                    "action": {"type": "string", "enum": ["reply", "skip"]},
                    "reply": {"type": "string"},
                },
                "required": ["comment_id", "action", "reply"],
                "additionalProperties": False,
            },
        }
    },
    "required": ["replies"],
    "additionalProperties": False,
}


def draft_replies(items):
    """items: [{comment_id, username, text, post_topic}] -> {comment_id: reply}"""
    prompt = ("Ye hamare Instagram posts pe aaye naye comments hain. Har comment ke liye chhota, "
              "insaani, garamjoshi bhara reply likho (1-2 line, comment ki bhasha mein). Jahan ho sake "
              "ek follow-up sawaal poochho taaki baat aage badhe. Spam, gaali, link, scam, "
              "political/religious bahas, ya jahan galat jaankari dene ka khatra ho, wahan action='skip'. "
              "Kisi personal madad (paise, document, number) ka vaada mat karo. Galat fact mat do.\n\n"
              + json.dumps(items, ensure_ascii=False, indent=1))
    resp = _call([{"role": "user", "content": prompt}], schema=REPLY_SCHEMA, effort="low", max_tokens=8000)
    out = {}
    for r in _json(resp).get("replies", []):
        if r["action"] == "reply" and r["reply"].strip():
            out[r["comment_id"]] = r["reply"].strip()[:300]
    return out


REVIEW_SCHEMA = {
    "type": "object",
    "properties": {
        "report": {"type": "string", "description": "User ke liye Hinglish report (Telegram), 15-30 lines, numbers ke saath"},
        "strategy": {
            "type": "object",
            "properties": {
                "winning_pillars": {"type": "array", "items": {"type": "string"}},
                "avoid": {"type": "array", "items": {"type": "string"}},
                "best_hook_styles": {"type": "array", "items": {"type": "string"}},
                "ideal_reel_length_sec": {"type": "integer"},
                "content_rules": {"type": "array", "items": {"type": "string"}, "description": "agle hafte ke liye seekhe hue niyam"},
                "experiments": {"type": "array", "items": {"type": "string"}, "description": "is hafte try karne wali 2-3 nayi cheezein"},
            },
            "required": ["winning_pillars", "avoid", "best_hook_styles", "ideal_reel_length_sec",
                         "content_rules", "experiments"],
            "additionalProperties": False,
        },
        "format_mix": {"type": "string", "description": "jaise 'reel:70,carousel:30' - data ke hisaab se"},
        "monetization": {"type": "string", "description": "is size/stage pe paise kamane ke 3-5 practical agle kadam (Hinglish)"},
        "manual_todo": {"type": "array", "items": {"type": "string"},
                        "description": "wo kaam jo sirf user khud kar sakta hai (face wala video, collab, bio, trending audio)"},
    },
    "required": ["report", "strategy", "format_mix", "monetization", "manual_todo"],
    "additionalProperties": False,
}


def weekly_review(state, summary):
    from analytics import performance_table
    prompt = f"""Hamare Instagram account ka weekly analysis karo aur agle hafte ki strategy banao.

ACCOUNT SUMMARY:
{json.dumps(summary, ensure_ascii=False, indent=1)}

POSTS PERFORMANCE (naye pehle):
{performance_table(state, limit=40)}

PURANI STRATEGY:
{json.dumps(state.get('strategy', {}), ensure_ascii=False, indent=1)}

Data ko dhyan se dekho: kaunse pillars/hook styles/format/time pe shares, saves, views aur follows zyada aaye.
Kam data ho to saaf bolo ki abhi pakka nateeja nahi nikal sakte, aur experiments suggest karo.
Monetization ke liye wahi bolo jo is follower count pe sach mein mumkin hai (affiliate, brand collab, digital product,
Instagram ke apne features - eligibility Professional Dashboard mein check karne ko bolo). Jhoothe vaade nahi."""
    resp = _call([{"role": "user", "content": prompt}], schema=REVIEW_SCHEMA)
    return _json(resp)
