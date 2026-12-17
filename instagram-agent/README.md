# Instagram Growth Agent – roz apne aap content, best time pe post, analysis aur Telegram reports

Ye agent har ghante GitHub Actions pe chalta hai (bilkul aapke WAFID tracker jaisa) aur ye sab khud karta hai:

| Kaam | Kaise |
|---|---|
| **Roz content banana** | Claude aapke niche ke liye topic chunta hai, scroll rokne wala hook, slide-by-slide script, caption, 3–5 hashtags likhta hai |
| **Trending topics** | Roz web search karke niche ki taaza news / rules / tyohaar / log kya pooch rahe hain, dhundhta hai |
| **Reel video banana** | 1080×1920 video: stock video (Pexels) ya chalta gradient background, bada text, Hindi AI voiceover, neeche progress bar |
| **Carousel banana** | 1080×1350 swipe wali slides |
| **Best time pe post** | Aapke followers kab online hote hain (Instagram data) + aapke purane posts kis ghante achhe chale, dono se roz ka time chunta hai. Kabhi-kabhi naya time try karta hai taaki seekhta rahe |
| **Comments ka reply** | Har 2 ghante naye comments ka insaani jaisa reply (spam/gaali skip). Comments = zyada reach |
| **Analytics** | Roz har post ke views, reach, likes, comments, shares, saves, watch time aur followers record karta hai |
| **Weekly review (Ravivaar)** | Pura data dekh ke kya chala / kya nahi, agle hafte ki strategy, reel/carousel ka mix, experiments, aur **paise kamane ke agle kadam** Telegram pe bhejta hai. Agle hafte ka content isi strategy se banta hai |
| **Milestone alerts** | 1K, 5K, 10K... followers pe Telegram alert + monetization tips |

Instagram ka algorithm jin cheezon ko inaam deta hai (pehle 1-2 second ka hook, poora dekhna / watch time, **shares** (sabse bada signal naye logon tak pahunchne ka), saves, comments, original content), agent ka prompt usi hisaab se content likhta hai.

---

## ⚠️ Pehle ye sach jaan lijiye

- **Koi bhi tool followers ya paise ki guarantee nahi de sakta.** Ye agent roz achha, consistent content daalega aur data se seekhta rahega. Lekin growth aapke niche, content ki quality aur waqt pe depend karti hai. Aam taur pe 2–3 mahine lagte hain.
- Ye **sirf Instagram ki official API** use karta hai. Follow/unfollow bot, fake likes, followers khareedna, engagement pods jaisi cheezein isme jaan-boojh ke nahi hain, kyunki unse account **ban/shadowban** hota hai aur reach girti hai.
- API se Instagram ka **trending audio** nahi lag sakta. Hafte mein 1–2 reel khud trending audio ke saath daalna bahut faayda deta hai.
- Bina chehre wale text-reels ki ek limit hoti hai. Sabse tez growth tab hoti hai jab aap kabhi-kabhi **khud camera pe** aate hain. Weekly report ka "Aapke karne ke kaam" wala hissa yahi batayega.
- Paise ke raaste (brand collab, affiliate, apna digital product, Instagram ke Gifts/Subscriptions) follower count aur eligibility pe depend karte hain. Weekly report aapke current size ke hisaab se practical kadam batayegi.

---

## Setup (ek baar, ~40 minute)

### Step 1 – Instagram ko Professional account banayein
Instagram app → **Settings → Account type and tools → Switch to professional account** → **Creator** (ya Business) chuniye.

### Step 2 – Instagram API token
1. https://developers.facebook.com pe login karke **My Apps → Create App** pe jaayein.
2. Use case mein **"Manage messaging & content on Instagram"** chuniye (Instagram API with Instagram Login), app bana lijiye.
3. App dashboard mein **Instagram → API setup with Instagram login** kholiye.
4. **Generate access tokens** mein apna Instagram account add karke login kijiye. Ye permissions allow karein:
   `instagram_business_basic`, `instagram_business_content_publish`, `instagram_business_manage_comments`, `instagram_business_manage_insights`
5. Jo **token** milega use copy kar lijiye. Ye `IG_ACCESS_TOKEN` hai (60 din chalta hai, agent khud refresh karta hai – Step 7 dekhiye).
   *App ko "Live" karne ki zaroorat nahi; apne khud ke account ke liye Development mode mein chalta hai.*

### Step 3 – Claude API key
https://console.anthropic.com → **API Keys → Create Key**. Ye `ANTHROPIC_API_KEY` hai. Billing mein thode credits daal dijiye.
Kharcha (andaazan): **$10–20 mahina** (1 post/din, trend research aur comment replies ke saath). Kam karna ho to workflow mein `TREND_RESEARCH: "false"` ya `CLAUDE_MODEL: "claude-sonnet-5-5"` kar dijiye.

### Step 4 – Cloudinary (free) – video ko public link dene ke liye
Instagram API ko video ka public URL chahiye. https://cloudinary.com pe free account banaiye. Dashboard pe **Cloud name, API Key, API Secret** dikhenge.
Agent upload karta hai, post hote hi delete kar deta hai, isliye free plan kaafi hai.

### Step 5 – Pexels (optional, free) – asli stock video background
https://www.pexels.com/api → key le lijiye. Na daalein to rangeen chalta gradient background aayega.

### Step 6 – GitHub Secrets
Repo → **Settings → Secrets and variables → Actions → New repository secret**:

| Name | Value |
|---|---|
| `IG_ACCESS_TOKEN` | Step 2 ka token |
| `ANTHROPIC_API_KEY` | Step 3 |
| `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` | Step 4 |
| `PEXELS_API_KEY` | *(optional)* Step 5 |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID` | **Pehle se hain** (WAFID tracker wale), wahi use honge |
| `GH_PAT` | *(optional, recommended)* Step 7 |

### Step 7 – Token auto-refresh (recommended)
Agent har ~5 din token refresh karta hai. Agar Instagram naya token de, use secret mein save karne ke liye:
GitHub → **Settings (profile) → Developer settings → Fine-grained tokens → Generate new token** →
Repository access: sirf `wafid-demand-tracker` → Permissions: **Secrets: Read and write** → token ko `GH_PAT` secret mein daal dijiye.
Iske bina, zaroorat padne pe Telegram pe yaad dilaya jaayega.

### Step 8 – Apna niche set karein
`.github/workflows/instagram-agent.yml` kholiye aur `NICHE`, `AUDIENCE`, `LANGUAGE`, `TONE` apne account ke hisaab se badliye. Abhi example ke liye Gulf jobs / WAFID wala niche bhara hai.
Jitna saaf niche likhenge, content utna achha banega (jaise *"UP ke students ke liye sarkari naukri ki taiyari ke tips"*).

### Step 9 – Main branch mein merge
GitHub ka schedule (har ghante) sirf **default branch (main)** pe chalta hai, isliye ye files main mein honi chahiye.

---

## Testing (Actions tab → Instagram Growth Agent → **Run workflow**)

| Mode | Kya karta hai |
|---|---|
| `test-connections` | Telegram, Instagram, Claude, Cloudinary sab sahi jude hain ya nahi, Telegram pe report |
| `preview` | Aaj ka reel/carousel banake **Telegram pe** bhejta hai, Instagram pe post **nahi** karta. Quality dekhne ke liye |
| `post-now` | Abhi turant ek post Instagram pe |
| `report` | Abhi analytics + weekly-style report |
| `normal` | Schedule wala run |

**Order:** `test-connections` → `preview` (2–3 baar, quality check) → `post-now` → phir sab apne aap.

---

## Settings (workflow file mein)
- `POSTS_PER_DAY` – 1 se 3. Shuru mein **1 achha post** 3 kamzor post se behtar hai.
- `FORMAT_MIX` – jaise `reel:80,carousel:20`. Weekly review data dekh ke ise khud badal deta hai.
- `POST_WINDOW` – kin ghanton (IST) ke beech post ho sakti hai.
- `VOICEOVER` / `VOICE` – Hindi AI aawaz (`hi-IN-MadhurNeural` male, `hi-IN-SwaraNeural` female).
- `AUTO_REPLY` – comments ke auto reply.
- `EXTRA_RULES` – apne niyam, jaise *"kisi agency ka naam mat lena"*.
- **Background music:** royalty-free `.mp3` files `instagram-agent/music/` folder mein daal dijiye, har reel mein dheemi aawaz mein lagengi. Copyright wala gaana mat daaliye, reel mute ho sakti hai.

## Dhyan dein
- Agent ki memory (posts ka data, seekhi hui strategy) GitHub Actions ke private cache mein rehti hai, repo mein commit nahi hoti. Har Ravivaar `state.json` ka backup Telegram pe aata hai.
- Koi post fail ho to Telegram pe **❌** message aayega aur agle ghante dobara try hoga (3 baar tak).
- GitHub ka hourly schedule kabhi 5–30 minute late hota hai, isliye post time ±30 minute upar-neeche ho sakta hai.
- Instagram API ek din mein 100 posts tak allow karti hai. Ye agent 1–3 hi karta hai.
- "online followers" ka data Instagram tabhi deta hai jab account pe kuch followers ho jaayein. Tab tak India ke aam best time (shaam 7–10 baje) use hote hain.
