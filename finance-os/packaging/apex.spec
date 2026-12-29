# PyInstaller recipe: two small programs sharing one folder. apex-backend is the local server, apex-connect is what Chrome starts.
# Build from finance-os/:  pyinstaller packaging/apex.spec --noconfirm --distpath desktop/src-tauri/resources
import os
from PyInstaller.utils.hooks import collect_all
root = os.path.abspath(os.path.join(SPECPATH, ".."))
datas = [(os.path.join(root, "engine"), "engine"), (os.path.join(root, "frontend", "dist"), "frontend/dist")]
bins, hidden = [], ["uvicorn.loops.asyncio", "uvicorn.protocols.http.h11_impl", "uvicorn.lifespan.on"]
if os.environ.get("APEX_TESSERACT_DIR"):
    datas.append((os.environ["APEX_TESSERACT_DIR"], "tesseract"))
for m in ("py_mini_racer", "pypdfium2", "pypdfium2_raw"):
    d, b, h = collect_all(m)
    datas += d; bins += b; hidden += h
opt = dict(pathex=[os.path.join(root, "backend")], binaries=bins, datas=datas, hiddenimports=hidden, excludes=["tkinter", "pytest", "matplotlib", "numpy", "IPython"])
a = Analysis([os.path.join(SPECPATH, "start.py")], **opt)
z = PYZ(a.pure)
one = EXE(z, a.scripts, [], exclude_binaries=True, name="apex-backend", console=True, upx=False)
two = EXE(z, a.scripts, [], exclude_binaries=True, name="apex-connect", console=True, upx=False)
COLLECT(one, two, a.binaries, a.datas, name="backend", upx=False)
