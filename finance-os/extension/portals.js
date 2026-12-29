// Portals the extension recognises, and where each keeps the statement a reconciliation needs.
// Signing in, the CAPTCHA, the OTP, the download and the final submission are always done by the person.
export const PORTALS = [
  { host: 'gst.gov.in', name: 'GST portal', get: [['GSTR-2B', 'Services, Returns, Returns dashboard, choose the month, GSTR-2B, Download, Generate JSON'], ['GSTR-1 as filed', 'Returns dashboard, choose the month, GSTR-1, View, Download'], ['Electronic credit ledger', 'Services, Ledgers, Electronic credit ledger, choose dates, then read the table on the page']] },
  { host: 'incometax.gov.in', name: 'Income tax e-filing', get: [['AIS', 'Services, Annual Information Statement, AIS, Download'], ['Form 26AS', 'e-File, Income tax returns, View Form 26AS']] },
  { host: 'tdscpc.gov.in', name: 'TRACES', get: [['Form 26AS', 'View tax credit, choose the year, export as text']] },
  { host: 'mca.gov.in', name: 'MCA', get: [['Filed forms and challans', 'My application, choose the form, download the challan or form']] },
  { host: 'sezonline-ndml.co.in', name: 'SEZ Online', get: [['Requests, bills of entry, DTA procurement and SOFTEX lists', 'Open the list or report, choose the dates, then download it or read the table on the page'], ['Annual and monthly performance reports', 'Open the report, then download or print it to PDF']] },
  { host: 'dgft.gov.in', name: 'DGFT', get: [['IEC, licences and e-BRC', 'Open the list, then download it or read the table on the page']] },
  { host: 'rbi.org.in', name: 'RBI FIRMS', get: [['Reported FC-GPR and FC-TRS', 'Open the list of filed forms, then download or read the table']] },
  { host: 'esic.gov.in', name: 'ESIC', get: [['Challans', 'Open the challan history, then download']] },
  { host: 'icegate.gov.in', name: 'ICEGATE', get: [['Bills of entry and shipping bills', 'Open the enquiry, then read the table on the page']] },
  { host: 'epfindia.gov.in', name: 'EPFO', get: [['Challan receipts', 'Payments, download the receipt']] },
  ...[['hdfcbank.com', 'HDFC Bank'], ['icicibank.com', 'ICICI Bank'], ['onlinesbi.sbi', 'State Bank of India'], ['sbi.co.in', 'State Bank of India'], ['axisbank.com', 'Axis Bank'], ['axisbank.co.in', 'Axis Bank'], ['kotak.com', 'Kotak Mahindra Bank'], ['pnbindia.in', 'Punjab National Bank'], ['bankofbaroda.in', 'Bank of Baroda'], ['idfcfirstbank.com', 'IDFC First Bank'], ['yesbank.in', 'Yes Bank'], ['indusind.com', 'IndusInd Bank'], ['canarabank.in', 'Canara Bank'], ['unionbankofindia.co.in', 'Union Bank of India'], ['federalbank.co.in', 'Federal Bank']].map(([host, name]) => ({ host, name, get: [['Account statement', 'Open the account statement, choose the dates, download as Excel or CSV']] }))
]
export const TYPES = /\.(pdf|png|jpe?g|tiff?|webp|xlsx|xlsm|xls|csv|txt|json|xml|zip)$/i
export const hostOf = u => { try { const x = new URL(String(u || '').replace(/^blob:/, '')); return /^https?:$/.test(x.protocol) ? x.hostname : '' } catch { return '' } }
export const portalFor = (host, own = []) => PORTALS.find(p => host === p.host || host.endsWith('.' + p.host)) || own.filter(h => host === h || host.endsWith('.' + h)).map(h => ({ host: h, name: h, get: [] }))[0] || null
