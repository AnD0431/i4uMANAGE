(function (root) {
    'use strict';
    let dialog, results, status, search, controller, returnFocus;
    const node = (tag, text, className) => {const el = document.createElement(tag);if (text) el.textContent = text;if (className) el.className = className;return el;};
    const button = (label, action) => {const el = node('button', label);el.type = 'button';el.addEventListener('click', action);return el;};
    const types = {'akd': 'AKD', 'punca-kuasa': 'Punca kuasa', 'slide-kursus': 'Slaid kursus', 'kertas-kerja': 'Kertas kerja'};
    const statuses = {reference: 'Rujukan', active: 'Aktif dalam indeks', archived: 'Diarkibkan', replaced: 'Digantikan'};
    const dates = value => Number.isFinite(Date.parse(value)) ? new Date(value).toLocaleString('ms-MY') : 'Tidak direkodkan';
    function card(doc) {
        const article = node('article', '', 'reference-version-card');
        const state = {
            indexed: 'Versi dalam indeks', 'live-matched': 'Indeks sepadan tarikh kemas kini Drive',
            'live-unindexed': 'Fail Drive belum dipadankan dengan indeks',
            'removed-from-live': 'Tidak tersenarai dalam Drive semasa', 'live-unavailable': 'Versi Drive belum dapat disahkan'
        }[doc.sourceState] || 'Status belum diketahui';
        article.append(node('p', `${types[doc.type] || doc.type} · ${state}`, 'reference-version-state'), node('h3', doc.title));
        const latest = doc.versions?.at(-1);
        const version = doc.revision && latest?.revision === doc.revision ? `v${latest.number}` : 'Nombor versi belum direkodkan';
        article.appendChild(node('p', `${version} · Dikemas kini: ${dates(doc.updatedAt)}`));
        if (/^[a-f0-9]{64}$/.test(doc.revision || '')) article.appendChild(node('p', `Cap jari fail: ${doc.revision.slice(0, 12)}`, 'reference-version-hash'));
        const actions = node('div', '', 'paper-actions');
        try {
            const url = new URL(doc.url);
            if (url.protocol === 'https:' && !url.username && !url.password) {
                const link = node('a', 'Buka sumber semasa');link.href = url.href;link.target = '_blank';link.rel = 'noopener noreferrer';actions.appendChild(link);
            }
        } catch { /* Invalid links are never rendered. */ }
        article.appendChild(actions);
        const details = node('details'), summary = node('summary', `Sejarah direkodkan (${doc.versions?.length || 0})`);
        details.appendChild(summary);
        if (!doc.versions?.length) details.appendChild(node('p', 'Sejarah bermula selepas indeks dibina dengan kawalan versi. Versi lama tidak direka daripada nama fail.'));
        else {
            if (doc.sourceState === 'live-unindexed') details.appendChild(node('p', 'Rekod di bawah ialah sejarah indeks terdahulu; ia belum mewakili fail Drive semasa.'));
            const list = node('ol');
            for (const v of [...doc.versions].reverse()) {
                const item = node('li');
                item.append(node('strong', `v${v.number} · ${dates(v.recordedAt)}`), node('p', v.title),
                    node('p', `Status rekod: ${statuses[v.status] || v.status} · Cap jari: ${v.revision.slice(0, 12)}`));
                if (Number.isInteger(v.changedUnits)) item.appendChild(node('p', `${v.changedUnits} halaman/slaid/bahagian teks berubah berbanding versi sebelumnya.`));
                list.appendChild(item);
            }
            details.appendChild(list);
        }
        article.appendChild(details);return article;
    }
    async function load() {
        controller?.abort();const active = new AbortController();controller = active;
        const timeout = setTimeout(() => active.abort(), 14000);
        status.textContent = 'Menyemak rekod versi…';results.replaceChildren();results.setAttribute('aria-busy', 'true');
        try {
            const response = await fetch('/api/document-versions?q=' + encodeURIComponent(search.value.trim()), {signal: active.signal, cache: 'no-store'});
            const data = await response.json();if (!response.ok) throw new Error(data.error || 'Rekod versi belum dapat dicapai.');
            if (!Array.isArray(data.documents)) throw new Error('Respons rekod versi tidak lengkap.');
            if (controller !== active) return;
            status.textContent = `${data.documents.length} daripada ${data.total} dokumen dipaparkan.${data.status === 'partial' ? ' Indeks RAG tidak tersedia; hanya katalog Drive dipaparkan.' : ''}`;
            if (data.total > 50) status.textContent += ' Perincikan carian untuk dokumen lain.';
            if (!data.documents.length) results.appendChild(node('p', 'Tiada dokumen sepadan. Cuba sebahagian tajuk atau kategori.'));
            for (const doc of data.documents) results.appendChild(card(doc));
        } catch (error) {
            if (controller !== active || !dialog.open) return;
            status.textContent = active.signal.aborted ? 'Semakan mengambil masa terlalu lama. Cuba semula.' : error.message;
            results.appendChild(button('Cuba semula', load));
        } finally {clearTimeout(timeout);if (controller === active) {controller = null;results.setAttribute('aria-busy', 'false');}}
    }
    function build() {
        dialog = node('dialog', '', 'paper-generator document-version-dialog');dialog.setAttribute('aria-labelledby', 'document-version-title');
        const header = node('header', '', 'paper-dialog-header'), brand = node('div');
        brand.appendChild(node('p', 'SARAH · KAWALAN VERSI', 'paper-eyebrow'));
        const title = node('h2', 'Versi dokumen rujukan');title.id = 'document-version-title';brand.appendChild(title);
        brand.appendChild(node('p', 'Kenal pasti sumber yang dibaca dan jejak perubahan yang direkodkan.'));
        header.append(brand, button('Tutup', () => dialog.close()));
        const toolbar = node('form', '', 'reference-version-toolbar');
        const label = node('label', 'Cari tajuk atau kategori');search = node('input');search.type = 'search';search.maxLength = 200;label.appendChild(search);
        const submit = node('button', 'Cari versi');submit.type = 'submit';toolbar.append(label, submit);
        toolbar.addEventListener('submit', e => {e.preventDefault();load();});
        toolbar.appendChild(button('Versi kertas kerja saya', () => {dialog.close();root.SarahPaperGenerator?.openVersions();}));
        const body = node('div', '', 'paper-dialog-body');status = node('p', '', 'reference-version-status');status.setAttribute('role', 'status');
        results = node('div', '', 'reference-version-results');body.append(status, results);
        const footer = node('footer', '', 'paper-dialog-footer');footer.appendChild(node('p', 'Nombor versi ialah rekod perubahan fail, bukan pengesahan kuat kuasa. Sejarah rujukan dikemas kini apabila indeks dibina; pautan sumber membuka fail semasa. Arkib penuh diurus pentadbir.'));
        dialog.append(header, toolbar, body, footer);document.body.appendChild(dialog);
        dialog.addEventListener('close', () => {controller?.abort();returnFocus?.focus();});
    }
    function open(query = '') {
        returnFocus = document.activeElement;if (!dialog) build();search.value = String(query).slice(0, 200);
        if (!dialog.open) dialog.showModal();search.focus();load();
    }
    function appendSource(element, source) {
        const version = Number.isInteger(source.version) ? `v${source.version}` : 'Versi sumber';
        const hash = /^[a-f0-9]{64}$/.test(source.revision || '') ? ` · ${source.revision.slice(0, 12)}` : '';
        const action = button(`${version}${hash} · Semak sejarah`, () => open(source.documentId || ''));
        action.className = 'sarah-version-link';element.appendChild(action);
    }
    root.SarahDocumentVersions = Object.freeze({open, appendSource});
})(globalThis);
