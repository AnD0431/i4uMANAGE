/* Immutable checkpoints for the active paper. No model calls or cloud storage. */
(function (root) {
    'use strict';
    const core = root.SarahPaperCore;
    const MAX_VERSIONS = 40, MAX_BYTES = 2500000;
    function snapshot(input) {
        if (!input || typeof input.form !== 'object' || !input.form) throw new Error('Draf tidak sah.');
        const form = {};
        for (const field of core.fields) {
            const value = input.form[field.key] ?? '';
            if (typeof value !== 'string' || value.length > field.max) throw new Error('Maklumat draf melebihi had.');
            form[field.key] = value;
        }
        if (typeof input.form.hasBudget !== 'boolean' || !Array.isArray(input.form.costs) || input.form.costs.length > 20) throw new Error('Bajet draf tidak sah.');
        form.hasBudget = input.form.hasBudget;
        form.costs = input.form.costs.map(row => Object.fromEntries(['item', 'quantity', 'multiplier', 'rate'].map(key => {
            const value = String(row?.[key] ?? '');
            if (value.length > (key === 'item' ? 200 : 20)) throw new Error('Nilai bajet terlalu panjang.');
            return [key, value];
        })));
        const narrative = input.narrative == null ? null : Object.fromEntries(core.narrativeFields.map(([key]) => {
            const value = input.narrative[key];
            // Empty text is a valid editing checkpoint, though it cannot be exported.
            if (typeof value !== 'string' || value.length > 6000) throw new Error('Huraian draf tidak sah.');
            return [key, value];
        }));
        const generatedForm = input.generatedForm || '';
        if (typeof generatedForm !== 'string' || generatedForm.length > 40000) throw new Error('Rujukan borang tidak sah.');
        if (generatedForm) {
            const check = core.validate(JSON.parse(generatedForm));
            if (check.issues.length || JSON.stringify(check.value) !== generatedForm) throw new Error('Rujukan borang tidak sah.');
        }
        return {form, narrative, generatedForm};
    }
    function empty() { return {schema: 1, revisions: []}; }
    function validate(input) {
        if (input?.schema !== 1 || !Array.isArray(input.revisions) || input.revisions.length > MAX_VERSIONS) throw new Error('Sejarah versi tidak sah.');
        const revisions = input.revisions.map((r, i) => {
            if (r?.number !== i + 1 || r.parent !== (i || null) || !Number.isFinite(Date.parse(r.createdAt)) ||
                typeof r.note !== 'string' || r.note.length > 160 ||
                (r.restoredFrom != null && (!Number.isInteger(r.restoredFrom) || r.restoredFrom < 1 || r.restoredFrom > i))) throw new Error('Rekod versi tidak sah.');
            return {number: r.number, parent: r.parent, restoredFrom: r.restoredFrom ?? null, createdAt: r.createdAt, note: r.note, snapshot: snapshot(r.snapshot)};
        });
        const result = {schema: 1, revisions};
        if (JSON.stringify(result).length > MAX_BYTES) throw new Error('Sejarah versi terlalu besar.');
        return result;
    }
    function append(history, value, note = 'Simpanan pengguna', {now = new Date().toISOString(), restoredFrom = null} = {}) {
        const result = validate(history), current = snapshot(value), last = result.revisions.at(-1);
        if (last && JSON.stringify(last.snapshot) === JSON.stringify(current)) return result;
        if (result.revisions.length >= MAX_VERSIONS) throw new Error('Had 40 versi dicapai. Muat turun sandaran sebelum memulakan sejarah baharu.');
        result.revisions.push({number: result.revisions.length + 1, parent: last?.number || null, restoredFrom, createdAt: now,
            note: String(note).slice(0, 160), snapshot: current});
        return validate(result);
    }
    function diff(before, after) {
        const a = snapshot(before), b = snapshot(after), changes = [];
        for (const field of core.fields) if (a.form[field.key] !== b.form[field.key]) changes.push({label: field.label, before: a.form[field.key], after: b.form[field.key]});
        const budget = form => form.hasBudget ? form.costs.map(r => `${r.item}: ${r.quantity} × ${r.multiplier} × RM${r.rate}`).join('\n') : 'Tanpa perbelanjaan';
        if (budget(a.form) !== budget(b.form)) changes.push({label: 'Bajet', before: budget(a.form), after: budget(b.form)});
        for (const [key, label] of core.narrativeFields) if (a.narrative?.[key] !== b.narrative?.[key]) changes.push({label: `Huraian — ${label}`, before: a.narrative?.[key] || '', after: b.narrative?.[key] || ''});
        return changes;
    }
    root.SarahPaperVersions = Object.freeze({empty, validate, snapshot, append, diff, MAX_BYTES});
})(globalThis);
