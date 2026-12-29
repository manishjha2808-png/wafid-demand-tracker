"""Local models through Ollama on this computer. Optional: nothing in the books depends on it.
A model may read a bill or pick a report. It never supplies a total, a tax or a balance that is used unchecked."""
import base64
import http.client
import json
import os

HOST = ("127.0.0.1", int(os.environ.get("APEX_OLLAMA_PORT", "11434")))
BILL = {"type": "object", "required": ["docType", "supplier", "gstin", "docNo", "docDate", "items", "total"], "properties": {
    "docType": {"type": "string", "enum": ["Invoice", "Credit note", "Debit note"]}, **{k: {"type": "string"} for k in ("supplier", "gstin", "buyerGstin", "docNo", "docDate", "pos", "po", "bankAc", "origNo")},
    "rcm": {"type": "boolean"}, "total": {"type": "number"},
    "items": {"type": "array", "items": {"type": "object", "required": ["desc", "taxable", "rate"], "properties": {"desc": {"type": "string"}, "hsn": {"type": "string"}, **{k: {"type": "number"} for k in ("qty", "taxable", "rate", "igst", "cgst", "sgst", "cess")}}}}}}


class NoModel(RuntimeError):
    pass


def _call(method, path, body=None, timeout=4):
    c = http.client.HTTPConnection(*HOST, timeout=timeout)
    try:
        c.request(method, path, json.dumps(body) if body else None, {"Content-Type": "application/json"})
        r = c.getresponse()
        d = r.read()
        if r.status != 200:
            raise NoModel(f"The local model answered with an error ({r.status}).")
        return json.loads(d)
    except (OSError, http.client.HTTPException, ValueError) as e:
        raise NoModel("Ollama is not running on this computer.") from e
    finally:
        c.close()


def models():
    try:
        return [{"name": m["name"], "size": m.get("size", 0)} for m in _call("GET", "/api/tags").get("models", [])]
    except NoModel:
        return None


def ask(model, prompt, schema, images=None, timeout=240):
    if not model:
        raise NoModel("No local model is chosen. Pick one in Settings.")
    m = {"role": "user", "content": prompt}
    if images:
        m["images"] = [base64.b64encode(i).decode() for i in images]
    r = _call("POST", "/api/chat", {"model": model, "messages": [m], "stream": False, "format": schema, "options": {"temperature": 0, "num_ctx": 8192}}, timeout)
    try:
        return json.loads(r["message"]["content"])
    except (KeyError, ValueError) as e:
        raise NoModel("The local model did not return a usable answer.") from e


def read_bill(model, text, rules):
    return ask(model, rules + "\n\nDocument text:\n<<<\n" + text[:12000] + "\n>>>", BILL)


def pick_report(model, question, names):
    s = {"type": "object", "required": ["report"], "properties": {"report": {"type": "string", "enum": [*names, "none"]}}}
    return ask(model, "Choose the one report that answers the question. Answer none if no report fits.\nReports: " + "; ".join(names) + "\nQuestion: " + question[:500], s, timeout=90).get("report")


def memory_gb():
    try:
        if os.name == "nt":
            import ctypes

            class M(ctypes.Structure):
                _fields_ = [("n", ctypes.c_ulong), ("load", ctypes.c_ulong), *[(k, ctypes.c_ulonglong) for k in ("total", "a", "b", "c", "d", "e", "f")]]
            m = M()
            m.n = ctypes.sizeof(M)
            ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m))
            return round(m.total / 2 ** 30)
        return round(os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES") / 2 ** 30)
    except (OSError, ValueError, AttributeError):
        return None
