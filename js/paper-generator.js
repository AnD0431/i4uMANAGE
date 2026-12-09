(function () {
    'use strict';
    const core = globalThis.SarahPaperCore, exporter = globalThis.SarahPaperExport;
    if (!core || !exporter) return;
    const STORAGE = 'i4u-sarah-paper-v2', VERSION_STORAGE = 'i4u-sarah-paper-history-v1';
    const versions = globalThis.SarahPaperVersions;
    if (!versions) return;
    let history = versions.empty(), historyRaw = null, storageBlocked = false, historyPanel, versionSelect, versionDiff, versionLabel;
    let dialog, form, step = 0, narrative = null, generatedForm = '', controller = null, returnFocus;
    let status, preview, editor, progress, total, panels, next, back, word, pdf, undo, regenerate;
    const $ = selector => dialog.querySelector(selector);
    function node(tag, text, className) { const el = document.createElement(tag); if (text) el.textContent = text; if (className) el.className = className; return el; }
    function button(text, action, className = '') { const el = node('button', text, className); el.type = 'button'; el.addEventListener('click', action); return el; }
    function notice(text, error = false) { status.textContent = text; status.classList.toggle('is-error', error); }
    function read() {
        const data = Object.fromEntries(core.fields.map(f => [f.key, form.elements[f.key].value]));
        data.hasBudget = form.elements.hasBudget.value === 'yes';
        data.costs = [...$('.paper-cost-rows').children].map(row => Object.fromEntries([...row.querySelectorAll('input')].map(input => [input.dataset.key, input.value])));
        return data;
    }
    function fingerprint(data) { return JSON.stringify(core.validate(data).value); }
    function currentBlocks() { return core.blocks(read(), narrative); }
    function refresh() {
        const raw = read(), checked = core.validate(raw);
        let cents = 0, validCosts = true;
        try {
            const rows = raw.hasBudget ? core.budget(raw.costs) : [];
            rows.forEach((row, i) => { $('.paper-cost-rows').children[i].querySelector('output').textContent = 'RM' + core.money(row.totalCents); });
            cents = rows.reduce((sum, r) => sum + r.totalCents, 0);
        } catch { validCosts = false; for (const row of $('.paper-cost-rows').children) row.querySelector('output').textContent = 'Semak nilai'; }
        total.textContent = validCosts ? `Jumlah anggaran: RM${core.money(cents)}` : 'Jumlah anggaran: semak nilai bajet';
        $('.paper-budget-fields').hidden = !raw.hasBudget;
        form.elements.funding.closest('label').hidden = !raw.hasBudget;
        form.elements.pol.closest('label').hidden = !raw.hasBudget;
        const stale = narrative && generatedForm !== fingerprint(raw);
        let ready = !checked.issues.length && !!narrative && !stale;
        if (ready) { try { core.validateNarrative(narrative); } catch { ready = false; } }
        word.disabled = pdf.disabled = !ready || !!controller;
        undo.disabled = !!controller;
        if (versionLabel) {
            let unchanged = false;
            try {unchanged = JSON.stringify(history.revisions.at(-1)?.snapshot) === JSON.stringify(currentSnapshot());} catch { /* Invalid edits stay unsaved. */ }
            versionLabel.textContent = history.revisions.length ? `Versi v${history.revisions.at(-1).number}${unchanged ? ' · Disimpan' : ' · Ada perubahan belum disimpan'}` : 'Belum ada versi disimpan';
        }
        regenerate.disabled = !!controller;
        if (step === 3) {
            if (ready) preview.innerHTML = exporter.html(currentBlocks());
            else preview.textContent = stale ? 'Maklumat program telah berubah. Jana semula draf supaya huraian sepadan sebelum eksport.' : 'Lengkapkan maklumat dan huraian draf untuk melihat pratonton.';
        }
        progress.textContent = `${core.fields.filter(f => f.required && raw[f.key].trim()).length} / ${core.fields.filter(f => f.required).length} maklumat wajib diisi`;
    }
    function setStep(index) {
        step = index;
        panels.forEach((panel, i) => panel.hidden = i !== index);
        dialog.querySelectorAll('.paper-step').forEach((tab, i) => {tab.setAttribute('aria-current', i === index ? 'step' : 'false'); tab.disabled = !!controller || (i === 3 && !narrative);});
        back.hidden = index === 0; back.disabled = !!controller;
        next.hidden = index === 3; next.textContent = index === 2 ? 'Jana draf dengan Sarah' : 'Seterusnya';
        $('.paper-export-actions').hidden = index !== 3;
        $('.paper-dialog-body').scrollTop = 0;
        refresh();
        panels[index].querySelector('h3')?.focus();
    }
    function showIssues(issues) {
        for (const el of form.querySelectorAll('[aria-invalid]')) el.removeAttribute('aria-invalid');
        for (const issue of issues) form.elements[issue.key]?.setAttribute('aria-invalid', 'true');
        setStep(issues[0].step);
        notice(issues.map(i => i.message).join(' '), true);
        (form.elements[issues[0].key] || $('.paper-cost-rows input'))?.focus();
    }
    function costRow(data = {item: '', quantity: '1', multiplier: '1', rate: ''}) {
        const row = node('div', '', 'paper-cost-row');
        for (const [key, label] of [['item', 'Perkara'], ['quantity', 'Kuantiti'], ['multiplier', 'Kekerapan / hari'], ['rate', 'Kadar seunit (RM)']]) {
            const wrapper = node('label', label), input = node('input'); input.dataset.key = key; input.value = String(data[key] ?? '');
            input.type = key === 'item' ? 'text' : 'number';input.maxLength = key === 'item' ? 200 : 10;
            if (key !== 'item') {input.min = key === 'rate' ? '0' : '1';input.step = key === 'rate' ? '0.01' : '1';input.max = key === 'rate' ? '100000' : key === 'quantity' ? '10000' : '365';}
            wrapper.appendChild(input);row.appendChild(wrapper);
        }
        const value = node('output', 'RM0.00'); row.appendChild(value);
        row.appendChild(button('Buang', () => {row.remove();refresh();}, 'paper-remove'));
        $('.paper-cost-rows').appendChild(row);
    }
    function renderEditor() {
        editor.replaceChildren();
        for (const [key, label] of core.narrativeFields) {
            const wrapper = node('label', label), input = node('textarea');input.value = narrative[key];input.maxLength = 6000;input.rows = key === 'background' ? 6 : 4;
            input.addEventListener('input', () => {narrative[key] = input.value;refresh();});wrapper.appendChild(input);editor.appendChild(wrapper);
        }
    }
    function busy(active) {
        dialog.setAttribute('aria-busy', String(active));
        for (const control of dialog.querySelectorAll('input, textarea, select, button')) control.disabled = active;
        $('#paper-close').disabled = false;
        $('#paper-cancel-generation').hidden = !active; $('#paper-cancel-generation').disabled = false;
        if (!active) setStep(step);
    }
    async function generate() {
        if (controller) return;
        const checked = core.validate(read());
        if (checked.issues.length) return showIssues(checked.issues);
        const requestForm = checked.value;
        try { checkpoint('Sebelum penjanaan'); } catch (error) { return notice(error.message, true); }
        controller = new AbortController(); const active = controller;
        const timeout = setTimeout(() => active.abort('timeout'), 58000);
        busy(true);notice('Sarah sedang menyediakan huraian kertas kerja. Maklumat dan bajet anda dikekalkan.');
        try {
            const response = await fetch('/api/generate-paper', {method: 'POST', headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({form: requestForm}), signal: active.signal, cache: 'no-store'});
            let data;try {data = await response.json();} catch {throw new Error('Respons server tidak lengkap. Borang anda masih ada; cuba semula.');}
            if (!response.ok) throw new Error(data.error?.message || 'Draf belum dapat dijana. Cuba semula sebentar.');
            const fresh = core.validateNarrative(data.narrative);
            narrative = fresh;generatedForm = fingerprint(requestForm);renderEditor();
            try { checkpoint('Draf dijana oleh Sarah'); notice('Draf siap dan versi disimpan. Semak fakta sebelum muat turun.'); }
            catch (error) { notice('Draf siap tetapi versi belum disimpan: ' + error.message, true); }
            step = 3;
        } catch (error) {
            notice(active.signal.aborted ? 'Penjanaan dihentikan atau tamat masa. Borang dan draf terdahulu masih ada.' : error.message, true);
        } finally {clearTimeout(timeout);controller = null;busy(false);}
    }
    function fill(data) {
        for (const field of core.fields) form.elements[field.key].value = typeof data?.[field.key] === 'string' ? data[field.key].slice(0, field.max) : '';
        form.elements.hasBudget.value = data?.hasBudget === false ? 'no' : 'yes';
        $('.paper-cost-rows').replaceChildren();
        for (const cost of (Array.isArray(data?.costs) ? data.costs.slice(0, 20) : [{}])) costRow(cost);
    }
    function currentSnapshot() { return versions.snapshot({form: read(), narrative, generatedForm}); }
    function persist(nextHistory) {
        if (storageBlocked) throw new Error('Sejarah tersimpan tidak dapat dibaca. Muat semula atau padam simpanan selepas membuat sandaran.');
        if (localStorage.getItem(VERSION_STORAGE) !== historyRaw) throw new Error('Versi berubah dalam tab lain. Muat turun sandaran kerja ini sebelum memuat semula halaman.');
        const nextRaw = JSON.stringify(versions.validate(nextHistory));
        localStorage.setItem(VERSION_STORAGE, nextRaw);
        historyRaw = nextRaw; history = nextHistory;
    }
    function checkpoint(note) {
        try { persist(versions.append(history, currentSnapshot(), note)); }
        catch (error) { throw new Error(error.name === 'QuotaExceededError' ? 'Ruang pelayar penuh. Muat turun sandaran; draf semasa masih ada.' : error.message); }
        renderHistory(); refresh();
    }
    function save() {
        try { checkpoint('Simpanan pengguna'); notice(`Versi v${history.revisions.at(-1).number} disimpan pada pelayar ini.`); }
        catch (error) { notice(error.message, true); }
    }
    function loadSnapshot(value) {
        const restored = versions.snapshot(value);
        fill(restored.form); narrative = restored.narrative; generatedForm = restored.generatedForm;
        if (narrative) renderEditor(); else editor.replaceChildren();
    }
    function restore() {
        try {
            historyRaw = localStorage.getItem(VERSION_STORAGE);
            if (historyRaw) {
                if (historyRaw.length > versions.MAX_BYTES) throw new Error('Sejarah terlalu besar.');
                history = versions.validate(JSON.parse(historyRaw));
                if (history.revisions.length) loadSnapshot(history.revisions.at(-1).snapshot);
                notice('Versi terakhir dimuatkan. Sejarah versi tersedia pada pelayar ini.');
            } else {
                const raw = localStorage.getItem(STORAGE); if (!raw) return;
                if (raw.length > 100000) throw new Error('Draf lama terlalu besar.');
                const old = JSON.parse(raw); if (old.version !== 2) throw new Error('Format draf lama tidak sah.');
                loadSnapshot(old); persist(versions.append(history, currentSnapshot(), 'Draf lama dipindahkan'));
                notice('Draf lama dipindahkan sebagai versi v1.');
            }
        } catch (error) { storageBlocked = true; notice('Simpanan tidak dapat dimuatkan: ' + error.message, true); }
        renderHistory();
    }
    function compareVersion() {
        versionDiff.replaceChildren();
        const selected = history.revisions.find(r => r.number === Number(versionSelect.value));
        if (!selected) { versionDiff.appendChild(node('p', 'Simpan draf untuk memulakan sejarah versi.')); return; }
        const changes = versions.diff(selected.snapshot, currentSnapshot());
        versionDiff.appendChild(node('p', `v${selected.number} → draf semasa: ${changes.length} bahagian berubah.`));
        for (const change of changes) {
            const detail = node('details'), summary = node('summary', change.label), columns = node('div', '', 'paper-version-diff');
            for (const [title, value] of [[`v${selected.number}`, change.before], ['Draf semasa', change.after]]) {
                const column = node('div');column.append(node('strong', title), node('p', value || '(Kosong)'));columns.appendChild(column);
            }
            detail.append(summary, columns);versionDiff.appendChild(detail);
        }
    }
    function renderHistory() {
        if (!versionSelect) return;
        const selected = versionSelect.value;
        versionSelect.replaceChildren();
        for (const revision of [...history.revisions].reverse()) {
            const option = node('option', `v${revision.number} · ${new Date(revision.createdAt).toLocaleString('ms-MY')} · ${revision.note}`);
            option.value = revision.number;versionSelect.appendChild(option);
        }
        if (history.revisions.some(r => String(r.number) === selected)) versionSelect.value = selected;
        compareVersion();
    }
    function restoreVersion() {
        const selected = history.revisions.find(r => r.number === Number(versionSelect.value));
        if (!selected) return notice('Pilih versi yang disimpan dahulu.', true);
        try {
            // Save unsaved edits and restoration together; a failed write changes neither UI nor history.
            let nextHistory = versions.append(history, currentSnapshot(), 'Sebelum pemulihan');
            nextHistory = versions.append(nextHistory, selected.snapshot, `Dipulihkan daripada v${selected.number}`, {restoredFrom: selected.number});
            persist(nextHistory);loadSnapshot(selected.snapshot);renderHistory();setStep(narrative ? 3 : 0);
            notice(`v${selected.number} dipulihkan. Versi aktif v${history.revisions.at(-1).number}; sejarah terdahulu dikekalkan.`);
        } catch (error) { notice(error.message, true); }
    }
    function backup() {
        try {
            const data = {schema: 'sarah-paper-backup-1', history: versions.validate(history), working: currentSnapshot()};
            exporter.download(new Blob([JSON.stringify(data, null, 2)], {type: 'application/json'}), core.filename(read().title) + '-sejarah.json');
            notice('Sandaran mengandungi sejarah dan draf semasa, termasuk perubahan belum disimpan.');
        } catch (error) { notice(error.message, true); }
    }
    async function importBackup(file) {
        if (!file) return;
        try {
            if (file.size > versions.MAX_BYTES + 120000) throw new Error('Sandaran terlalu besar.');
            const data = JSON.parse(await file.text());
            if (data.schema !== 'sarah-paper-backup-1') throw new Error('Format sandaran tidak sah.');
            let imported = versions.validate(data.history);
            imported = versions.append(imported, data.working, 'Draf daripada sandaran');
            if (!imported.revisions.length) throw new Error('Sandaran kosong.');
            if (!confirm('Gantikan sejarah peranti ini dengan sandaran yang dipilih? Muat turun sandaran semasa dahulu jika diperlukan.')) return;
            persist(imported);loadSnapshot(imported.revisions.at(-1).snapshot);renderHistory();setStep(narrative ? 3 : 0);
            notice('Sandaran dipulihkan pada pelayar ini.');
        } catch (error) { notice('Sandaran tidak diimport: ' + error.message, true); }
    }
    function build() {
        dialog = node('dialog', '', 'paper-generator');dialog.setAttribute('aria-labelledby', 'paper-generator-title');
        const header = node('header', '', 'paper-dialog-header');
        const brand = node('div');brand.appendChild(node('p', 'SARAH · i4uManage', 'paper-eyebrow'));
        const title = node('h2', 'AI Document Generator 2.0');title.id = 'paper-generator-title';brand.appendChild(title);
        brand.appendChild(node('p', 'Kertas kerja JKNT · Isi maklumat, semak draf, kemudian eksport.'));
        const close = button('Tutup', () => dialog.close());close.id = 'paper-close';header.append(brand, close);dialog.appendChild(header);
        const nav = node('nav', '', 'paper-steps');nav.setAttribute('aria-label', 'Langkah penjanaan');
        ['Program', 'Pelaksanaan', 'Bajet', 'Semak draf'].forEach((label, index) => {
            const tab = button(`${index + 1}. ${label}`, () => {
                const issues = core.validate(read()).issues.filter(i => i.step < index);
                if (index > step && issues.length) return showIssues(issues);
                setStep(index);
            }, 'paper-step');nav.appendChild(tab);
        });dialog.appendChild(nav);
        const body = node('div', '', 'paper-dialog-body');form = node('form');form.noValidate = true;
        form.addEventListener('submit', e => {e.preventDefault();if (step < 2) next.click();else if (step === 2) generate();});
        panels = ['Maklumat program', 'Pasukan dan peserta', 'Peruntukan dan bajet', 'Sunting dan semak draf'].map(title => {
            const section = node('section', '', 'paper-panel');const h3 = node('h3', title);h3.tabIndex = -1;section.appendChild(h3);form.appendChild(section);return section;
        });
        for (let i = 0; i < 3; i++) panels[i].appendChild(node('div', '', 'paper-fields'));
        for (const field of core.fields) {
            const wrapper = node('label', field.label + (field.required ? ' *' : ''));
            let input;
            if (field.key === 'pol') {
                input = node('select');for (const text of ['', 'Ya', 'Tidak', 'Belum ditentukan']) {const option = node('option', text || 'Pilih status');option.value = text;input.appendChild(option);}
            } else if (field.max > 400) {input = node('textarea');input.rows = 3;wrapper.className = 'paper-wide';}
            else {input = node('input');input.type = ['date', 'endDate'].includes(field.key) ? 'date' : field.key === 'time' ? 'time' : field.key === 'participants' ? 'number' : 'text';}
            input.name = field.key;input.id = `paper-${field.key}`;input.required = field.required;input.maxLength = field.max;
            if (field.key === 'participants') {input.min = '1';input.max = '100000';input.step = '1';}
            wrapper.appendChild(input);panels[field.step].querySelector('.paper-fields').appendChild(wrapper);
        }
        const financeLabel = node('label', 'Adakah program melibatkan perbelanjaan?');const finance = node('select');finance.name = 'hasBudget';
        for (const [value, label] of [['yes', 'Ya — isi anggaran bajet'], ['no', 'Tidak — tanpa implikasi kewangan']]) {const option = node('option', label);option.value = value;finance.appendChild(option);}
        financeLabel.appendChild(finance);panels[2].insertBefore(financeLabel, panels[2].querySelector('.paper-fields'));
        const budget = node('div', '', 'paper-budget-fields');budget.appendChild(node('p', 'Jumlah = kuantiti × kekerapan/hari × kadar. Anggaran pengguna; bukan pengesahan kadar elaun.'));
        budget.appendChild(node('div', '', 'paper-cost-rows'));
        budget.appendChild(button('+ Tambah perkara', () => {if ($('.paper-cost-rows').children.length >= 20) return notice('Maksimum 20 perkara bajet.', true);costRow();refresh();}));
        panels[2].appendChild(budget);total = node('p', 'Jumlah anggaran: RM0.00', 'paper-total');total.setAttribute('aria-live', 'polite');panels[2].appendChild(total);
        const review = node('div', '', 'paper-review');editor = node('div', '', 'paper-editor');preview = node('article', '', 'paper-preview');preview.setAttribute('aria-label', 'Pratonton kertas kerja');review.append(editor, preview);panels[3].appendChild(review);
        panels[3].insertBefore(node('p', 'DRAF UNTUK SEMAKAN · Huraian boleh disunting. Untuk mengubah fakta atau bajet, kembali ke borang dan jana semula.', 'paper-draft-note'), review);
        historyPanel = node('section', '', 'paper-version-panel');historyPanel.hidden = true;
        historyPanel.appendChild(node('h3', 'Sejarah versi kertas kerja'));
        historyPanel.appendChild(node('p', 'Bandingkan versi tersimpan dengan draf semasa. Pemulihan mencipta versi baharu.'));
        const selectLabel = node('label', 'Pilih versi');versionSelect = node('select');versionSelect.addEventListener('change', compareVersion);selectLabel.appendChild(versionSelect);
        const versionActions = node('div', '', 'paper-actions');
        const backupInput = node('input');backupInput.type = 'file';backupInput.accept = '.json,application/json';backupInput.hidden = true;
        backupInput.addEventListener('change', () => {importBackup(backupInput.files[0]);backupInput.value = '';});
        versionActions.append(button('Bandingkan dengan draf semasa', compareVersion), button('Pulihkan versi dipilih', restoreVersion), button('Muat turun sandaran', backup), button('Import sandaran', () => backupInput.click()));
        versionDiff = node('div', '', 'paper-version-changes');versionDiff.setAttribute('aria-live', 'polite');
        historyPanel.append(selectLabel, versionActions, backupInput, versionDiff);
        body.append(historyPanel, form);dialog.appendChild(body);
        const footer = node('footer', '', 'paper-dialog-footer');progress = node('p', '', 'paper-progress');status = node('p', '', 'paper-status');status.setAttribute('role', 'status');status.setAttribute('aria-live', 'polite');footer.append(progress, status);
        const actions = node('div', '', 'paper-actions');back = button('Kembali', () => setStep(Math.max(0, step - 1)));
        const saveButton = button('Simpan versi', save);
        versionLabel = node('p', '', 'paper-version-label');footer.prepend(versionLabel);saveButton.title = 'Simpan pada pelayar peranti ini sahaja';
        next = button('Seterusnya', () => {const issues = core.validate(read()).issues.filter(i => i.step <= step);if (issues.length) return showIssues(issues);if (step === 2) generate();else setStep(step + 1);}, 'paper-primary');
        const cancel = button('Hentikan penjanaan', () => controller?.abort());cancel.id = 'paper-cancel-generation';cancel.hidden = true;
        const exportActions = node('div', '', 'paper-export-actions');
        word = button('Muat turun Word', async () => {
            word.disabled = true;
            try {
                checkpoint('Eksport Word');word.disabled = true;const number = history.revisions.at(-1).number;
                const blocks = currentBlocks(), filename = core.filename(read().title) + `-v${number}.docx`;
                exporter.download(await exporter.docxBlob(blocks), filename);notice(`Fail Word v${number} telah disediakan.`);
            } catch (error) {notice(error.message, true);} finally {refresh();}
        }, 'paper-primary');
        pdf = button('Cetak / PDF', () => {try {checkpoint('Eksport PDF');exporter.printDocument(currentBlocks(), read().title + ' — v' + history.revisions.at(-1).number);notice('Dalam tetingkap cetakan, klik Cetak / Simpan sebagai PDF dan pilih Save as PDF.');} catch (error) {notice(error.message, true);}});
        undo = button('Sejarah versi', () => {historyPanel.hidden = !historyPanel.hidden;renderHistory();if (!historyPanel.hidden) {historyPanel.scrollIntoView({block: 'start'});versionSelect.focus();}});
        regenerate = button('Jana semula', generate);
        exportActions.append(regenerate, word, pdf);actions.append(back, saveButton, undo, cancel, next, exportActions);footer.appendChild(actions);
        const storageNote = node('div', '', 'paper-storage-note');storageNote.appendChild(node('span', 'Simpanan draf hanya pada pelayar ini. '));
        storageNote.appendChild(button('Padam simpanan peranti', () => {
            if (!confirm('Padam semua versi yang disimpan pada pelayar ini? Muat turun sandaran dahulu jika diperlukan. Draf terbuka kekal dalam tetingkap.')) return;
            try {localStorage.removeItem(VERSION_STORAGE);localStorage.removeItem(STORAGE);history = versions.empty();historyRaw = null;storageBlocked = false;renderHistory();refresh();notice('Sejarah peranti dipadam. Draf terbuka masih ada.');}
            catch {notice('Simpanan tidak dapat dipadam.', true);}
        }));footer.appendChild(storageNote);dialog.appendChild(footer);
        form.addEventListener('input', () => {notice('');refresh();});form.addEventListener('change', refresh);
        dialog.addEventListener('close', () => {controller?.abort();returnFocus?.focus();});
        document.body.appendChild(dialog);costRow();restore();setStep(0);
    }
    globalThis.SarahPaperGenerator = {open() {
        returnFocus = document.activeElement;
        if (!dialog) build();
        if (!dialog.open) dialog.showModal();
        if (!controller) setStep(step);
    }, openVersions() { this.open();historyPanel.hidden = false;renderHistory();historyPanel.scrollIntoView({block: 'start'});versionSelect.focus(); }};
})();
