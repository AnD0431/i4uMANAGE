import assert from 'node:assert/strict';
import test from 'node:test';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { withSarahRequest, callGeminiReliably, requestFetch } from '../lib/sarah-resilience.js';
const req = () => ({method:'POST',body:{contents:[{role:'user',parts:[{text:'JDN'}]}]}});
function response() {
    const res = new EventEmitter();
    res.headers={};res.writes=0;
    res.setHeader=(key,value)=>{res.headers[key]=value;return res};
    res.status=code=>{res.code=code;return res};
    res.json=data=>{res.data=data;res.writes++;return res};
    return res;
}
const upstream=(status,data,headers={})=>({status,ok:status===200,headers:new Headers(headers),json:async()=>data});
const success={candidates:[{content:{parts:[{text:'Jawapan'}]}}]};
const modelHandler=async(_req,res)=>res.status(200).json((await callGeminiReliably('https://example.test/model',{})).data);
async function mockedFetch(fn,callback) {
    const original=globalThis.fetch;globalThis.fetch=fn;
    const log=console.error;console.error=()=>{};
    try{return await callback()}finally{globalThis.fetch=original;console.error=log}
}

// Exercise the real request wrapper with a deterministic clock and jitter.
async function backoffHarness(t) {
    // Isolate the per-instance provider cooldown when each mock clock starts over.
    const {withSarahRequest,callGeminiReliably}=await import('../lib/sarah-resilience.js?'+encodeURIComponent(t.name));
    const modelHandler=async(_req,res)=>res.status(200).json((await callGeminiReliably('https://example.test/model',{})).data);
    t.mock.timers.enable({apis:['Date','setTimeout'], now: Date.UTC(2025,0,1)});
    t.mock.method(Math, 'random', () => 0.5);
    const advance=async (ms=0) => {
        t.mock.timers.tick(ms);
        await new Promise(resolve => setImmediate(resolve));
    };
    return {advance,withSarahRequest,callGeminiReliably,modelHandler};
}

test('backoff doubles across different Gemini calls in one turn and stops at two retries', async t => {
    const {advance,withSarahRequest,callGeminiReliably}=await backoffHarness(t);
    const calls=[];
    await mockedFetch(async (_url,{body})=>{
        calls.push(JSON.parse(body).step);
        return calls.length===2 ? upstream(200,success) : upstream(500,{});
    },async()=>{
        const res=response();
        const job=withSarahRequest(req(),res,async()=>{
            for (const step of ['answer','verify']) await callGeminiReliably('https://example.test/model',{step});
        });
        await advance();
        await advance(1249);
        assert.deepEqual(calls,['answer']);
        await advance(1);
        assert.deepEqual(calls,['answer','answer','verify']);
        await advance(2499);
        assert.equal(calls.length,3);
        await advance(1);
        await job;
        assert.deepEqual(calls,['answer','answer','verify','verify']);
        assert.equal(res.code,503);
        assert.equal(res.headers['Retry-After'],'4');
        assert.equal(res.data.error.retryAfter,4);
        assert.equal(res.writes,1);
    });
});

test('jitter follows the longer of Retry-After and Gemini RetryInfo', async t => {
    const {advance,withSarahRequest,modelHandler}=await backoffHarness(t);
    let calls=0;
    await mockedFetch(async()=>{
        if (++calls===1) return upstream(429,{error:{details:[null,{retryDelay:'4.5s'}]}},
            {'Retry-After':new Date(Date.now()+3000).toUTCString()});
        return upstream(200,success);
    },async()=>{
        const res=response();
        const job=withSarahRequest(req(),res,modelHandler);
        await advance();
        await advance(4749);
        assert.equal(calls,1);
        await advance(1);
        await job;
        assert.equal(calls,2);
        assert.equal(res.code,200);
    });
});

test('a later 429 extends the cooldown for other requests already waiting', async t => {
    const {advance,withSarahRequest,modelHandler}=await backoffHarness(t);
    let calls=0, release;
    const pending=new Promise(resolve=>{release=resolve});
    await mockedFetch(async()=>{
        calls++;
        if (calls===1) return pending;
        if (calls===2) return upstream(503,{}, {'Retry-After':'2'});
        return upstream(200,success);
    },async()=>{
        const a=response(), b=response(), c=response();
        const first=withSarahRequest(req(),a,modelHandler);
        const second=withSarahRequest(req(),b,modelHandler);
        await advance();
        const third=withSarahRequest(req(),c,modelHandler);
        await advance();
        assert.equal(calls,2);
        await advance(1000);
        release(upstream(429,{}, {'Retry-After':'4'}));
        await advance();
        await advance(1250);
        assert.equal(calls,2);
        await advance(2999);
        assert.equal(calls,2);
        await advance(1);
        await Promise.all([first,second,third]);
        assert.equal(calls,5);
        assert.ok([a,b,c].every(res=>res.code===200 && res.writes===1));
    });
});

test('backoff respects the response reserve and aborts on disconnect', async t => {
    const {advance,withSarahRequest,modelHandler}=await backoffHarness(t);
    let calls=0;
    await mockedFetch(async()=>{calls++;throw new TypeError('network')},async()=>{
        const short=response();
        await withSarahRequest(req(),short,modelHandler,{deadlineMs:3100});
        assert.equal(calls,1);
        assert.equal(short.code,503);
        const closed=response();
        const job=withSarahRequest(req(),closed,modelHandler);
        await advance();
        closed.emit('close');
        await job;
        await advance(5000);
        assert.equal(calls,2);
        assert.equal(closed.writes,0);
    });
});

test('429 honours Retry-After and recovers within one request',async()=>{
 let count=0;const start=Date.now();
 await mockedFetch(async()=>++count===1?upstream(429,{error:{message:'per-minute limit'}},{'Retry-After':'1'}):upstream(200,success),async()=>{
  const res=response();await withSarahRequest(req(),res,modelHandler);
  assert.equal(res.code,200);assert.equal(count,2);assert.ok(Date.now()-start>=1000);assert.equal(res.writes,1);
 });
});
test('transient 503 non-JSON and network failure both recover',async()=>{
 let count=0;
 await mockedFetch(async()=>{
  count++;if(count===1)return {status:503,ok:false,headers:new Headers(),json:async()=>{throw new SyntaxError('html')}};
  if(count===2)throw new TypeError('network');return upstream(200,success);
 },async()=>{const res=response();await withSarahRequest(req(),res,modelHandler);assert.equal(res.code,200);assert.equal(count,3)});
});
test('daily quota and bad credentials do not loop or leak upstream content',async()=>{
 for(const [status,message,code] of [[429,'daily quota exceeded','QUOTA'],[403,'secret-key-in-provider-error','CONFIGURATION']]) {
  let count=0;
  await mockedFetch(async()=>{count++;return upstream(status,{error:{message}})},async()=>{
   const res=response();await withSarahRequest(req(),res,modelHandler);
   assert.equal(count,1);assert.equal(res.data.error.code,code);assert.ok(!JSON.stringify(res.data).includes(message));
  });
 }
});
test('persistent provider failure is bounded to three attempts',async()=>{
 let count=0;
 await mockedFetch(async()=>{count++;return upstream(500,{error:{message:'temporary'}})},async()=>{
  const res=response();await withSarahRequest(req(),res,modelHandler);
  assert.equal(count,3);assert.equal(res.code,503);assert.equal(res.writes,1);
 });
});
test('verified first government answer avoids a redundant model generation',async()=>{
 const oldKey=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='mock-only';
 const {default:handler}=await import('../api/gemini.js');let calls=0;
 const data={candidates:[{finishReason:'STOP',content:{parts:[{text:'Rujuk maklumat JDN. [[I4U_STATUS:ACTIVE]]'}]},groundingMetadata:{
  webSearchQueries:['JDN rasmi'],groundingChunks:[{web:{uri:'https://www.jdn.gov.my/',title:'Jabatan Digital Negara'}}],
  groundingSupports:[{segment:{startIndex:0,endIndex:20,text:'Rujuk maklumat JDN.'},groundingChunkIndices:[0]}]
 }}]};
 try {await mockedFetch(async()=>{calls++;return upstream(200,structuredClone(data))},async()=>{
  const res=response();await handler(req(),res);assert.equal(res.code,200);assert.equal(calls,1);
  assert.equal(res.data.i4uVerification.mode,'government');assert.equal(res.writes,1);
 })} finally {if(oldKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=oldKey}
});
test('empty standard responses recover once; persistent empty and blocked responses are typed',async()=>{
 const oldKey=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='mock-only';
 const {default:handler}=await import('../api/gemini.js');
 const standardReq=()=>({method:'POST',body:{contents:[{role:'user',parts:[{text:'hai Sarah'}]}]}});
 const empty={candidates:[{finishReason:'MAX_TOKENS',content:{parts:[{thought:true,text:'private reasoning'}]}}]};
 const blocked={promptFeedback:{blockReason:'SAFETY'}};
 const warning=console.warn;console.warn=()=>{};
 try {
  for(const [responses,status,code,expectedCalls] of [
   [[empty,success],200,null,2], [[empty,empty],502,'EMPTY_RESPONSE',2],
   [[{},{}],502,'EMPTY_RESPONSE',2], [[blocked],502,'RESPONSE_BLOCKED',1]
  ]) {
   let calls=0;
   await mockedFetch(async()=>upstream(200,structuredClone(responses[Math.min(calls++,responses.length-1)])),async()=>{
    const res=response();await handler(standardReq(),res);
    assert.equal(calls,expectedCalls);assert.equal(res.code,status);assert.equal(res.writes,1);
    if(code){assert.equal(res.data.error.code,code);assert.ok(res.data.error.requestId)}
    else assert.equal(res.data.candidates[0].content.parts[0].text,'Jawapan');
    assert.ok(!JSON.stringify(res.data).includes('private reasoning'));
   });
  }
 } finally { console.warn=warning;if(oldKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=oldKey }
});
test('promotion question enables official search even when client flag is absent',async()=>{
 const oldKey=process.env.GEMINI_API_KEY;process.env.GEMINI_API_KEY='mock-only';
 const {default:handler}=await import('../api/gemini.js');let calls=0;
 const data={candidates:[{finishReason:'STOP',content:{parts:[{text:'Sila semak rujukan JPA. [[I4U_STATUS:ACTIVE]]'}]},groundingMetadata:{
  webSearchQueries:['TBK JPA'],groundingChunks:[{web:{uri:'https://docs.jpa.gov.my/',title:'Dokumen JPA'}}],
  groundingSupports:[{segment:{startIndex:0,endIndex:22,text:'Sila semak rujukan JPA.'},groundingChunkIndices:[0]}]
 }}]};
 try {await mockedFetch(async(_url,options)=>{
  calls++;const payload=JSON.parse(options.body);
  assert.ok(payload.tools.some(t=>t.google_search));assert.ok(JSON.stringify(payload.system_instruction).includes('docs.jpa.gov.my'));
  return upstream(200,structuredClone(data));
 },async()=>{
  const res=response();await handler({method:'POST',body:{contents:[{role:'user',parts:[{text:'apa dokumen yang perlu untuk naik pangkat time based berasas kecemerlangan untuk pembantu tadbir'}]}]}},res);
  assert.equal(res.code,200);assert.equal(res.data.i4uVerification.mode,'government');assert.equal(calls,1);
 })} finally {if(oldKey===undefined)delete process.env.GEMINI_API_KEY;else process.env.GEMINI_API_KEY=oldKey}
});
test('long Retry-After exits without premature retries',async()=>{
 let count=0;
 await mockedFetch(async()=>{count++;return upstream(429,{error:{message:'minute quota'}},{'Retry-After':'120'})},async()=>{
  const res=response();await withSarahRequest(req(),res,modelHandler);
  assert.equal(count,1);assert.equal(res.code,503);assert.equal(res.headers['Retry-After'],'120');
 });
});
test('deadline aborts pending fetch, sends one response and releases capacity',async()=>{
 let aborted=false;
 await mockedFetch((_url,{signal})=>new Promise((_resolve,reject)=>{
  signal.addEventListener('abort',()=>{aborted=true;reject(new DOMException('aborted','AbortError'))},{once:true});
 }),async()=>{
  const res=response();await withSarahRequest(req(),res,async(_q,r)=>{
   await requestFetch('https://example.test/pending');return r.status(200).json({late:true});
  },{deadlineMs:25});
  assert.equal(res.code,504);assert.equal(res.data.error.code,'TIMEOUT');assert.equal(aborted,true);
  await new Promise(resolve=>setTimeout(resolve,5));assert.equal(res.writes,1);
  const next=response();await withSarahRequest(req(),next,async(_q,r)=>r.status(200).json({ok:true}));assert.equal(next.code,200);
 });
});
test('80-user burst caps active work at eight per instance with isolated request IDs',async()=>{
 let running=0,peak=0;let release;const gate=new Promise(resolve=>{release=resolve});
 const replies=Array.from({length:80},()=>response());
 const jobs=replies.map(res=>withSarahRequest(req(),res,async(_q,r)=>{
  running++;peak=Math.max(peak,running);await gate;running--;return r.status(200).json({ok:true});
 }));
 await new Promise(resolve=>setTimeout(resolve,0));release();await Promise.all(jobs);
 assert.equal(peak,8);assert.equal(replies.filter(r=>r.code===200).length,8);
 assert.equal(replies.filter(r=>r.code===503&&r.headers['Retry-After']==='3').length,72);
 assert.equal(new Set(replies.filter(r=>r.code===200).map(r=>r.headers['X-Request-ID'])).size,8);
 assert.ok(replies.every(r=>r.writes===1));
});
test('invalid or oversized payload rejected without invoking model',async()=>{
 let calls=0;const handler=()=>{calls++};
 for(const [body,expected] of [[{},400],[{contents:[{role:'user',parts:[{text:'x'.repeat(4300000)}]}]},413]]){
  const res=response();await withSarahRequest({...req(),body},res,handler);assert.equal(res.code,expected);
 }assert.equal(calls,0);
});
test('AKD sync shares concurrent work, caches success briefly, retries failed work',async()=>{
 const source=readFileSync(new URL('../api/akd-index.js',import.meta.url),'utf8');
 const block=source.slice(source.indexOf('let indexSyncInFlight'),source.indexOf('async function syncAkdIndex()'));
 let calls=0;let fail=true;
 const context=vm.createContext({Date,Promise,syncAkdIndex:async()=>{calls++;if(fail)throw new Error('busy');return {success:true}}});
 vm.runInContext(block+'\nglobalThis.sync = coalescedIndexSync;',context);
 await assert.rejects(context.sync());fail=false;
 const results=await Promise.all(Array.from({length:50},()=>context.sync()));
 assert.equal(calls,2);assert.ok(results.every(r=>r.success));await context.sync();assert.equal(calls,2);
});

function browserHarness({selectorError=false,networkError=false,responseData=null,renderError=false,rawText=null}={}) {
 const source=readFileSync(new URL('../js/scripts.js',import.meta.url),'utf8');
 const start=source.indexOf('function sarahRetrySeconds(');
 const end=source.indexOf('// Logik teras hantar mesej',start);
 const timers=[];let calls=0;
 function element(){return {children:[],textContent:'',style:{removeProperty(){}},appendChild(child){this.children.push(child)},addEventListener(event,fn){this[event]=fn},classList:{add(){},remove(){}}}}
 const bubble=element();bubble.querySelector=()=>null;
 const text=element();bubble.querySelector=selector=>selector==='.message-text'?text:null;
 const history=[{role:'user',parts:[{text:'earlier'}]},{role:'model',parts:[{text:'answer'}]}];
 const input={disabled:true,focus(){},value:''};const button={disabled:true};
 const context=vm.createContext({
  console:{error(){}},AbortController,Blob,JSON,Error,Object,Number,Math,Boolean,Array,
  navigator:{onLine:true},document:{createElement:()=>element()},
  userData:{message:'pekeliling JDN',file:{data:null,mime_type:null}},chatHistory:history,
  messageInput:input,sendMessageButton:button,chatBody:{scrollTo(){},scrollHeight:0},
  detectRequestedFormats:()=>({}),getAkdSelectionForSarah:async()=>{if(selectorError)throw Error('selector failed');return {mode:false,selectedIds:[]}},
  appendSarahRagSources(){},trackSarahReading:()=>({showStart(){},dispose(){}}),revealSarahAnswer:async()=>{},
  extractDocumentBody:()=>null,getTextOutsideMarkers:text=>text,
  markdownToChatHtml:text=>text,linkSarahAkdReferences(){if(renderError)throw new Error('render failed')},
  addSarahCopyButton(){},addDownloadButtons(){},
  isGovernmentQuery:()=>true,isAkdQuery:()=>false,API_URL:'/api/gemini',
  setTimeout(fn,ms){timers.push({fn,ms});return timers.length},clearTimeout(id){timers[id-1].cleared=true},setInterval(){return 1},clearInterval(){},
  fetch:async()=>{calls++;if(networkError)throw new TypeError('offline');if(responseData || rawText!==null)return {ok:true,status:200,headers:new Headers({'X-Request-ID':'success-ref'}),text:async()=>rawText ?? JSON.stringify(responseData)};return {ok:false,status:503,headers:new Headers(),text:async()=>JSON.stringify({error:{code:'BUSY',retryAfter:3,requestId:'test-ref'}})}}
 });
 vm.runInContext(source.slice(start,end)+'\nglobalThis.generate=generateBotResponse;',context);
 return {context,bubble,text,history,input,button,timers,calls:()=>calls};
}
test('client unlocks input on preparation failure and preserves prior history',async()=>{
 const h=browserHarness({selectorError:true});await h.context.generate(h.bubble);
 assert.equal(h.input.disabled,false);assert.equal(h.button.disabled,false);assert.equal(h.history.length,2);assert.equal(h.calls(),0);
 assert.ok(h.timers.some(t=>t.ms===90000));
});
// Advance just the automatic backoff timer. Leave the shared deadline and manual cooldown alone.
async function advanceRetry(h) {
 await new Promise(resolve=>setImmediate(resolve));
 const timer=h.timers.find(t=>!t.cleared && !t.fired && t.ms<90000);
 assert.ok(timer && h.input.disabled && h.button.disabled);
 assert.equal(h.text.textContent,'Sarah sedang mencuba semula, mohon bersabar!');
 timer.fired=true;
 timer.fn();
 return timer.ms;
}
function chatResponse(status,data,headers={}) {
 return {ok:status===200,status,headers:new Headers(headers),text:async()=>JSON.stringify(data)};
}
test('client exhausts bounded retries then retries manually in the same bubble without overlaps',async()=>{
 const h=browserHarness();
 const turn=h.context.generate(h.bubble);
 const delay=await advanceRetry(h);
 assert.ok(delay>=3000 && delay<3500);
 await turn;
 assert.equal(h.history.length,2);assert.equal(h.calls(),2);
 const retry=h.text.children.find(e=>e.className?.includes('sarah-retry'));
 assert.ok(retry);assert.equal(retry.disabled,true);
 const cooldown=h.timers.find(t=>t.ms===3000 && !t.fired);
 cooldown.fired=true;cooldown.fn();assert.equal(retry.disabled,false);
 h.input.disabled=true;retry.click();assert.equal(h.calls(),2);
 h.input.disabled=false;retry.click();retry.click();
 await advanceRetry(h);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(h.calls(),4);assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
});
test('browser transport failure backs off twice, restores controls and offers retry',async()=>{
 const h=browserHarness({networkError:true});const turn=h.context.generate(h.bubble);
 const first=await advanceRetry(h);const second=await advanceRetry(h);
 await turn;
 assert.ok(first>=1500 && first<2000 && second>=3000 && second<3500);
 assert.equal(h.calls(),3);assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
 assert.ok(h.text.children.some(e=>e.textContent==='Cuba semula'));
});
test('automatic retry honours Retry-After, reuses the exact attachment and records one answer',async()=>{
 const h=browserHarness();const posts=[];
 h.context.userData.file={data:'YWJj',mime_type:'application/pdf'};
 h.context.fetch=async(url,options)=>{
  posts.push(options);
  if(posts.length===1) throw new TypeError('connection lost');
  if(posts.length===2) return chatResponse(429,{error:{code:'BUSY',retryAfter:2}},{'Retry-After':'5'});
  return chatResponse(200,success);
 };
 const turn=h.context.generate(h.bubble);
 await advanceRetry(h);
 const delay=await advanceRetry(h);
 assert.ok(delay>=5000 && delay<5500);
 await turn;
 assert.equal(posts.length,3);
 assert.ok(posts.every(p=>p.body===posts[0].body && p.signal===posts[0].signal));
 const contents=JSON.parse(posts[0].body).contents;
 assert.equal(contents.length,3);assert.equal(contents[2].parts[1].inline_data.data,'YWJj');
 assert.deepEqual(h.history.map(t=>t.role),['user','model','user','model']);
 assert.equal(h.text.innerHTML,'Jawapan');assert.equal(h.input.disabled,false);
 assert.equal(h.text.children.length,0);
});
test('transient HTTP responses recover on the next request',async()=>{
 for(const status of [408,429,500,502,503,504]) {
  const h=browserHarness();let calls=0;
  h.context.fetch=async()=>++calls===1?chatResponse(status,{}):chatResponse(200,success);
  const turn=h.context.generate(h.bubble);await advanceRetry(h);await turn;
  assert.equal(calls,2);assert.equal(h.text.innerHTML,'Jawapan');
 }
});
test('do not resend permanent failures or retry before a long cooldown expires',async()=>{
 for(const [status,code] of [[503,'CONFIGURATION'],[429,'QUOTA'],[502,'RESPONSE_BLOCKED'],[400,'INVALID_REQUEST'],[413,'PAYLOAD_TOO_LARGE'],[403,'UNAVAILABLE'],[503,'BUSY']]) {
  const h=browserHarness();let calls=0;
  h.context.fetch=async()=>{calls++;return chatResponse(status,{error:{code,retryAfter:code==='BUSY'?120:0}})};
  await h.context.generate(h.bubble);
  assert.equal(calls,1);assert.equal(h.input.disabled,false);assert.equal(h.history.length,2);
  if(code==='BUSY') assert.ok(h.timers.some(t=>t.ms===120000));
 }
});
test('the shared deadline aborts the backoff without another POST',async()=>{
 const h=browserHarness({networkError:true});const turn=h.context.generate(h.bubble);
 await new Promise(resolve=>setImmediate(resolve));
 h.timers.find(t=>t.ms===90000).fn();await turn;
 assert.equal(h.calls(),1);assert.ok(h.timers.every(t=>t.cleared));
 assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
 assert.match(h.text.textContent,/lebih lama/);
});
test('offline state during backoff stops automatic retries',async()=>{
 const h=browserHarness({networkError:true});const turn=h.context.generate(h.bubble);
 await new Promise(resolve=>setImmediate(resolve));h.context.navigator.onLine=false;
 await advanceRetry(h);await turn;
 assert.equal(h.calls(),1);assert.match(h.text.textContent,/internet/);
 assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
});

test('browser displays successful answer and preserves conversation',async()=>{
 const h=browserHarness({responseData:success});await h.context.generate(h.bubble);
 assert.equal(h.text.innerHTML,'Jawapan');assert.equal(h.history.length,4);
 assert.equal(h.history[3].role,'model');assert.equal(h.input.disabled,false);
 assert.ok(!h.text.children.some(e=>e.className?.includes('sarah-retry')));
});
test('browser distinguishes empty response from network failure and retains request ID',async()=>{
 const h=browserHarness({responseData:{candidates:[{content:{parts:[{thought:true,text:'private'}]}}]}});
 const turn=h.context.generate(h.bubble);await advanceRetry(h);await turn;
 assert.equal(h.calls(),2);
 assert.ok(h.text.textContent.includes('AI tidak mengembalikan teks jawapan'));
 assert.ok(h.text.children.some(e=>e.textContent.includes('success-ref')));
 assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
 assert.ok(h.text.children.some(e=>e.className?.includes('sarah-retry')));
});
test('blocked answer offers rephrasing, not retrying the same blocked request',async()=>{
 const h=browserHarness({responseData:{promptFeedback:{blockReason:'SAFETY'}}});await h.context.generate(h.bubble);
 assert.equal(h.calls(),1);assert.ok(h.text.textContent.includes('nyatakan semula'));
 assert.ok(!h.text.children.some(e=>e.className?.includes('sarah-retry')));
 assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
});
test('source rendering failure keeps readable answer and exactly one model turn',async()=>{
 const h=browserHarness({responseData:success,renderError:true});await h.context.generate(h.bubble);
 assert.equal(h.text.textContent,'Jawapan');assert.equal(h.history.length,4);
 assert.equal(h.history[3].parts[0].text,'Jawapan');assert.equal(h.input.disabled,false);
});
test('non-JSON response retains server request reference',async()=>{
 const h=browserHarness({rawText:'<html>unavailable</html>'});
 const turn=h.context.generate(h.bubble);await advanceRetry(h);await turn;
 assert.equal(h.calls(),2);
 assert.ok(h.text.children.some(e=>e.textContent.includes('success-ref')));
 assert.equal(h.history.length,2);assert.equal(h.input.disabled,false);
});
