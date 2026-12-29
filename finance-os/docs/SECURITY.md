# Security

**At rest.** A random 256-bit key encrypts every event and document with AES-GCM. That key is stored only wrapped: once per user with a key derived from the password (scrypt), and once with the recovery code. Losing both means losing the books.

**Not encrypted:** file sizes and times, the activity log, user names, and folder names. Exports you save and files in your Downloads folder are ordinary readable files.

**In use.** Keys and books are in memory only while someone is signed in. Thirty idle minutes sign you out. Five wrong passwords lock the login for a while. A second factor (authenticator app) is optional.

**Local web surface.** The backend listens on 127.0.0.1 only. It checks the Host header, needs a same-site session cookie and a custom header on writes, and serves a strict content policy.

**Outbound network.** A guard inside the Python process refuses every connection that is not to this computer. With "Allow checks of official websites" on, it permits the listed official sites, only when you press Check. Each attempt is written to the activity log. The guard covers APEX's own process. It cannot control other programs: Ollama, WebView2 and Chrome have their own update checks, which you can block in Windows Firewall.

**Extension.** It holds no permanent access to any website. It reads a page's tables only when you click, skips form fields, and has no message type for passwords, cookies or codes. Only its fixed ID may call the helper, and the helper talks only to APEX.

**Models.** Text in a bill is treated as data. A model's reading is compared with the rule-based reading, and a difference blocks easy approval. It cannot post anything.

**Limits.** Someone with your Windows login while APEX is open can see what you see. Malware on the computer can too. Keep a backup on a drive that is not always plugged in, and use Settings, Backup, Test to prove it opens. No outside firm has tested this program.
