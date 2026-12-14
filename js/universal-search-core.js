// Shared deterministic search rules. No model-generated URLs or document claims.
(function (root) {
    'use strict';
    const types = Object.freeze({'akd': 'AKD', 'punca-kuasa': 'Punca kuasa', 'slide-kursus': 'Slaid kursus', 'kertas-kerja': 'Kertas kerja', 'portal': 'Portal rasmi'});
    const categories = Object.freeze({'pembangunan': 'Pembangunan', 'teknologi-maklumat': 'Teknologi maklumat', 'latihan': 'Latihan', 'psikologi-kaunseling': 'Psikologi & kaunseling', 'sumber-manusia': 'Sumber manusia', 'pentadbiran': 'Pentadbiran', 'perolehan-aset': 'Perolehan & aset', 'kewangan': 'Kewangan'});
    const stop = new Set('saya aku nak mahu tolong boleh untuk tentang mengenai yang dan atau di ke daripada dengan please find search show me the a an for of about tahun year years senarai senaraikan list all available berkaitan berkenaan related dapatkan tunjuk cari carikan semua dokumen document documents file fail sarah universal smart apa apakah ada tersedia tunjukkan paparkan'.split(' '));
    const synonyms = new Map();
    for (const group of ['latihan training course courses kursus', 'cuti leave', 'perolehan procurement purchasing', 'kewangan finance financial', 'aset asset assets', 'pekeliling circular circulars', 'keselamatan safety security', 'maklumat information', 'pentadbiran administration', 'bengkel workshop', 'sumber resources', 'manusia human', 'teknologi technology']) {
        const words = group.split(' ');for (const word of words) synonyms.set(word, words[0]);
    }
    function normalize(value) {
        return String(value || '').normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
    }
    const words = value => normalize(value).split(' ').filter(Boolean).map(w => synonyms.get(w) || w);
    const collections = ['slide-kursus', 'kertas-kerja'];
    const collectionName = /\b(slaid|kertas kerja)\b/;
    // Keep conversational words out of document titles without changing the user's message.
    const requestWords = new Set(('dalam kat dekat dari pada kepada tak kah ya ni tu lah contoh carian mencari carikkan tgk ' +
        'nakkan minta mohon bagi bg beri berikan bagikan kongsi kongsikan share pautan link links tengok lihat buka ' +
        'download perlukan dapat mana dimana bolehkah tolonglah jumpa berkait pasal tajuk bertajuk ' +
        'kategori bahagian folder awak kami kita sila can could you my want need get give send any do have is there ' +
        'in on from to and or where example examples sample samples category').split(' '));
    function searchText(value) {
        return normalize(root.SarahGovernmentSources?.normalizeForRouting(value) || value)
            .replace(/\bboleh tak\b/g, 'boleh')
            .replace(/\b(?:slides?|bahan kursus|bahan pembentangan|course materials?)\b/g, 'slaid')
            .replace(/\b(?:kursus|course) slaid\b/g, 'slaid')
            .replace(/\bslaid (?:untuk|bagi) kursus\b/g, 'slaid kursus')
            .replace(/\bworking papers?\b/g, 'kertas kerja');
    }
    // A request for a website has its own route. Keep local documents and
    // questions about how a service works in their existing flows.
    function portalTopic(text, selected = false) {
        const link = /\b(?:links?|lnk|pautan|url|websites?|web|laman sesawang|lamanweb|portal|situs|wepsite|webside)\b/;
        const signIn = /\b(?:nak|mahu|buka|link|untuk) (?:login|log masuk)\b/.test(text);
        if (!selected && ((!link.test(text) && !signIn) || collectionName.test(text) ||
            /\b(?:akd|arahan kawalan dalaman|punca kuasa|i4u ?manage|jangan|tak nak|tidak mahu|don t|do not)\b/.test(text))) return null;
        if (!selected && /\b(?:kenapa|mengapa|bagaimana|macam mana|cara|why|how|apa itu|apa maksud|tak boleh|tidak boleh|rosak|gagal|error|terangkan|jelaskan|semak kesahihan)\b/.test(text) &&
            !/\b(?:bagi|bg|beri|berikan|kongsi|kongsikan|share|give|send|carikan)\b/.test(text)) return null;
        if (!selected && /\b(?:bina|buat|create|bangunkan|design|reka|ringkaskan|analisis|summarize|explain)\b/.test(text)) return null;
        return text.replace(/\b(?:laman web|laman sesawang|web site|log masuk|sign in|on google|di google)\b/g, ' ')
            .split(' ').filter(w => w && !link.test(w) && (w === 'dalam' || w === 'dan' || w === 'dokumen' || (!requestWords.has(w) && !stop.has(w))) &&
                !/^(?:rasmi|official|google|login|sistem|alamat|x|pls|plz|i|what|provide|site|laman|cuba|dia|tersebut|nya)$/.test(w))
            .join(' ').replace(/^dalam /, '');
    }
    function governmentUrl(value) {
        const url = safeUrl(value);
        if (!url) return null;
        const u = new URL(url);
        return !u.port && /^(?:[a-z0-9-]+\.)+gov\.my$/.test(u.hostname) ? u.href : null;
    }
    function parse(input = {}) {
        if (typeof input.q !== 'string' || input.q.trim().length > 300) throw new Error('Gunakan carian maksimum 300 aksara.');
        const q = input.q.trim(), normalized = searchText(q);
        let text = normalized, inferred = '';
        if (collectionName.test(text)) {
            text = text.replace(/\b(?:(?:portal|website|laman web|sistem) )?i4u ?manage\b/g, ' ')
                .replace(/\b(?:muat turun|di bawah|buat carian|pautan rasmi)\b/g, ' ');
        }
        const aliases = [ ['akd', /\b(akd|arahan kawalan dalaman|internal control directives?)\b/g], ['punca-kuasa', /\b(punca kuasa|authority documents?)\b/g], ['kertas-kerja', /\bkertas kerja\b/g], ['slide-kursus', /\bslaid(?: kursus)?\b/g], ['portal', /\b(portal|website|websites|laman web|pautan rasmi)\b/g] ];
        const found = [];
        for (const [type, re] of aliases) if (re.test(text)) {found.push(type);text = text.replace(re, ' ');}
        if (found.length === 1) inferred = found[0];
        const topic = !input.type || input.type === 'all' || input.type === 'portal'
            ? portalTopic(normalized, input.type === 'portal') : null;
        const type = input.type && input.type !== 'all' ? input.type : topic !== null ? 'portal' : inferred || 'all';
        if (topic !== null) text = topic;
        const libraryOnly = collections.includes(type) || (type === 'all' && found.length === 2 && found.every(t => collections.includes(t)));
        if (typeof type !== 'string' || (type !== 'all' && !Object.hasOwn(types, type))) throw new Error('Jenis sumber tidak sah.');
        let category = input.category || '';
        if (libraryOnly) {
            for (const [slug, label] of Object.entries(categories)) {
                const pattern = new RegExp('\\b(?:kategori|category|folder) ' + normalize(label).replace(' ', ' (?:dan )?') + '\\b');
                if (pattern.test(text)) {
                    category ||= slug;
                    text = text.replace(pattern, ' ');
                    break;
                }
            }
        }
        if (typeof category !== 'string' || (category && !Object.hasOwn(categories, category))) throw new Error('Kategori tidak sah.');
        const inferredYear = text.match(/\b(20\d{2}|2100)\b/)?.[0] || '';
        const year = String(input.year || inferredYear);
        if (year && !/^(20\d{2}|2100)$/.test(year)) throw new Error('Tahun mestilah antara 2000 dan 2100.');
        text = text.replace(/\b(20\d{2}|2100)\b/g, ' ');
        const terms = [...new Set(words(text).filter(w => !stop.has(w) && w.length > 1 && !(libraryOnly && requestWords.has(w))))].slice(0, 12);
        if (!terms.length && type === 'all' && !libraryOnly && !category && !year) throw new Error('Masukkan kata kunci atau pilih jenis sumber.');
        const page = input.page === undefined ? 0 : Number(input.page);
        if (!Number.isInteger(page) || page < 0 || page > 500) throw new Error('Halaman tidak sah.');
        return {q, type, category, year, terms, page, libraryOnly, portalTopic: topic};
    }
    function safeUrl(value) {
        try {const u = new URL(value);return u.protocol === 'https:' && !u.username && !u.password ? u.href : null;} catch {return null;}
    }
    function identity(value) {
        const safe = safeUrl(value);if (!safe) return '';
        const u = new URL(safe);u.hash = '';
        if (u.hostname === 'drive.google.com') {
            const id = u.pathname.match(/\/d\/([\w-]+)/)?.[1] || u.searchParams.get('id');
            if (id) return `drive:${id}`;
        }
        return u.href;
    }
    // One insertion, deletion, substitution or adjacent transposition; never fuzz numbers/acronyms.
    function near(a, b) {
        if (a === b) return true;
        if (a.length < 4 || b.length < 4 || /\d/.test(a + b) || Math.abs(a.length - b.length) > 1) return false;
        if (a.length === b.length) {
            const diff = [];for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) diff.push(i);
            return diff.length === 1 || (diff.length === 2 && diff[1] === diff[0] + 1 && a[diff[0]] === b[diff[1]] && a[diff[1]] === b[diff[0]]);
        }
        const [short, long] = a.length < b.length ? [a, b] : [b, a];let i = 0;
        while (i < short.length && short[i] === long[i]) i++;
        return short.slice(i) === long.slice(i + 1);
    }
    function prepared(doc) {
        // "Kursus" in the collection label must not make every slide match "latihan".
        const label = doc.type === 'slide-kursus' ? 'slaid' : types[doc.type];
        return {...doc, titleWords: new Set(words(doc.title)), metaWords: new Set(words([doc.description, doc.keywords?.join(' '), categories[doc.category], label].filter(Boolean).join(' '))), bodyWords: new Set(words(doc.text || ''))};
    }
    function score(doc, query) {
        if (!query.terms.length) return {score: 1, approximate: false};
        let value = 0, matched = 0, approximate = false;
        for (const word of query.terms) {
            if (doc.titleWords.has(word)) {value += 12;matched++;}
            else if (doc.bodyWords.has(word)) {value += 7;matched++;}
            else if (doc.metaWords.has(word)) {value += 4;matched++;}
            else if ([...doc.titleWords, ...doc.metaWords].some(w => near(word, w))) {value += 2;matched++;approximate = true;}
        }
        if (matched < Math.ceil(query.terms.length * 0.75)) return null;
        return {score: value * matched / query.terms.length, approximate};
    }
    function rank(documents, query) {
        const unique = new Map();
        for (const doc of documents) {
            if (!safeUrl(doc.url) || ['archived', 'replaced'].includes(doc.status)) continue;
            if (query.type !== 'all' && doc.type !== query.type) continue;
            if (query.libraryOnly && !collections.includes(doc.type)) continue;
            if (query.category && doc.category !== query.category) continue;
            if (query.year && String(doc.year || '') !== query.year) continue;
            const match = score(doc.titleWords ? doc : prepared(doc), query);if (!match) continue;
            const item = {...doc, ...match}, key = identity(doc.url);
            const previous = unique.get(key);
            if (!previous || item.score > previous.score || (item.score === previous.score && item.text && !previous.text)) unique.set(key, item);
        }
        const all = [...unique.values()].sort((a, b) => b.score - a.score || a.title.localeCompare(b.title));
        const facets = Object.fromEntries(Object.keys(types).map(t => [t, all.filter(d => d.type === t).length]));
        return {results: all.filter(d => query.type === 'all' || d.type === query.type), facets};
    }
    function isCatalogRequest(value) {
        const text = normalize(root.SarahGovernmentSources?.normalizeForRouting(value) || value);
        if (!/\b(senarai|senaraikan|list|show|tunjuk|tunjukkan|paparkan)\b|^apa(?:kah)? (?:dokumen|fail|akd)\b/.test(text)) return false;
        try {const q = parse({q: text});return q.type !== 'all' && q.terms.length === 0;} catch {return false;}
    }
    function isIntent(value) {
        const text = searchText(value);
        const explicit = /\b(cari|carikan|carikkan|mencari|find|search|carian)\b/.test(text);
        if (!collectionName.test(text)) return portalTopic(text) !== null || explicit || isCatalogRequest(value);
        // Creation, analysis and questions about a document's contents belong in chat.
        if (/\b(jangan|bukan|tidak mahu|tak nak|tak payah|tak perlu|tidak perlu|taknak|tak cari|do not|don t)\b/.test(text)) return false;
        if (/\b(jana|janakan|buat(?! carian)|buatkan|sediakan|hasilkan|tulis|drafkan|bina|semak|ringkaskan|rumuskan|terangkan|jelaskan|bandingkan|terjemah|create|write|generate|summari[sz]e|explain|review)\b/.test(text)) return false;
        const prefix = text.slice(0, text.search(collectionName));
        if (!explicit && /\b(analisis|draf|draft|ringkasan|bagaimana|macam mana)\b/.test(prefix)) return false;
        if (/\b(?:dalam|daripada|dari|in|from) (?:fail |dokumen )?(?:slaid|kertas kerja)\b/.test(text) ||
            /\b(apa itu|apakah maksud|apa maksud|apa beza|isi penting|kandungan|what is|how to|tu apa|itu apa)\b/.test(text)) return false;
        return explicit || /^(?:sarah )?(?:slaid|kertas kerja)\b/.test(text) ||
            /\b(senarai|senaraikan|tunjuk|tunjukkan|paparkan|ada|nak|mahu|perlukan|minta|mohon|bagi|bg|beri|berikan|kongsi|kongsikan|contoh|mana|dimana|pautan|link|lihat|tengok|tgk|buka|muat turun|download|list|show|share|send|give|need|want|where|have|available|sample|examples?)\b/.test(text);
    }
    root.SarahUniversalCore = Object.freeze({types, categories, normalize, words, parse, safeUrl, governmentUrl, identity, near, prepared, score, rank, isIntent, isCatalogRequest,
        isPortalRequest: value => portalTopic(searchText(value)) !== null});
})(globalThis);
