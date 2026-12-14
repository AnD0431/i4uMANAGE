import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import '../js/government-sources.js';
import '../js/universal-search-core.js';
import {createCatalogLoader, createUniversalSearch} from '../lib/sarah-universal-search.js';
import {createGovernmentLookup} from '../lib/sarah-government-links.js';
import {createRagRetriever} from '../lib/sarah-rag.js';
import handler from '../api/universal-search.js';
const core = globalThis.SarahUniversalCore;
const doc = (id, title, type = 'slide-kursus', extra = {}) => ({id, title, type, url: `https://drive.google.com/file/d/${id}/view`, kind: 'document', origin: 'Test', year: '2025', category: 'latihan', ...extra});
const catalog = documents => async () => ({documents, status: 'ready', failed: 0});
const emptyRag = async () => ({status: 'disabled', passages: []});
const env = {I4UMANAGE_GAS_URL: 'https://script.google.com/macros/s/test/exec', I4UMANAGE_DOC_SECRET: 'test-secret'};
const json = value => new Response(JSON.stringify(value), {headers: {'Content-Type': 'application/json'}});

test('natural Malay and English search extracts type and year, including default all selector', () => {
    const ms = core.parse({q: 'tolong cari slaid latihan 2025', type: 'all'});
    assert.equal(ms.type, 'slide-kursus');assert.equal(ms.year, '2025');assert.deepEqual(ms.terms, ['latihan']);
    const en = core.parse({q: 'find working papers training 2025'});
    assert.equal(en.type, 'kertas-kerja');assert.deepEqual(en.terms, ['latihan']);
    assert.equal(core.parse({q: 'AKD', type: 'all'}).type, 'akd');
    assert.equal(core.parse({q: 'punca kuasa'}).type, 'punca-kuasa');
});
test('ranking prefers exact title and accepts one typo, excludes unrelated and inactive docs', () => {
    const documents = [doc('1', 'Latihan keselamatan'),doc('2', 'Latihan keselamtaan'),doc('3', 'Astronomi galaksi'),doc('4', 'Latihan keselamatan', 'akd', {status: 'replaced'})];
    const hits = core.rank(documents, core.parse({q: 'latihan keselamatan'})).results;
    assert.equal(hits[0].id, '1');assert.equal(hits[1].approximate, true);assert.equal(hits.length, 2);
    assert.equal(core.near('1234', '1235'), false);assert.equal(core.near('jpa', 'jpn'), false);
    assert.equal(core.rank(documents, core.parse({q: 'zzzxqwerty'})).results.length, 0);
});
test('synonyms, explicit filters and deduplication keep only matching documents', () => {
    const a = doc('1', 'Latihan kewangan'), b = doc('2', 'Latihan kewangan', 'kertas-kerja'), duplicate = {...a, id:'alias', url:'https://drive.google.com/open?id=1'};
    const q = core.parse({q:'finance training', type:'slide-kursus', category:'latihan', year:'2025'});
    assert.deepEqual(core.rank([a,b,duplicate],q).results.map(d=>d.id), ['1']);
    assert.equal(core.rank([a,b],{...q,year:'2024'}).results.length,0);
    assert.equal(core.safeUrl('javascript:alert(1)'), null);assert.equal(core.safeUrl('https://secret@example.com'),null);
});
test('source filters do not lose a matching type when a URL exists in multiple categories', () => {
    const a = doc('1','Cuti rehat','punca-kuasa'), b = {...a, type:'portal'};
    assert.equal(core.rank([b,a],core.parse({q:'cuti',type:'punca-kuasa'})).results[0].type,'punca-kuasa');
});
test('bad, oversized, empty and invalid filter requests are rejected', () => {
    for (const input of [{q:''},{q:'x'.repeat(301)},{q:'cuti',type:'invalid'},{q:'cuti',type:'constructor'},{q:'cuti',category:'toString'},{q:'cuti',year:'1999'},{q:'cuti',page:-1},{q:'cuti',category:'invalid'}]) assert.throws(()=>core.parse(input));
});
test('catalogue merges 17 sources, limits concurrency to four, shares concurrent refresh and caches', async () => {
    let calls=0,active=0,max=0;
    const loader = createCatalogLoader({env,fetcher:async (_, options)=>{
        calls++;active++;max=Math.max(max,active);await new Promise(r=>setTimeout(r,2));active--;
        const job=JSON.parse(options.body);
        return json({success:true,documents:[{id:String(calls),name:'Latihan 2025',url:`https://example.gov.my/${job.type||'akd'}/${job.category||''}`} ]});
    }});
    const [a,b]=await Promise.all([loader(),loader()]);assert.equal(calls,17);assert.equal(max,4);assert.equal(a,b);assert.equal(a.documents.length,17);assert.equal(a.status,'ready');
    await loader();assert.equal(calls,17);
});
test('one failed source remains partial; timeout aborts and no secrets enter response', async () => {
    const loader=createCatalogLoader({env,timeoutMs:5,deadlineMs:20,fetcher:async(_,options)=>{
        const job=JSON.parse(options.body);
        if(job.source==='akd') return json({success:true,documents:[{id:'1',name:'AKD',url:'https://example.gov.my/a'}]});
        return new Promise((_,reject)=>{options.signal.addEventListener('abort',()=>reject(new Error('test-secret')),{once:true});});
    }});
    const result=await loader();assert.equal(result.status,'partial');assert.ok(result.failed>0);assert.ok(!JSON.stringify(result).includes('test-secret'));
});
test('disabled and completely failed catalogues are distinct from successful empty lists', async () => {
    assert.equal((await createCatalogLoader({env:{}})()).status,'disabled');
    assert.equal((await createCatalogLoader({env,fetcher:async()=>json({success:true,documents:[]})})()).status,'ready');
    assert.equal((await createCatalogLoader({env,fetcher:async()=>json({success:false})})()).status,'unavailable');
});
test('federation retains portal results and reports unavailable document sources', async () => {
    const search=createUniversalSearch({catalog:async()=>{throw new Error('secret');},retrieve:emptyRag});
    const result=await search({q:'JDN'});assert.ok(result.results.some(r=>/digital negara/i.test(r.title)));
    assert.equal(result.sources.catalog,'unavailable');assert.equal(result.sources.rag,'disabled');assert.ok(!JSON.stringify(result).includes('secret'));
});
test('body matches contain real excerpts and page locations; content beats duplicate metadata', async () => {
    const d=doc('x','Panduan dalaman','akd');
    const search=createUniversalSearch({catalog:catalog([d]),retrieve:async()=>({status:'ready',generatedAt:'2026-10-20',passages:[{...d,text:'Permohonan cuti rehat direkodkan oleh pegawai.',unit:'page',start:4,end:4,origin:'Indeks kandungan RAG'}]})});
    const result=await search({q:'cuti rehat'});assert.equal(result.results.length,1);assert.match(result.results[0].snippet,/Permohonan cuti/);assert.equal(result.results[0].location,'Halaman 4');assert.equal(result.results[0].match,'Petikan kandungan');
});
test('RAG custom search receives validated public index, and cached retrieval stays compatible', async () => {
    let calls=0;
    const retrieve=createRagRetriever({env:{SARAH_RAG_INDEX_URL:env.I4UMANAGE_GAS_URL,SARAH_RAG_TOKEN:'token'},fetcher:async()=>{calls++;return json({version:1,generatedAt:new Date().toISOString(),documents:[]});},searcher:(index,q)=>[{title:q,count:index.documents.length}]});
    const result=await retrieve('cuti');assert.equal(result.passages[0].title,'cuti');await retrieve('aset');assert.equal(calls,1);
});
test('pagination keeps stable results without leaking full body/index/credentials', async () => {
    const search=createUniversalSearch({catalog:catalog(Array.from({length:29},(_,i)=>doc(String(i),`Latihan ${String(i).padStart(2,'0')}`))),retrieve:emptyRag});
    const a=await search({q:'latihan',type:'slide-kursus'}),b=await search({q:'latihan',type:'slide-kursus',page:1});
    assert.equal(a.total,29);assert.equal(a.results.length,12);assert.ok(a.hasMore);assert.equal(new Set([...a.results,...b.results].map(r=>r.id)).size,24);
    assert.ok(!JSON.stringify(a).includes('titleWords'));assert.ok(!JSON.stringify(a).includes('bodyWords'));
});
test('API validation rejects incorrect methods and invalid inputs before source requests', async () => {
    const res={setHeader(){},status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
    await handler({method:'GET'},res);assert.equal(res.code,405);
    await handler({method:'POST',body:{q:'x'.repeat(400)},headers:{}},res);assert.equal(res.code,400);
});
test('all six pages load shared search scripts before chat and expose one action', () => {
    for (const file of ['index','akd','puncakuasa','slaid','kerja','document']) {
        const html=readFileSync(new URL(`../${file}.html`,import.meta.url),'utf8');
        assert.ok(html.includes('css/universal-search.css'));assert.ok(html.indexOf('js/universal-search.js')<html.indexOf('js/scripts.js'));
    }
    const js=readFileSync(new URL('../js/scripts.js',import.meta.url),'utf8');assert.match(js,/label: "Universal Smart Search"/);assert.match(js,/SarahUniversalCore\?\.isIntent/);
});
test('real RAG search supports title-only discovery, body excerpts, type filters and hidden archived records', async () => {
    const oldFetch=globalThis.fetch, oldUrl=process.env.SARAH_RAG_INDEX_URL,oldToken=process.env.SARAH_RAG_TOKEN;
    process.env.SARAH_RAG_INDEX_URL=env.I4UMANAGE_GAS_URL;process.env.SARAH_RAG_TOKEN='fixture-token';
    const entry=(id,type,title,text,status='reference')=>({id,type,title,url:`https://example.gov.my/${id}.pdf`,audience:'public',status,revision:'a'.repeat(64),chunks:[{id:'p1',text,unit:'page',start:2,end:2}]});
    globalThis.fetch=async()=>json({version:1,generatedAt:new Date().toISOString(),documents:[entry('a','akd','Panduan Inventori','Rekod aset disimpan oleh pegawai.'),entry('b','punca-kuasa','Pekeliling lama','Rekod aset lama.', 'archived')]});
    try {
        const search=createUniversalSearch({catalog:catalog([])});
        const title=await search({q:'inventori'});assert.equal(title.results[0].title,'Panduan Inventori');
        const body=await search({q:'rekod aset',type:'akd'});assert.equal(body.results.length,1);assert.equal(body.results[0].location,'Halaman 2');
        assert.equal((await search({q:'rekod aset',type:'slide-kursus'})).results.length,0);
    } finally {globalThis.fetch=oldFetch;if(oldUrl===undefined)delete process.env.SARAH_RAG_INDEX_URL;else process.env.SARAH_RAG_INDEX_URL=oldUrl;if(oldToken===undefined)delete process.env.SARAH_RAG_TOKEN;else process.env.SARAH_RAG_TOKEN=oldToken;}
});

test('Sarah recognises conversational library requests without using request words as search terms', () => {
    for (const [q, type, terms, year = ''] of [
        ['cari slide kursus dalam i4uManage', 'slide-kursus', []],
        ['boleh tak cari slide untuk kursus Excel?', 'slide-kursus', ['excel']],
        ['tunjuk slaid kursus analisis data', 'slide-kursus', ['analisis', 'data']],
        ['sy nk tgk kertas kerja Excel', 'kertas-kerja', ['excel']],
        ['Sarah, blh bg link kertas keje kat i4umanage x?', 'kertas-kerja', []],
        ['ada contoh kertas kerja tak?', 'kertas-kerja', []],
        ['senaraikan slaid kursus kewangan tahun 2025', 'slide-kursus', ['kewangan'], '2025'],
        ['tlg carik bahan kursus pengurusan aset dlm portal i4uManage', 'slide-kursus', ['pengurusan','aset']],
        ['nak tengok kertas kerja bengkel Excel', 'kertas-kerja', ['bengkel','excel']],
        ['Can you show me course slides on finance in i4uManage?', 'slide-kursus', ['kewangan']],
        ['Do you have any working papers on procurement?', 'kertas-kerja', ['perolehan']],
        ['slide kursus Excel', 'slide-kursus', ['excel']]
    ]) {
        assert.equal(core.isIntent(q), true, q);
        const parsed = core.parse({q});
        assert.equal(parsed.type, type, q);
        assert.equal(parsed.year, year, q);
        assert.deepEqual(parsed.terms, terms, q);
    }
    for (const q of ['boleh buatkan saya contoh kertas kerja?', 'saya nak jana kertas kerja kursus',
        'tolong semak kertas kerja ini', 'senaraikan isi penting dalam slaid kursus',
        'apa itu kertas kerja?', 'slaid kursus tu apa?', 'jangan cari slide kursus', 'ringkaskan slaid kursus kewangan',
        'can you write a sample working paper?', 'cari tarikh dalam kertas kerja ini']) {
        assert.equal(core.isIntent(q), false, q);
    }
});

test('mixed requests exclude AKD and portals, retain year and topic, and respect an explicit type', async () => {
    const search = createUniversalSearch({
        catalog: catalog([doc('s', 'Kewangan'), doc('k', 'Kewangan', 'kertas-kerja'), doc('a', 'Kewangan', 'akd'),
            doc('p', 'Kewangan', 'punca-kuasa'), doc('e', 'Excel'), doc('y', 'Kewangan', 'slide-kursus', {year:'2024'})]),
        retrieve: async () => ({status:'ready', passages:[doc('z', 'Kewangan', 'akd')]})
    });
    const q = 'carikan slide kursus atau kertas kerja dalam i4uManage';
    assert.equal((await search({q})).total, 4);
    const both = await search({q:q+' berkaitan kewangan 2025'});
    assert.deepEqual(both.results.map(d=>d.id).sort(), ['k','s']);
    assert.deepEqual((await search({q, type:'kertas-kerja'})).results.map(d=>d.id), ['k']);
    const finance = doc('f', 'Excel', 'slide-kursus', {category:'kewangan'});
    assert.equal(core.rank([finance],core.parse({q:'cari slide kursus latihan'})).results.length,0);
});

test('a scoped Drive search loads only requested folders and caches results independently of keywords', async () => {
    const calls = [];
    const loader = createCatalogLoader({env, fetcher:async (_,options) => {
        const job = JSON.parse(options.body);
        calls.push([job.type,job.category]);
        const id = job.type+'-'+job.category;
        return json({success:true,documents:[{id,name:'Bengkel Excel 2025',url:'https://drive.google.com/open?id='+id}]});
    }});
    const search = createUniversalSearch({catalog:loader,retrieve:emptyRag});
    const paper = await search({q:'ada kertas kerja kategori perolehan dan aset 2025 tak?'});
    assert.deepEqual(calls,[['kertas-kerja','perolehan-aset']]);
    assert.equal(paper.results[0].category,'perolehan-aset');
    const slides = await search({q:'tunjuk slide kursus Excel'});
    assert.equal(slides.total,8);
    assert.ok(calls.slice(1).every(([type])=>type==='slide-kursus'));
    await search({q:'nak slide kursus bengkel'});
    assert.equal(calls.length,9);
    assert.equal((await search({q:'ada kertas kerja tak?'})).total,8);
    assert.equal(calls.length,16);
});

test('simultaneous searches share folders and keep at most four Drive calls in flight', async () => {
    let calls=0, active=0, max=0;
    const loader = createCatalogLoader({env,fetcher:async () => {
        calls++;active++;max=Math.max(max,active);
        await new Promise(resolve=>setTimeout(resolve,2));
        active--;
        return json({success:true,documents:[]});
    }});
    await Promise.all(['cari slide kursus','cari kertas kerja','cari slaid dan kertas kerja','cari dokumen excel']
        .map(q=>loader(core.parse({q}))));
    assert.equal(calls,17);
    assert.equal(max,4);
});

test('chat uses search results and real links, preserving generation and file analysis', async () => {
    const vm = await import('node:vm');
    const source = readFileSync(new URL('../js/scripts.js',import.meta.url),'utf8');
    const frontend = readFileSync(new URL('../js/universal-search.js',import.meta.url),'utf8');
    const section = (start, end) => source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));
    const node = tag => ({tag, children:[], style:{}, classList:{remove(){}}, addEventListener(){},
        appendChild(child){this.children.push(child);}, append(...items){this.children.push(...items);}, replaceChildren(){this.children=[];}});
    const links = n => !n?.children ? [] : [...(n.tag==='a'?[n.href]:[]), ...n.children.flatMap(links)];
    const search = createUniversalSearch({catalog:catalog([doc('s','Excel'),doc('k','Excel','kertas-kerja')]),retrieve:emptyRag});
    for (const [message,attachment,outcome] of [
        ['nak tengok slide kursus Excel',false,doc('s').url],
        ['blh bg link web KKM tak?',false,'https://www.moh.gov.my/'],
        ['sy nk link website HRMIS',false,'https://hrmis2.eghrmis.gov.my/HRMISNET/Common/Main/Login.aspx'],
        ['kenapa portal HRMIS tak boleh login?',false,'chat'],
        ['ada tak contoh kertas kerja Excel?',false,doc('k').url],
        ['cari kertas kerja astronomi',false,'kerja.html'],
        ['cari slide kursus',false,'slaid.html'],
        ['saya nak buat kertas kerja Excel',false,'chat'],
        ['cari slide kursus Excel',true,'chat']
    ]) {
        const answer=node('div');
        const ctx=vm.createContext({
            URL, AbortController, clearTimeout(){},
            SarahUniversalCore:core, userData:{file:{data:attachment?'file':null}}, chatHistory:[],
            messageInput:node('input'), sendMessageButton:node('button'), fileUploadWrapper:node('div'), initialInputHeight:30,
            document:{createElement:node,querySelector:()=>null}, chatBody:{appendChild(){},scrollTo(){}},
            createMessageElement:()=>({...node('div'),querySelector:()=>answer}), getSarahThinkingState:()=>({}),
            trackSarahReading:()=>({showStart(){},dispose(){}}), revealSarahAnswer(){}, addSarahCopyButton(){},
            generateBotResponse(){answer.chat=true;}, console:{error(){}},
            fetch:async (path,options)=>{
                assert.equal(path,'/api/universal-search');
                if(outcome==='slaid.html') throw new Error('offline');
                return json(await search(JSON.parse(options.body)));
            }
        });
        // Run chat timers immediately but keep the network deadline separate.
        ctx.setTimeout=(fn,ms)=>{if(ms===600)fn();};
        vm.runInContext(frontend+'\n'+section('async function searchDocumentsForSarah(', '// Create message element')+
            section('const sendUserMessage =', '// Handle outgoing user')+'\nsendUserMessage('+JSON.stringify(message)+');', ctx);
        await new Promise(resolve=>setImmediate(resolve));
        if (outcome==='chat') assert.equal(answer.chat,true,message);
        else assert.deepEqual(links(answer),[outcome],message);
    }
});

test('official portal requests route independently of documents, analysis and general guidance', async () => {
    let otherCalls = 0;
    const unexpected = async () => { otherCalls++;throw new Error('unexpected'); };
    const search = createUniversalSearch({catalog:unexpected,retrieve:unexpected,lookup:createGovernmentLookup({env:{},fetcher:unexpected})});
    for (const [q,host] of [
        ['bg link website KKM', 'www.moh.gov.my'],
        ['nak pautan JKNT', 'jknterengganu.moh.gov.my'],
        ['boleh bagi link laman web rasmi JDN tak?', 'www.jdn.gov.my'],
        ['sy nk login HRMIS', 'hrmis2.eghrmis.gov.my'],
        ['can you send me the official website of JPJ?', 'www.jpj.gov.my'],
        ['bagi pautan SPA9', 'spa9.spa.gov.my'],
        ['nak link MyTax LHDN', 'mytax.hasil.gov.my'],
        ['website JPN Terengganu', 'jpnterengganu.moe.gov.my'],
        ['JPN MyKad link dia apa?', 'www.jpn.gov.my']
    ]) {
        assert.equal(core.isIntent(q),true,q);
        const data=await search({q});
        assert.equal(data.sources.portals,'directory',q);
        assert.equal(new URL(data.results[0].url).hostname,host,q);
    }
    for (const source of globalThis.SarahGovernmentSources.sources) {
        const data = await search({q:'bagi link '+source.name});
        assert.ok(data.results.some(r=>r.url===(core.governmentUrl(source.url)||core.governmentUrl(source.reference))),source.name);
    }
    assert.equal((await search({q:'senaraikan semua website kementerian'})).total,28);
    assert.equal((await search({q:'link JPN'})).sources.portals,'clarify');
    assert.equal((await search({q:'bagi link'})).total,0);
    assert.equal((await search({q:'link JPA dan KKM'})).total,2);
    assert.equal(otherCalls,0);
    for (const q of ['kenapa website JPJ tak boleh buka?', 'cara login portal SPA9', 'jangan bagi link JPA', 'buat website kerajaan']) {
        assert.equal(core.isIntent(q),false,q);
    }
    for (const q of ['bg link slaid kursus Excel','link kertas kerja latihan','cari link AKD 2026'])
        assert.equal(core.parse({q}).portalTopic,null,q);
});

test('Google lookup uses grounded official HTTPS links only and never follows arbitrary redirects', async () => {
    const calls=[];
    const redirect='https://vertexaisearch.cloud.google.com/grounding-api-redirect/';
    const lookup=createGovernmentLookup({env:{GEMINI_API_KEY:'test-key'},fetcher:async(url,options)=>{
        calls.push(url);
        if (url.startsWith(redirect)) {
            assert.equal(options.redirect,'manual');
            return new Response(null,{status:302,headers:{location:url.endsWith('ok')?'https://aduan.moh.gov.my/':'https://fake.gov.my.example.org/'}});
        }
        assert.equal(new URL(url).hostname,'generativelanguage.googleapis.com');
        const body=JSON.parse(options.body);
        assert.ok(body.tools[0].google_search);
        assert.equal(body.contents[0].parts[0].text,'site:gov.my aduan kkm');
        const urls=['https://aduan.moh.gov.my/','https://moh.gov.my.example.org/',redirect+'ok',redirect+'bad',
            'https://notgov.my/','http://www.moh.gov.my/','https://secret@www.moh.gov.my/','https://www.jpj.gov.my/'];
        return json({candidates:[{content:{parts:[{text:'https://invented.gov.my/'}]},groundingMetadata:{
            groundingChunks:urls.map(uri=>({web:{uri}})),groundingSupports:[{groundingChunkIndices:[0,1,2,3,4,5,6]}]
        }}]});
    }});
    const search=createUniversalSearch({lookup});
    const [a,b]=await Promise.all([search({q:'link portal aduan KKM'}),search({q:'nak website aduan KKM'})]);
    assert.equal(calls.length,3);
    assert.equal(a.sources.portals,'google');
    assert.deepEqual(a.results.map(d=>d.url),['https://aduan.moh.gov.my/']);
    assert.deepEqual(a.results,b.results);
    assert.ok(!JSON.stringify(a).includes('test-key'));
});

test('Google failure keeps direct directory matches and never invents a missing link', async () => {
    const lookup=createGovernmentLookup({env:{GEMINI_API_KEY:'fixture'},fetcher:async()=>{throw new Error('offline');}});
    const search=createUniversalSearch({lookup});
    const direct = await search({q:'Google link JDN'});
    assert.equal(direct.sources.portals,'unavailable');
    assert.equal(direct.results[0].url,'https://www.jdn.gov.my/');
    const unknown=await search({q:'website perkhidmatan contoh xyz'});
    assert.equal(unknown.total,0);
    assert.equal(unknown.sources.portals,'unavailable');
    const privateQuery = await search({q:'link perkhidmatan 0123456789'});
    assert.equal(privateQuery.sources.portals,'clarify');
});
