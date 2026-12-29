# APEX chalane ki guide

## Pehli baar

1. Installer chalaiye. Admin password nahi lagta. SmartScreen aaye to "More info", phir "Run anyway". "Windows cannot access the specified device, path, or file" aaye to antivirus ya company policy ne file roki hai: file par right-click, Properties, Unblock dekhiye. Office laptop hai to IT se allow karwaiye.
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
4. **Before filing** mein sign off kijiye, phir **Fill on portals** se figures extension ko bhejiye (neeche dekhiye). Submit aap khud karte hain. File hone ke baad JSON aur ARN Import kijiye, taaki aage ke mahine usse milaye ja sakein.

## APEX CONNECT (Chrome extension)

Settings, "Internet and extension" mein folder aur teen steps likhe hain. Portal par login, CAPTCHA aur OTP aap khud karte hain. Download hone ke baad extension kholkar "Send to APEX" dabaiye. File Import page par aapka intezaar karegi.

## Portal par form bharna

1. **Fill on portals** kholiye. "Still to bring in" mein likha hai ki portal se kya download karna baaki hai.
2. Form aur mahina chuniye, figures dekhiye, sign off kijiye. Phir "Send to APEX CONNECT" aur "Yes, send". **Yeh pehli haan hai.**
3. Chrome mein portal par khud login kijiye (password, CAPTCHA, OTP aapke), aur wahi form kholiye.
4. APEX CONNECT ka icon dabaiye, "Check this page" dabaiye. Har box ki purani aur nayi value dikhegi. Company ya mahina alag hua to kuch nahi bharega.
5. "Fill" aur phir "Yes, fill them". **Yeh doosri haan hai.** Bharne ke baad har box dobara padhkar milaya jaata hai.
6. "Press SAVE on the page" se draft save hota hai. Portal par figures dekhkar Submit, OTP aur signature aap khud karte hain.

Koi box na mile to "Point to its box" dabakar ek baar us box par click kijiye. Agli baar yaad rahega. SEZ Online, MCA ya kisi aur portal ka form **Add a form** se bana sakte hain: label portal jaisa likhiye aur ledger chuniye.

GSTR-3B, GSTR-1 ki file, TDS challan aur balance sheet ki figures pehle se bani hain. **Pehli baar chhote form par try kijiye**, kyunki asli portal par yeh abhi test nahi hua hai.

## AI employees

Chaar level par 24 hain: Junior 8, Senior 6, Manager 5, Head 5. Junior kaam dhoondhte aur draft banate hain. Senior unhe check karte hain. Badi entry par Accounts Manager AI alag se check karta hai. Head aapko sabse zaroori baat batate hain. Koi bhi approve, post, file ya pay nahi kar sakta.

## Local AI (zaroori nahi)

APEX bina AI ke poora chalta hai. Chahiye to ollama.com se Ollama lagaiye, ek model download kijiye, aur Settings, Local AI mein chuniye. Model sirf bill ko doosri baar padhta hai ya report chunta hai. Hisaab kabhi nahi karta. Bina graphics card ke ek bill mein 10 second se 1 minute lag sakta hai.

## Backup

Roz apne aap banta hai. Settings, Backup mein folder badal sakte hain, jaise external drive. Mahine mein ek baar "Test" dabakar dekhiye ki backup sach mein khulta hai.

## Dhyan rakhiye

- Rules page par jin niyamon par "confirm" likha hai, unhe CA se jaanch kar hi istemal kijiye.
- Uninstall karne par `PROJECT_APEX` folder nahi hatta. Usme aapki books hain.
