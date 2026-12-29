# APEX

Offline-first accounting for Indian businesses: books, bills, bank and GST reconciliation, income tax, audit papers and group accounts, on your own computer.

- **Local.** Books and documents stay in one encrypted folder, `PROJECT_APEX`. There is no cloud service, telemetry, account or subscription.
- **Figures come from a tested calculation engine.** An optional local model may read a bill a second time or pick a report. It never supplies a figure.
- **People approve.** Software drafts entries and a person posts them. Posted entries and filed returns are never edited, only reversed or corrected with a trail.

## Install on Windows 10 or 11

1. Run `APEX_0.1.0_x64-setup.exe`. It needs no administrator rights. Everything it needs is inside, including WebView2 and Tesseract.
2. The installer is not code-signed, so Windows SmartScreen warns about it. Compare its SHA-256 with `SHA256.txt`, then choose More info, Run anyway.
3. Open APEX, choose a password, and **write down the recovery code**. Without the password or that code nobody can open the books.
4. Open the sample company first. It has made-up figures and planted mistakes.

The installer is built by [the Windows workflow](../.github/workflows/apex-windows.yml): open its latest run and download `APEX-Windows-installer`. The same run installs, uses and uninstalls it on Windows Server 2022 and Windows Server 2025. Server 2025 is the same build as Windows 11 24H2. Server 2022 is the closest to Windows 10 that GitHub offers; it is not Windows 10 itself.

Guide in Hinglish: [docs/USER_GUIDE.md](docs/USER_GUIDE.md).

## What is not here yet

| Area | State |
|---|---|
| Filling portal forms | Built in the extension, after two confirmations. Tested on stand-in pages only, never on a live portal. A person signs in and submits. |
| Direct API filing, live bank and ERP connections | Not built. They need GSP, bank or vendor credentials. Files are imported instead, by hand or through the extension. |
| GSTR-6, 7, 8; e-invoice and e-way bill generation | Not built. |
| GSTR-1 and GSTR-3B files | Prepared from the books as JSON. Not yet validated in the GSTN offline tool. |
| Payroll, other countries' taxes, mobile apps, industry modules, screens in other languages | Not built. |
| ISO 27001, SOC 2 | No certification. Security has been tested only by the tests in this repository. |
| Reading bills | Tested on made-up bills only: 60 tilted, blurred scans gave 49 fully right, 11 flagged for a person, none wrong without a warning. Real bills vary more, so review every reading. |
| Rules marked "confirm" on the Rules page | A professional should check these against the official text before relying on them. |

## Develop

```sh
pip install -r backend/requirements.txt pytest pytest-timeout pytest-xdist httpx
cd frontend && npm ci && npx vite build && cd ..
cd backend && python -m apex serve            # then open http://127.0.0.1:17817
```

Tests:

```sh
node --test test/engine.test.cjs              # calculations; numbers match the 15 acceptance criteria
cd backend && python -m pytest tests -n 4     # encryption, roles, OCR, backup, network guard, crash recovery
e2e/all.sh shots                              # every screen, in a browser (set APEX_PYTHON if needed)
node e2e/extension.cjs shots                  # APEX CONNECT against a stand-in portal
```

Package: `pyinstaller packaging/apex.spec --noconfirm --distpath desktop/src-tauri/resources`, then `cd desktop && npm ci && npx tauri build`.

More: [architecture](docs/ARCHITECTURE.md), [security](docs/SECURITY.md), [licences and running cost](docs/LICENCES.md).
