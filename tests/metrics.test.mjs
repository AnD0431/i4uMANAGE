import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {randomUUID} from 'node:crypto';
import metrics from '../api/metrics.js';

const file = name => readFileSync(new URL('../'+name,import.meta.url),'utf8');
const client = file('js/metrics.js');
const gas = file('scripts/i4umanage-visits.gs');
const settle = () => new Promise(resolve=>setImmediate(resolve));

function appsScript(initialState=null) {
    let saved = initialState === null ? null : JSON.stringify(initialState), held = false;
    const lock = {tryLock(){assert.equal(held,false);return held=true;},hasLock:()=>held,releaseLock(){held=false;}};
    const props = {getProperty:()=>saved,setProperty(k,v){assert.ok(held);assert.ok(v.length<9000);saved=v;}};
    const ctx = vm.createContext({
        ContentService:{MimeType:{JSON:'json'},createTextOutput:value=>({setMimeType:()=>JSON.parse(value)})},
        LockService:{getScriptLock:()=>lock},PropertiesService:{getScriptProperties:()=>props}
    });
    vm.runInContext(gas,ctx);
    return body => ctx.i4uVisitMetrics_(body);
}

test('a second visit counts again, repeated writes and live reads do not',()=>{
    const call=appsScript(), read={source:'visits',event:'read'};
    const post={source:'visits',event:'visit',visitId:randomUUID()};
    assert.equal(call(read).totalVisits,1589);
    assert.equal(call(post).totalVisits,1590);
    assert.equal(call(post).totalVisits,1590);
    assert.equal(call({...post,visitId:randomUUID()}).totalVisits,1591);
    assert.equal(call({...post,visitId:'x'}).success,false);
    assert.equal(call(read).totalVisits,1591);
    for(let n=0;n<200;n++) call({...post,visitId:randomUUID()});
    assert.equal(call(read).totalVisits,1791);
});

test('opening balance preserves existing visits and replay protection across updates',()=>{
    const visitId = randomUUID();
    const read = {source:'visits',event:'read'};
    const post = {source:'visits',event:'visit',visitId};
    for (const [state,expected] of [
        [{total:73},1589],
        [{total:1589},1589],
        [{total:2010},2010],
        [{total:80,openingAdjustment:1516},1596]
    ]) {
        const call=appsScript({...state,recent:[visitId]});
        assert.equal(call(read).totalVisits,expected);
        assert.equal(call(post).totalVisits,expected);
        assert.equal(call({...post,visitId:randomUUID()}).totalVisits,expected+1);
        assert.equal(call(read).totalVisits,expected+1);
    }
});

test('visit API validates the event, shares reads, invalidates cache and keeps live totals separate',async t=>{
    const gasHandler=appsScript(), originals={...process.env};
    const oldFetch=globalThis.fetch;
    t.after(()=>{globalThis.fetch=oldFetch;for(const name of ['I4UMANAGE_GAS_URL','I4UMANAGE_DOC_SECRET']){
        if(originals[name]===undefined) delete process.env[name];else process.env[name]=originals[name];
    }});
    process.env.I4UMANAGE_GAS_URL='https://script.google.com/macros/s/test/exec';
    process.env.I4UMANAGE_DOC_SECRET='test-secret';
    let calls=0;
    globalThis.fetch=async(_,options)=>{
        calls++;
        const body=JSON.parse(options.body);
        assert.equal(body.token,'test-secret');
        return Response.json(body.source==='visits'?gasHandler(body):{success:true,totalUsers:251,documentOpens:40});
    };
    async function request(method,body,scope='visits'){
        const res={setHeader(){},status(n){this.code=n;return this;},json(data){this.data=data;return this;}};
        await metrics({method,body,query:{scope}},res);
        assert.ok(!JSON.stringify(res).includes('test-secret'));
        return res;
    }
    assert.equal((await request('POST',{event:'visitor'})).code,400);
    assert.equal((await request('POST',{event:'visit',visitId:'invalid'})).code,400);
    assert.equal((await request('DELETE')).code,405);
    assert.equal(calls,0);
    const [a,b]=await Promise.all([request('GET'),request('GET')]);
    assert.equal(a.data.totalVisits,1589);assert.equal(b.data.totalVisits,1589);assert.equal(calls,1);
    const write={event:'visit',visitId:randomUUID()};
    assert.equal((await request('POST',write)).data.totalVisits,1590);
    assert.equal((await request('GET')).data.totalVisits,1590);
    assert.equal((await request('POST',write)).data.totalVisits,1590);
    assert.equal((await request('GET',null,'')).data.totalUsers,251);
    globalThis.fetch=async()=>Response.json({success:true,totalUsers:251});
    assert.equal((await request('GET')).code,503);
});

function page({storage=new Map(),type='navigate',referrer='',panel=true,hidden=false}={}){
    const calls=[],events={},timers=new Map(),badge={dataset:{}},number={textContent:'—'};
    const doc={hidden,referrer,readyState:'loading',addEventListener:(name,cb)=>events[name]=cb,
        querySelector:s=>s==='[data-live-visits]'&&panel?badge:null,
        querySelectorAll:s=>s.includes('totalVisits')?[number]:[]};
    const state={storage,calls,events,timers,doc,badge,number,total:1589};
    const ctx=vm.createContext({AbortController,console,URL,crypto:{randomUUID},document:doc,
        location:{origin:'https://site.test'},window:{addEventListener:doc.addEventListener},
        sessionStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},
        performance:{getEntriesByType:()=>[{type}]},
        setTimeout(fn,ms){timers.set(ms,fn);return ms;},clearTimeout:ms=>timers.delete(ms),
        fetch:async(path,opts)=>{calls.push({path,...opts});return Response.json({success:true,totalVisits:state.total});}});
    vm.runInContext(client,ctx);
    return state;
}

test('direct visits and repeat entrances count once, navigation and reload do not',async()=>{
    const first=page();await settle();
    assert.equal(first.calls[0].method,'POST');
    assert.equal(first.number.textContent,'1,589');
    assert.equal(first.badge.dataset.state,'live');
    const storage=first.storage;
    for(const opts of [{type:'reload'},{type:'back_forward'},{referrer:'https://site.test/slaid.html'}]){
        const p=page({...opts,storage});await settle();
        assert.equal(p.calls[0].method,'GET');
    }
    const again=page({storage,referrer:'https://other.test/'});await settle();
    assert.equal(again.calls[0].method,'POST');
    assert.notEqual(again.calls[0].body,first.calls[0].body);
    const interior=page({panel:false,storage,referrer:'https://site.test/'});await settle();
    assert.equal(interior.calls.length,0);
});

test('poll only visible homepage, keep last value if offline, retry with the same visit ID',async()=>{
    const p=page({hidden:true});
    assert.equal(p.calls.length,0);
    p.total=null;p.doc.hidden=false;p.events.visibilitychange();await settle();
    assert.equal(p.badge.dataset.state,'offline');
    assert.equal(p.number.textContent,'—');
    p.total=12;await p.timers.get(30000)();
    assert.equal(p.calls[0].body,p.calls[1].body);
    assert.equal(p.number.textContent,'12');
    p.total=null;await p.timers.get(30000)();
    assert.equal(p.calls.at(-1).method,'GET');
    assert.equal(p.badge.dataset.state,'stale');
    assert.equal(p.number.textContent,'12');
    p.doc.hidden=true;p.events.visibilitychange();assert.equal(p.timers.size,0);
});

test('only home shows the visit total below the navbar across all six entry pages',()=>{
    for(const name of ['index','akd','puncakuasa','document','kerja','slaid']){
        const html=file(name+'.html');
        assert.equal(html.includes('data-live-visits'),name==='index');
        assert.equal(html.match(/src="js\/metrics\.js\?v=live1"/g)?.length,1);
        if(name==='index') assert.ok(html.indexOf('</nav>')<html.indexOf('data-live-visits')&&html.indexOf('data-live-visits')<html.indexOf('class="hero-content"'));
    }
});
