# APEX chalane ki guide

## Pehli baar

1. Installer chalaiye. Admin password nahi lagta. SmartScreen aaye to "More info", phir "Run anyway".
2. Naam, user ID aur kam se kam 10 akshar ka password daaliye.
3. **Recovery code kaagaz par likh lijiye.** Password aur code dono kho gaye to books koi nahi khol sakta, hum bhi nahi.
4. "Open a sample company" dabaiye. Isme banawati figures aur jaan-bujhkar daali galtiyan hain, seekhne ke liye.

## Roz ka kaam

| Kaam | Kahan |
|---|---|
| Purchase bill | **Purchase bills** mein PDF ya photo daaliye. Reading check kijiye, phir "Send for approval". |
| Approve karna | **Approvals**. Jisne entry banayi, wahi approve nahi kar sakta. Akele kaam karte hain to Settings, Company mein yeh rule band kar sakte hain. |
| Bank | **Bank reconciliation** mein statement (Excel, CSV ya text PDF) daaliye. Har line ka kaaran dikhega. |
| Kuch dhoondhna | Ctrl+K, ya **Ask the books** mein sawaal likhiye. |

## Purane software se data lana

**Import** kholiye. Tally se XML (masters aur day book). SAP, Oracle, Zoho, BUSY, Marg, QuickBooks ya Dynamics se Excel ya CSV. Save hone se pehle totals dikhte hain. Import ke baad har ledger dobara jodkar file se milaya jaata hai. Galat lage to "Roll back".

## Har mahine GST

1. GST portal se GSTR-2B ka JSON download karke Import kijiye.
2. **GST reconciliation** mein farak dekhiye: rakam, kaaran, kya karna hai.
3. **Before filing** mein "Must fix" wali baatein pehle theek kijiye.
4. Return portal par aap khud file karte hain. File hone ke baad JSON aur ARN Import kijiye, taaki aage ke mahine usse milaye ja sakein.

## APEX CONNECT (Chrome extension)

Settings, "Internet and extension" mein folder aur teen steps likhe hain. Portal par login, CAPTCHA aur OTP aap khud karte hain. Download hone ke baad extension kholkar "Send to APEX" dabaiye. File Import page par aapka intezaar karegi.

## Local AI (zaroori nahi)

APEX bina AI ke poora chalta hai. Chahiye to ollama.com se Ollama lagaiye, ek model download kijiye, aur Settings, Local AI mein chuniye. Model sirf bill ko doosri baar padhta hai ya report chunta hai. Hisaab kabhi nahi karta. Bina graphics card ke ek bill mein 10 second se 1 minute lag sakta hai.

## Backup

Roz apne aap banta hai. Settings, Backup mein folder badal sakte hain, jaise external drive. Mahine mein ek baar "Test" dabakar dekhiye ki backup sach mein khulta hai.

## Dhyan rakhiye

- Rules page par jin niyamon par "confirm" likha hai, unhe CA se jaanch kar hi istemal kijiye.
- Uninstall karne par `PROJECT_APEX` folder nahi hatta. Usme aapki books hain.
