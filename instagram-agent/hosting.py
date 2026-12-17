"""
Instagram API ko video/image ka public URL chahiye. Cloudinary (free plan) pe upload karke URL dete hain,
post hone ke baad file delete kar dete hain.
"""
import hashlib
import time

import requests

import config
from store import log


def _sign(params):
    s = "&".join(f"{k}={params[k]}" for k in sorted(params))
    return hashlib.sha1((s + config.CLOUDINARY_API_SECRET).encode()).hexdigest()


def enabled():
    return all([config.CLOUDINARY_CLOUD_NAME, config.CLOUDINARY_API_KEY, config.CLOUDINARY_API_SECRET])


def upload(path, resource_type):
    """resource_type: 'video' ya 'image'. Return (public_url, public_id)."""
    if not enabled():
        raise RuntimeError("Cloudinary secrets set nahi hain (CLOUDINARY_CLOUD_NAME / API_KEY / API_SECRET)")
    params = {"timestamp": int(time.time()), "folder": "ig-agent"}
    params["signature"] = _sign(params)
    params["api_key"] = config.CLOUDINARY_API_KEY
    url = f"https://api.cloudinary.com/v1_1/{config.CLOUDINARY_CLOUD_NAME}/{resource_type}/upload"
    for i in range(3):
        try:
            with open(path, "rb") as f:
                r = requests.post(url, data=params, files={"file": f}, timeout=300)
            r.raise_for_status()
            j = r.json()
            return j["secure_url"], j["public_id"]
        except Exception as e:
            log("Cloudinary upload retry:", e)
            time.sleep(5 * (i + 1))
    raise RuntimeError("Cloudinary upload fail")


def delete(public_id, resource_type):
    try:
        params = {"public_id": public_id, "timestamp": int(time.time())}
        params["signature"] = _sign(params)
        params["api_key"] = config.CLOUDINARY_API_KEY
        requests.post(f"https://api.cloudinary.com/v1_1/{config.CLOUDINARY_CLOUD_NAME}/{resource_type}/destroy",
                      data=params, timeout=60)
    except Exception as e:
        log("Cloudinary delete fail (koi baat nahi):", e)
