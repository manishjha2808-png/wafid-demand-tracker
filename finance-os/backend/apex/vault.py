"""Keys. One random data key encrypts everything; each password (and the recovery code) only unwraps that key.
The data key is never written to disk in the clear, so a copied folder is unreadable without a password."""
import base64
import hashlib
import hmac
import os
import secrets
import struct
import time

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

SCRYPT = dict(n=2 ** 15, r=8, p=1, maxmem=128 * 1024 * 1024, dklen=32)


def _kek(password, salt):
    return hashlib.scrypt(password.encode("utf-8"), salt=salt, **SCRYPT)


def wrap(dek, password):
    salt, nonce = os.urandom(16), os.urandom(12)
    return salt + nonce + AESGCM(_kek(password, salt)).encrypt(nonce, dek, b"apex-key")


def unwrap(blob, password):
    """The data key, or None when the password is wrong."""
    try:
        return AESGCM(_kek(password, blob[:16])).decrypt(blob[16:28], blob[28:], b"apex-key")
    except InvalidTag:
        return None


def seal(dek, data, aad):
    nonce = os.urandom(12)
    return nonce + AESGCM(dek).encrypt(nonce, data, aad.encode())


def unseal(dek, blob, aad):
    return AESGCM(dek).decrypt(blob[:12], blob[12:], aad.encode())


def recovery_code():
    s = base64.b32encode(secrets.token_bytes(20)).decode()
    return "-".join(s[i:i + 4] for i in range(0, 32, 4))


def norm_code(s):
    return "".join(c for c in s.upper() if c.isalnum())


def check_password(p):
    if len(p) < 10:
        return "Use at least 10 characters."
    if p.lower() in {"password123", "1234567890", "qwertyuiop", "admin12345"} or len(set(p)) < 5:
        return "That password is too easy to guess."
    return ""


# ---------- second factor: RFC 6238 codes from any authenticator app, checked offline ----------
def totp_secret():
    return base64.b32encode(secrets.token_bytes(20)).decode()


def totp(secret, t=None, step=0):
    c = struct.pack(">Q", int((time.time() if t is None else t) // 30) + step)
    h = hmac.new(base64.b32decode(secret), c, hashlib.sha1).digest()
    o = h[-1] & 15
    return "%06d" % ((struct.unpack(">I", h[o:o + 4])[0] & 0x7FFFFFFF) % 1000000)


def totp_ok(secret, code, t=None):
    code = "".join(c for c in str(code) if c.isdigit())
    return any(hmac.compare_digest(totp(secret, t, s), code) for s in (-1, 0, 1))
