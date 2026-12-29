/* Loads the engine in Node. The same files run in the browser as plain scripts. */
for (const f of ['core', 'gst', 'tds', 'store', 'law', 'books', 'intake', 'bank', 'recon', 'tax', 'comply', 'audit', 'importer', 'planning', 'agents', 'ask', 'sample', 'portal', 'views']) require('./' + f + '.js');
module.exports = globalThis;
