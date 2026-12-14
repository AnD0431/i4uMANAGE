import '../js/government-sources.js';
import '../js/universal-search-core.js';
import {akdLibrary} from './sarah-akd-live.js';
import {createRagRetriever} from './sarah-rag.js';
import {createGovernmentLookup} from './sarah-government-links.js';
const core = globalThis.SarahUniversalCore;

const authority = [
    ['MyPPSM — Pekeliling Perkhidmatan Sumber Manusia', 'https://myppsm.jpa.gov.my/', 'JPA perkhidmatan awam cuti kenaikan pangkat saraan'],
    ['Pekeliling Perbendaharaan', 'https://ppp.treasury.gov.my/arkib/frontend', 'MOF kewangan perolehan aset perbendaharaan'],
    ['Surat Pekeliling KKM', 'https://www.moh.gov.my/penerbitan-dan-laporan/pekeliling', 'KKM kesihatan pekeliling'],
    ['Akta Kesihatan KKM', 'https://www.moh.gov.my/penerbitan-dan-laporan/dasar-akta-polisi-garis-panduan/akta-kesihatan', 'akta undang undang kesihatan']
].map(([title, url, description], i) => core.prepared({id: `authority-${i}`, type: 'punca-kuasa', title, url, description, kind: 'portal', origin: 'Direktori punca kuasa i4uManage'}));
const portals = globalThis.SarahGovernmentSources.sources.map(d => core.prepared({id: d.id, title: d.name, url: d.url, keywords: d.keywords, type: 'portal', kind: 'portal', origin: 'Direktori portal rasmi Sarah'}));

// RAG snapshots are already bounded and validated as public by sarah-rag.js.
const preparedIndexes = new WeakMap();
function searchSnapshot(index, text, options) {
    let rows = preparedIndexes.get(index);
    if (!rows) {
        rows = index.documents.flatMap(d => d.chunks.map(c => core.prepared({id: d.id, type: d.type, title: d.title, url: d.url, status: d.status,
            year: d.title.match(/\b20\d{2}\b/)?.[0] || '', text: c.text, unit: c.unit, start: c.start, end: c.end,
            kind: 'document', origin: 'Indeks kandungan RAG', updatedAt: d.updatedAt})));
        preparedIndexes.set(index, rows);
    }
    return core.rank(rows, options.query).results;
}
async function readJson(response, limit = 2 * 1024 * 1024) {
    if (!response.ok || Number(response.headers.get('content-length')) > limit) throw new Error('Source unavailable');
    const reader = response.body.getReader();let bytes = 0;const parts = [];
    try {while (true) {const {done, value} = await reader.read();if (done) break;bytes += value.byteLength;if (bytes > limit) throw new Error('Source too large');parts.push(Buffer.from(value));}}
    finally {await reader.cancel().catch(() => {});}
    return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export function createCatalogLoader({env = process.env, fetcher = (...args) => fetch(...args), clock = Date.now, timeoutMs = 3500, deadlineMs = 12000} = {}) {
    // Share each folder between single-type, mixed and all-source searches.
    const folders = Object.keys(core.categories).flatMap(category =>
        ['slide-kursus', 'kertas-kerja'].map(type => ({type, category})));
    const all = [{source: 'akd'}, ...folders];
    const cache = new Map(), pending = new Map(), queue = [];
    let config = '', active = 0;
    async function readFolder(job, endpoint, token, deadline) {
        if (active >= 4) await new Promise(resolve => queue.push(resolve));
        else active++;
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), Math.max(1, Math.min(timeoutMs, deadline - clock())));
        try {
            if (clock() >= deadline) throw new Error('Catalogue deadline');
            const response = await fetcher(endpoint, {method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({token, ...job}), signal: controller.signal, redirect: 'follow'});
            const data = await readJson(response);
            if (!data.success || !Array.isArray(data.documents)) throw new Error('Invalid catalogue');
            const documents = [];
            for (const d of data.documents.slice(0, 5000)) {
                const title = typeof d?.name === 'string' ? d.name.slice(0, 400) : '';
                const url = core.safeUrl(d?.url);
                if (!title || !url) continue;
                documents.push(core.prepared({id: String(d.id || url).slice(0, 200), title, url, type: job.source || job.type,
                    category: job.category || '', year: String(d.year || title.match(/\b20\d{2}\b/)?.[0] || ''),
                    updatedAt: String(d.updatedAt || '').slice(0, 80), kind: 'document', origin: 'Katalog dokumen i4uManage'}));
            }
            return {documents, failed: data.documents.length > 5000};
        } catch {
            return {documents: [], failed: true};
        } finally {
            clearTimeout(timer);
            if (queue.length) queue.shift()();
            else active--;
        }
    }
    function load(job, endpoint, token, deadline) {
        const cached = cache.get(job);
        if (cached && clock() < cached.expires) return cached.task;
        const entry = {expires: Infinity};
        entry.task = readFolder(job, endpoint, token, deadline).then(result => {
            entry.expires = clock() + (result.failed ? 15000 : 300000);
            return result;
        });
        cache.set(job, entry);
        return entry.task;
    }
    return async (query = {}) => {
        const jobs = query.libraryOnly
            ? folders.filter(job => (query.type === 'all' || job.type === query.type) && (!query.category || job.category === query.category))
            : all;
        const endpoint = env.I4UMANAGE_GAS_URL, token = env.I4UMANAGE_DOC_SECRET;
        if (!endpoint || !token) return {documents: [], status: 'disabled', failed: jobs.length};
        const key = endpoint + '\n' + token;
        if (key !== config) {cache.clear();pending.clear();config = key;}
        const scope = JSON.stringify(jobs);
        if (pending.has(scope)) return pending.get(scope);
        const task = (async () => {
            const url = new URL(endpoint);
            if (url.protocol !== 'https:' || url.hostname !== 'script.google.com' || !/^\/macros\/s\/[\w-]+\/exec$/.test(url.pathname) || url.search || url.username || url.password) throw new Error('Invalid endpoint');
            const deadline = clock() + deadlineMs;
            const results = await Promise.all(jobs.map(job => load(job, url.href, token, deadline)));
            const documents = [];
            let failed = 0;
            for (const result of results) {
                const room = 5000 - documents.length;
                if (result.failed || result.documents.length > room) failed++;
                documents.push(...result.documents.slice(0, room));
            }
            return {documents, status: !documents.length && failed === jobs.length ? 'unavailable' : failed ? 'partial' : 'ready', failed};
        })().catch(() => ({documents: [], status: 'unavailable', failed: jobs.length}));
        pending.set(scope, task);
        try {return await task;}
        finally {if (pending.get(scope) === task) pending.delete(scope);}
    };
}
function snippet(item, query) {
    const text = item.text || item.description || '';
    if (!text) return '';
    // Actual text only, with no generated summary or claim of complete document reading.
    const terms = query.terms;let start = 0;
    const tokens = [...text.matchAll(/[\p{L}\p{N}]+/gu)];
    const first = tokens.find(t => core.words(t[0]).some(w => terms.includes(w)));
    if (first) start = Math.max(0, first.index - 70);
    return (start ? '…' : '') + text.slice(start, start + 300) + (start + 300 < text.length ? '…' : '');
}
export function createUniversalSearch({catalog = createCatalogLoader(), akdCatalog, retrieve = createRagRetriever({searcher: searchSnapshot}), lookup = createGovernmentLookup()} = {}) {
    return async input => {
        const query = core.parse(input);
        const size = 12, start = query.page * size;
        if (query.portalTopic !== null) {
            const {items,status,note} = await lookup(query);
            return {success:true,query:query.q,filters:{type:'portal',category:'',year:''},page:query.page,
                total:items.length,facets:{portal:items.length},hasMore:start+size<items.length,
                sources:{catalog:'not-needed',rag:'not-needed',portals:status},note,
                results:items.slice(start,start+size)};
        }
        const liveAkd = query.type === 'akd' && akdCatalog;
        const loadCatalog = liveAkd ? async () => {
            const data = await akdCatalog();
            return {...data, failed: data.status === 'ready' ? 0 : 1, documents: data.documents.map(d => core.prepared({
                ...d, title: d.name, type: 'akd', kind: 'document', origin: 'Katalog Drive AKD semasa',
                year: d.year || d.name.match(/\b20\d{2}\b/)?.[0] || ''}))};
        } : catalog;
        const [catalogResult, ragResult] = await Promise.allSettled([loadCatalog(query),
            liveAkd && !query.terms.length ? Promise.resolve({status: 'not-needed', passages: []}) : retrieve(query.q, {query})]);
        const cat = catalogResult.status === 'fulfilled' ? catalogResult.value : {documents: [], status: 'unavailable', failed: 17};
        const rag = ragResult.status === 'fulfilled' ? ragResult.value : {passages: [], status: 'unavailable'};
        // Stale RAG rows must not reintroduce removed/changed AKD files into the live list.
        const passages = (rag.passages || []).filter(p => !liveAkd || (cat.status === 'ready' &&
            cat.documents.some(d => core.identity(d.url) === core.identity(p.url) && d.updatedAt && d.updatedAt === p.updatedAt)));
        const merged = core.rank([...cat.documents, ...authority, ...portals, ...passages], query);
        return {success: true, query: query.q, filters: {type: query.type, category: query.category, year: query.year, libraryOnly: query.libraryOnly}, page: query.page,
            total: merged.results.length, facets: merged.facets, hasMore: start + size < merged.results.length,
            sources: {catalog: cat.status, failedCatalogSources: cat.failed, rag: rag.status, ragGeneratedAt: rag.generatedAt || null, portals: 'ready'},
            results: merged.results.slice(start, start + size).map(d => ({id: d.id, title: d.title, url: d.url, type: d.type, kind: d.kind,
                category: d.category || '', year: d.year || '', origin: d.origin, approximate: d.approximate, snippet: snippet(d, query),
                location: d.text ? `${d.unit === 'page' ? 'Halaman' : d.unit === 'slide' ? 'Slaid' : 'Bahagian'} ${d.start}${d.end > d.start ? '–' + d.end : ''}` : '',
                match: d.text ? 'Petikan kandungan' : d.kind === 'portal' ? 'Pautan rujukan' : 'Tajuk / metadata'}))};
    };
}
export const universalSearch = createUniversalSearch({akdCatalog: () => akdLibrary.catalog()});
