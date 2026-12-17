"""
Instagram ki official API (Instagram API with Instagram Login) - graph.instagram.com
Sirf Business/Creator (professional) account ke saath chalti hai.
"""
import time
from urllib.parse import parse_qsl

import requests

import config
from store import log


class IGError(Exception):
    def __init__(self, msg, code=None, data=None):
        super().__init__(msg)
        self.code = code
        self.data = data or {}


class IG:
    def __init__(self, token=None):
        self.token = token or config.IG_ACCESS_TOKEN
        if not self.token:
            raise IGError("IG_ACCESS_TOKEN set nahi hai")
        self.base = f"https://{config.IG_GRAPH_HOST}/{config.IG_API_VERSION}"
        self._me = None

    # ---------- low level ----------
    def _req(self, method, path, params=None, tries=3):
        url = path if path.startswith("http") else f"{self.base}/{path.lstrip('/')}"
        params = dict(params or {})
        if "?" in url:  # paging "next" URL: uski query params alag karo
            url, q = url.split("?", 1)
            params = {**dict(parse_qsl(q)), **params}
        params["access_token"] = self.token
        last = None
        for i in range(tries):
            try:
                r = requests.request(method, url, params=params if method == "GET" else None,
                                     data=params if method != "GET" else None, timeout=60)
            except requests.RequestException as e:
                last = IGError(f"network: {e}")
                time.sleep(3 * (i + 1))
                continue
            try:
                j = r.json()
            except ValueError:
                j = {}
            if r.ok and "error" not in j:
                return j
            err = j.get("error", {}) if isinstance(j, dict) else {}
            last = IGError(f"{err.get('message') or r.text[:300]}", err.get("code"), err)
            # 5xx / rate-limit pe dobara try, baaki pe turant fail
            if r.status_code >= 500 or err.get("is_transient") or err.get("code") in (1, 2, 4, 17, 32, 613):
                time.sleep(5 * (i + 1))
                continue
            break
        raise last

    def get(self, path, **params):
        return self._req("GET", path, params)

    def post(self, path, **params):
        return self._req("POST", path, params)

    # ---------- account ----------
    def me(self, refresh=False):
        if self._me is None or refresh:
            j = self.get("me", fields="user_id,username,name,account_type,followers_count,follows_count,media_count")
            j["ig_id"] = j.get("user_id") or j.get("id")
            self._me = j
        return self._me

    @property
    def uid(self):
        return self.me()["ig_id"]

    def publishing_quota(self):
        try:
            j = self.get(f"{self.uid}/content_publishing_limit", fields="quota_usage,config")
            d = (j.get("data") or [{}])[0]
            return d.get("quota_usage", 0), (d.get("config") or {}).get("quota_total", 100)
        except IGError as e:
            log("quota check fail:", e)
            return 0, 100

    # ---------- publishing ----------
    def _wait(self, container_id, timeout=600):
        t0 = time.time()
        status = None
        while time.time() - t0 < timeout:
            j = self.get(container_id, fields="status_code,status")
            status = j.get("status_code")
            if status == "FINISHED":
                return
            if status in ("ERROR", "EXPIRED"):
                raise IGError(f"Container {status}: {j.get('status')}")
            time.sleep(8)
        raise IGError(f"Container processing timeout (last status {status})")

    def _publish(self, container_id):
        for i in range(4):
            try:
                return self.post(f"{self.uid}/media_publish", creation_id=container_id)["id"]
            except IGError as e:
                # "media not ready" kabhi-kabhi FINISHED ke baad bhi aata hai
                if i < 3 and ("not ready" in str(e).lower() or e.code == 9007):
                    time.sleep(15)
                    continue
                raise

    def publish_reel(self, video_url, caption, thumb_offset_ms=400, cover_url=None):
        params = dict(media_type="REELS", video_url=video_url, caption=caption,
                      share_to_feed="true", thumb_offset=str(thumb_offset_ms))
        if cover_url:
            params["cover_url"] = cover_url
        c = self.post(f"{self.uid}/media", **params)["id"]
        self._wait(c)
        return self._publish(c)

    def publish_carousel(self, image_urls, caption):
        children = []
        for u in image_urls[:10]:
            children.append(self.post(f"{self.uid}/media", image_url=u, is_carousel_item="true")["id"])
        for c in children:
            self._wait(c, timeout=180)
        c = self.post(f"{self.uid}/media", media_type="CAROUSEL", children=",".join(children), caption=caption)["id"]
        self._wait(c, timeout=180)
        return self._publish(c)

    def media_info(self, media_id):
        return self.get(media_id, fields="id,permalink,timestamp,media_type,media_product_type")

    # ---------- reading ----------
    def recent_media(self, limit=60):
        out, url, params = [], f"{self.uid}/media", dict(
            fields="id,caption,media_type,media_product_type,timestamp,permalink,like_count,comments_count",
            limit=min(limit, 50))
        while url and len(out) < limit:
            j = self.get(url, **params)
            out += j.get("data", [])
            url = (j.get("paging") or {}).get("next")
            params = {}
        return out[:limit]

    def media_insights(self, media_id, metrics):
        j = self.get(f"{media_id}/insights", metric=",".join(metrics))
        res = {}
        for d in j.get("data", []):
            vals = d.get("values") or [{}]
            v = vals[0].get("value") if vals else None
            if v is None and "total_value" in d:
                v = d["total_value"].get("value")
            res[d["name"]] = v
        return res

    def user_insights(self, metric, **params):
        return self.get(f"{self.uid}/insights", metric=metric, **params)

    def comments(self, media_id):
        j = self.get(f"{media_id}/comments", fields="id,text,username,timestamp,replies{username}", limit=50)
        return j.get("data", [])

    def reply_comment(self, comment_id, message):
        return self.post(f"{comment_id}/replies", message=message)

    # ---------- token ----------
    def refresh_token(self):
        j = self._req("GET", f"https://{config.IG_GRAPH_HOST}/refresh_access_token",
                      {"grant_type": "ig_refresh_token"})
        return j.get("access_token"), j.get("expires_in")
