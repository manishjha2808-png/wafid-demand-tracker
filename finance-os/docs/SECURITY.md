# Security

**At rest.** A random 256-bit key encrypts every event and document with AES-GCM. That key is stored only wrapped: once per user with a key derived from the password (scrypt), and once with the recovery code. Losing both means losing the books.

**Not encrypted:** file sizes and times, the activity log, user names, and folder names. Exports you save and files in your Downloads folder are ordinary readable files.

**In use.** Keys and books are in memory only while someone is signed in. Thirty idle minutes sign you out. Five wrong passwords lock the login for a while. A second factor (authenticator app) is optional.

**Local web surface.** The backend listens on 127.0.0.1 only. It checks the Host header, needs a same-site session cookie and a custom header on writes, and serves a strict content policy.

**Outbound network.** A guard inside the Python process refuses every connection that is not to this computer. With "Allow checks of official websites" on, it permits the listed official sites, only when you press Check. Each attempt is written to the activity log. The guard covers APEX's own process. It cannot control other programs: Ollama, WebView2 and Chrome have their own update checks, which you can block in Windows Firewall.

**Extension.** It holds no permanent access to any website. It acts on a page only when you click, and has no message type for passwords, cookies or codes. Only its fixed ID may call the helper, and the helper talks only to APEX.

**Filling a portal form.** The extension receives a form's figures only after someone signs them off and then presses Send in APEX. They stay in memory for two hours, are offered only on that portal's address, and are withdrawn when APEX locks. On the page it stops if the GSTIN, CIN, PAN, month or year shown is different, lists each box with its old and new value, and asks again before writing. It reads every box back. A box that cannot be matched to exactly one place is left alone. Password, OTP, CAPTCHA, PIN, Aadhaar and signature boxes are refused, and the only page button it can press is one that says Save, after you click its name. Submitting, signing and paying have no code. Filling was tested on stand-in pages, not on the live portals, which need a real login.

**Models.** Text in a bill is treated as data. A model's reading is compared with the rule-based reading, and a difference blocks easy approval. It cannot post anything.

**Limits.** Someone with your Windows login while APEX is open can see what you see. Malware on the computer can too. Keep a backup on a drive that is not always plugged in, and use Settings, Backup, Test to prove it opens. No outside firm has tested this program.
