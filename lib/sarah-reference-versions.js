// Version numbers identify observed source revisions, never legal effective status.
export function validateVersions(doc) {
    if (doc.versions === undefined) return [];
    if (!Array.isArray(doc.versions) || !doc.versions.length || doc.versions.length > 40) throw new Error('Invalid version history');
    let last = 0;
    const entries = doc.versions.map(v => {
        if (!Number.isSafeInteger(v.number) || v.number < 1 || (last && v.number !== last + 1) ||
            !/^[a-f0-9]{64}$/.test(v.revision) || !Number.isFinite(Date.parse(v.recordedAt)) ||
            typeof v.title !== 'string' || v.title.length > 400 || !['reference', 'active', 'archived', 'replaced'].includes(v.status) ||
            (v.changedUnits !== null && (!Number.isInteger(v.changedUnits) || v.changedUnits < 0 || v.changedUnits > 4000))) throw new Error('Invalid version entry');
        last = v.number;
        return {number: v.number, revision: v.revision, recordedAt: v.recordedAt, title: v.title, status: v.status, changedUnits: v.changedUnits};
    });
    const latest = entries.at(-1);
    if (latest.revision !== doc.revision || latest.title !== doc.title || latest.status !== doc.status) throw new Error('Version does not match current document');
    return entries;
}

export function referenceRecord(doc) {
    return {documentId: doc.id, title: doc.title, type: doc.type, url: doc.url, status: doc.status,
        revision: doc.revision, updatedAt: doc.updatedAt || '', versionKey: doc.versionKey || doc.id,
        versions: doc.versions || [], sourceState: 'indexed'};
}

export function mergeLiveVersions(records, live) {
    const byId = new Map(records.map(d => [d.documentId, d]));
    if (live.status !== 'ready') return records.map(d => d.type === 'akd' ? {...d, sourceState: 'live-unavailable'} : d);
    const liveIds = new Set();
    for (const doc of live.documents) {
        const id = `akd:${doc.id}`; liveIds.add(id);
        const record = byId.get(id);
        // A matching timestamp links the index metadata to the live catalogue, not to legal validity.
        if (record && doc.updatedAt && record.updatedAt === doc.updatedAt) byId.set(id, {...record, sourceState: 'live-matched'});
        else byId.set(id, {documentId: id, title: doc.name, type: 'akd', url: doc.url, status: 'reference',
            revision: null, updatedAt: doc.updatedAt, versions: record?.versions || [], sourceState: 'live-unindexed', indexedRevision: record?.revision || null});
    }
    return [...byId.values()].map(d => d.type === 'akd' && !liveIds.has(d.documentId) ? {...d, sourceState: 'removed-from-live'} : d);
}
