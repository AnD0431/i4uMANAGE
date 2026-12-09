import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import '../js/paper-generator-core.js';
import '../js/paper-version-core.js';
import {compileRagIndex, searchRagIndex, attachRagSources, appendRagContext} from '../lib/sarah-rag.js';
import {mergeLiveVersions, referenceRecord} from '../lib/sarah-reference-versions.js';
import handler from '../api/document-versions.js';

const core = globalThis.SarahPaperCore, versions = globalThis.SarahPaperVersions;
function draft(title = 'Program latihan') {
    const form = Object.fromEntries(core.fields.map(f => [f.key, '']));
    return {form: {...form, title, participants: '30', hasBudget: true, costs: [{item: 'Bahan', quantity: '30', multiplier: '1', rate: '10.00'}]},
        narrative: {background: 'Latar asal', objectives: 'Objektif', method: 'Bengkel', impact: 'Impak', conclusion: 'Rumusan'}, generatedForm: ''};
}
const now = '2026-12-09T00:00:00.000Z';
function doc() {
    return {id: 'akd:abc123', type: 'akd', title: 'Pengurusan inventori aset', audience: 'public', status: 'reference',
        url: 'https://example.gov.my/aset.pdf', updatedAt: now, revision: 'b'.repeat(64),
        versions: [{number: 1, revision: 'a'.repeat(64), title: 'Inventori', status: 'reference', recordedAt: now, changedUnits: null},
            {number: 2, revision: 'b'.repeat(64), title: 'Pengurusan inventori aset', status: 'reference', recordedAt: now, changedUnits: 1}],
        chunks: [{id: 'p1', unit: 'page', start: 1, end: 1, text: 'Tatacara pengurusan inventori aset terkini dalam indeks.'}]};
}
function index(document = doc()) {return {version: 1, generatedAt: new Date().toISOString(), documents: [document]};}

test('draft history is immutable, deduplicated and survives serialization', () => {
    const empty = versions.empty(), original = draft();
    const first = versions.append(empty, original, 'Pertama', {now});
    original.form.title = 'Mutated';
    assert.equal(first.revisions[0].snapshot.form.title, 'Program latihan');
    assert.equal(empty.revisions.length, 0);
    assert.deepEqual(versions.append(first, first.revisions[0].snapshot), first);
    const next = versions.append(first, draft('Tajuk baharu'), 'Sunting', {now});
    assert.equal(next.revisions[1].parent, 1);
    assert.equal(first.revisions.length, 1);
    assert.deepEqual(versions.validate(JSON.parse(JSON.stringify(next))), next);
});
test('restore preserves unsaved work and appends a new version with provenance', () => {
    let h = versions.append(versions.empty(), draft(), 'Asal', {now});
    h = versions.append(h, draft('Suntingan tersimpan'), 'Simpan', {now});
    h = versions.append(h, draft('Belum simpan'), 'Sebelum pemulihan', {now});
    h = versions.append(h, h.revisions[0].snapshot, 'Pulih v1', {now, restoredFrom: 1});
    assert.equal(h.revisions.length, 4);assert.equal(h.revisions[2].snapshot.form.title, 'Belum simpan');
    assert.equal(h.revisions[3].restoredFrom, 1);assert.equal(h.revisions[3].parent, 3);
    assert.equal(h.revisions[3].snapshot.form.title, 'Program latihan');
});
test('comparison includes user facts, budget and narrative without HTML rendering', () => {
    const a = draft(), b = draft();b.form.participants = '45';b.form.costs[0].rate = '12.00';b.narrative.background = '<script>bad</script>';
    const changes = versions.diff(a, b);assert.equal(changes.length, 3);
    assert.ok(changes.some(c => c.label === 'Bajet' && c.after.includes('12.00')));
    assert.ok(changes.some(c => c.after === '<script>bad</script>'));
    assert.equal(versions.append(versions.empty(), {...a, narrative: null}).revisions[0].snapshot.narrative, null);
});
test('invalid backups and full histories never silently truncate or overwrite', () => {
    const h = versions.append(versions.empty(), draft());
    for (const change of [r => r.number = 5, r => r.parent = 99, r => r.createdAt = 'bad', r => r.restoredFrom = 9,
        r => r.snapshot.form.title = 'x'.repeat(201), r => r.snapshot.generatedForm = '{bad']) {
        const bad = structuredClone(h);change(bad.revisions[0]);assert.throws(() => versions.validate(bad));
    }
    let full = versions.empty();for (let i = 0; i < 40; i++) full = versions.append(full, draft('Versi ' + i));
    assert.throws(() => versions.append(full, draft('Over limit')), /40/);assert.equal(full.revisions.length, 40);
});
test('browser persistence preserves in-memory history on storage failures and conflicts', () => {
    const source = readFileSync(new URL('../js/paper-generator.js', import.meta.url), 'utf8');
    const fn = source.slice(source.indexOf('    function persist('), source.indexOf('    function checkpoint('));
    const first = versions.append(versions.empty(), draft()), next = versions.append(first, draft('Changed'));
    let stored = JSON.stringify(first), fail = false;
    const context = vm.createContext({versions, history: first, historyRaw: stored, storageBlocked: false, VERSION_STORAGE: 'test',
        localStorage: {getItem() {return stored;}, setItem(_key, value) {if (fail) throw new Error('QuotaExceededError');stored = value;}}});
    vm.runInContext(fn, context);
    stored = 'changed-in-other-tab';assert.throws(() => context.persist(next), /tab lain/);assert.equal(context.history.revisions.length, 1);
    stored = context.historyRaw;fail = true;assert.throws(() => context.persist(next), /Quota/);assert.equal(context.history.revisions.length, 1);
    fail = false;context.persist(next);assert.equal(context.history.revisions.length, 2);assert.equal(JSON.parse(stored).revisions.length, 2);
});
test('RAG uses current content and attaches the recorded source version only to cited passages', () => {
    const passages = searchRagIndex(compileRagIndex(index()), 'inventori aset');
    assert.equal(passages[0].versions.at(-1).number, 2);
    const payload = appendRagContext({contents: [{role: 'user', parts: [{text: 'inventori aset'}]}]}, {status: 'ready', passages});
    const references = JSON.parse(payload.contents[0].parts.at(-1).text.split('\n').slice(1).join('\n'));
    assert.equal(references[0].version, 2);assert.equal(references[0].revision, 'b'.repeat(64));
    assert.ok(!('versions' in references[0]));
    const data = attachRagSources({candidates: [{content: {parts: [{text: 'Rujukan [R1]'}]}}]}, {status: 'ready', passages});
    assert.equal(data.i4uRag.sources[0].version, 2);assert.equal(data.i4uRag.sources[0].revision, 'b'.repeat(64));
    assert.ok(!('text' in data.i4uRag.sources[0]));
    const archived = doc();archived.status = 'archived';archived.versions.at(-1).status = 'archived';
    assert.deepEqual(searchRagIndex(compileRagIndex(index(archived)), 'inventori aset'), []);
});
test('legacy RAG remains valid; inconsistent histories or duplicate logical keys fail closed', () => {
    const old = doc();delete old.versions;assert.deepEqual(compileRagIndex(index(old)).documents[0].versions, []);
    for (const change of [d => d.versions.at(-1).revision = 'c'.repeat(64), d => d.versions[0].number = 0,
        d => d.versions[1].number = 5, d => d.versions[1].title = 'Other', d => d.versions[0].changedUnits = -1]) {
        const bad = doc();change(bad);assert.throws(() => compileRagIndex(index(bad)));
    }
    const a = doc(), b = {...doc(), id: 'second', versionKey: a.id};
    assert.throws(() => compileRagIndex({...index(), documents: [a, b]}));
});
test('live AKD changes never get the old index version number or fingerprint', () => {
    const record = referenceRecord(doc());
    const live = {status: 'ready', documents: [{id: 'abc123', name: 'Fail Drive baharu', url: record.url, updatedAt: '2026-12-10T00:00:00Z'}]};
    const changed = mergeLiveVersions([record], live)[0];
    assert.equal(changed.sourceState, 'live-unindexed');assert.equal(changed.revision, null);assert.equal(changed.versions.length, 2);
    live.documents[0].updatedAt = now;assert.equal(mergeLiveVersions([record], live)[0].sourceState, 'live-matched');
    assert.equal(mergeLiveVersions([record], {status: 'ready', documents: []})[0].sourceState, 'removed-from-live');
    assert.equal(mergeLiveVersions([record], {status: 'unavailable'})[0].sourceState, 'live-unavailable');
});
test('version endpoint returns bounded metadata, never document bodies or tokens', async () => {
    const keys = ['SARAH_RAG_INDEX_URL', 'SARAH_RAG_TOKEN', 'I4UMANAGE_GAS_URL', 'I4UMANAGE_DOC_SECRET'];
    const old = Object.fromEntries(keys.map(k => [k, process.env[k]])), fetcher = globalThis.fetch;
    Object.assign(process.env, {SARAH_RAG_INDEX_URL: 'https://script.google.com/macros/s/versions-test/exec', SARAH_RAG_TOKEN: 'secret-test'});
    delete process.env.I4UMANAGE_GAS_URL;delete process.env.I4UMANAGE_DOC_SECRET;
    globalThis.fetch = async () => Response.json(index());
    const res = () => ({setHeader() {}, status(code) {this.code = code;return this;}, json(data) {this.data = data;return this;}});
    try {
        const r = res();await handler({method: 'GET', query: {q: 'inventori'}}, r);
        assert.equal(r.code, 200);assert.equal(r.data.documents[0].versions.length, 2);
        assert.ok(!JSON.stringify(r.data).includes('Tatacara'));assert.ok(!JSON.stringify(r.data).includes('secret-test'));
        const missing = res();await handler({method: 'GET', query: {q: 'tiada padanan'}}, missing);assert.equal(missing.data.total, 0);
        for (const [req, code] of [[{method: 'POST'}, 405], [{method: 'GET', query: {q: ['a']}}, 400]]) {
            const r = res();await handler(req, r);assert.equal(r.code, code);
        }
    } finally {globalThis.fetch = fetcher;for (const key of keys) old[key] === undefined ? delete process.env[key] : process.env[key] = old[key];}
});
test('all pages load history dependencies and actions before chat', () => {
    for (const page of ['index', 'akd', 'puncakuasa', 'slaid', 'kerja', 'document']) {
        const html = readFileSync(new URL(`../${page}.html`, import.meta.url), 'utf8');
        assert.ok(html.indexOf('paper-generator-core.js') < html.indexOf('paper-version-core.js'));
        assert.ok(html.indexOf('paper-version-core.js') < html.indexOf('paper-generator.js'));
        assert.ok(html.indexOf('document-versions.js') < html.indexOf('js/scripts.js'));
        assert.ok(html.includes('css/document-versions.css'));
    }
});
