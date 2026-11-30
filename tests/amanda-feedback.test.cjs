const {test} = require('node:test');
const assert = require('node:assert/strict');
const C = require('../lib/ioda-core.js');
const from = 1800000000, step = 300;
const start = from - 12*step;
const until = from+5*step;
function series(ds,tail){return {ds,from:start,step,v:[...Array(12).fill(100),...tail]};}
function analyze(ds,tail){return C.analyzeSignal(series(ds,tail),from,until);}
for(const ds of ['bgp','gtr']){
 test(`${ds}: null is missing, zero is a recorded drop`,()=>{
  const missing=analyze(ds,[100,null,null,null,null,100]);
  assert.equal(missing.segments.length,0);assert.equal(missing.missingSamples,4);assert.equal(missing.ratios.length,0); // fewer than 3 observations
  const mix=analyze(ds,[100,null,100,100,null,100]);
  assert.equal(mix.ratios[1].r,null);assert.equal(mix.window.min.r,1);
  const zero=analyze(ds,[0,0,0,0,100,100]);
  assert.equal(zero.segments.length,1);assert.equal(zero.segments[0].minRatio,0);
 });
}
test('Google forecast: null is not zero and observed zero remains a drop',()=>{
 const s=series('gtr',[0,0,0,0,100,null]);s.e=s.v.map(()=>100);s.th=s.v.map(()=>80);
 const r=C.analyzeSignal(s,from,until);assert.equal(r.window.min.r,0);assert.equal(r.window.latest.r,null);assert.equal(r.segments[0].end,from+4*step);
});
test('Missing trailing observations cannot establish recovery',()=>{
 const r=analyze('bgp',[0,0,0,0,null,null]);assert.equal(r.segments[0].ongoing,true);assert.equal(r.window.latest.r,null);
});
test('An all-null signal is retained and identified as no data',()=>{
 const raw=[[{datasource:'bgp',from:start,step,values:Array(18).fill(null)}]];
 const parsed=C.parseSeries(raw);assert.ok(parsed.bgp);assert.equal(C.analyzeSignal(parsed.bgp,from,until).status,'no-data');
});
async function run(dss, eventDs){
 let checks=0;
 const fetch=async url=>{
  const u=new URL(url);let data=[];
  if(u.pathname.includes('/entities/query'))data=[{code:'TM',name:'Turkmenistan',type:'country'}];
  if(u.pathname.includes('/signals/raw/'))data=[dss.map(ds=>({datasource:ds,from:start,step,values:series(ds,[0,0,0,0,100,100]).v}))];
  if(u.pathname.endsWith('/outages/events')&&!u.searchParams.has('entityCode')){
   checks++;data=Array.from({length:59},(_,i)=>({datasource:eventDs,start:from,duration:1200,location:`country/X${i}`}));
  }
  return {ok:true,json:async()=>({data})};
 };
 const r=await C.investigate({entityType:'country',entityCode:'TM',from,until},{fetch});return {r,checks};
}
test('BGP global drop is retained and no cross-country lookup is run',async()=>{
 const {r,checks}=await run(['bgp'],'bgp');assert.equal(checks,0);assert.equal(r.candidates[0].classification,'needs-confirmation');assert.equal(r.candidates[0].signals[0].minRatio,0);
});
test('AP check ignores other countries BGP events',async()=>{
 const {r,checks}=await run(['ping-slash24'],'bgp');assert.equal(checks,1);assert.equal(r.candidates[0].artifact.maxSimultaneousCountries,0);
});
test('Widespread AP-only drop is a possible glitch; independent BGP is retained',async()=>{
 const a=await run(['ping-slash24'],'ping-slash24');assert.equal(a.r.candidates[0].classification,'suspected-artifact');
 const b=await run(['bgp','ping-slash24'],'ping-slash24');assert.equal(b.r.candidates[0].classification,'corroborated');assert.equal(b.r.candidates[0].artifact.verdict,'review');
});
test('Readable UTC plus Turkmenistan local time; multi-zone and ASN avoid guessing',()=>{
 const t=C.parseUTC('2026-11-18T12:50Z');
 assert.match(C.humanTime(t,{query:{entityType:'country',entityCode:'TM'}}),/18 November 2026.*12:50 UTC.*17:50 local time/);
 assert.doesNotMatch(C.humanTime(t,{query:{entityType:'country',entityCode:'US'}}),/local time/);
 assert.doesNotMatch(C.humanTime(t,{query:{entityType:'asn',entityCode:'37518'}}),/local time/);
});
test('Evidence and deterministic brief distinguish missing end from zero',async()=>{
 const {r}=await run(['bgp','gtr'],'bgp'); const f=r.candidates[0]; const p=C.buildPacket(r,f.id,{});
 assert.equal(p.signals[0].baseline.percentOfNormal,100);assert.match(p.focus.beginDisplay,/local time/);assert.match(C.renderDraftBrief(r,f.id,{}),/local time/);
});

test('Window chart uses raw peak, preserves zeros and gaps, leaves detector unchanged',()=>{
 const result={query:{from,until},series:{'merit-nt':series('merit-nt',[0,2,null,8,4,1])},signals:[{ds:'merit-nt',status:'ok',step,ratios:[{t:from,r:2.5}]}]};
 assert.deepEqual(C.chartSeries(result,'window')[0].ratios.map(p=>p.r),[0,.25,null,1,.5,.125]);
 assert.deepEqual(C.chartSeries(result,'normal')[0].ratios,[{t:from,r:2.5}]);
 assert.equal(result.signals[0].ratios[0].r,2.5);
});
test('Zero-only raw series has no meaningful peak percentage',()=>{
 const result={query:{from,until},series:{bgp:series('bgp',[0,0,null,0,0,0])},signals:[{ds:'bgp',status:'ok',step,ratios:[]}]};
 assert.ok(C.chartSeries(result,'window')[0].ratios.every(p=>p.r===null));
});
test('ASN deduplication preserves different ASNs and flags overlaps without asserting shared cause',()=>{
 const nets=[{code:'AS123',score:1},{code:'123',score:3},{code:'456',score:2}];
 assert.deepEqual(C.dedupeRelated(nets).map(x=>[x.code,x.score]),[['123',3],['456',2]]);
 assert.match(C.networkOverlapNote({related:{asns:nets}}),/AS123, AS456.*verify/);
 assert.equal(C.networkOverlapNote({related:{asns:nets.slice(0,2)}}),'');
});
test('No speculative cause in probing-only deterministic brief',async()=>{
 const {r}=await run(['ping-slash24'],'bgp'); const draft=C.renderDraftBrief(r,r.candidates[0].id,{});
 assert.doesNotMatch(draft,/power cuts|local access failures/); assert.match(draft,/cause is unknown/i);
});

async function lookupRun({failAlerts=false, code='TM', notes=[]}={}) {
 const seen=[];
 const fetch=async url=>{
  const u=new URL(url);seen.push(u);let data=[];
  if(u.pathname.includes('/entities/query'))data=[{code:'TM',name:'Turkmenistan',type:'country'}];
  if(u.pathname.includes('/signals/raw/'))data=[[{datasource:'bgp',from:start,step,values:series('bgp',[0,0,0,0,100,100]).v}]];
  if(failAlerts && u.pathname.endsWith('/outages/events')) throw Error('API unavailable');
  return {ok:true,json:async()=>({data})};
 };
 const r=await C.investigate({entityType:'country',entityCode:code,from,until},{fetch});return {r,seen};
}
test('Country names resolve to API country codes before requesting raw data',async()=>{
 const {r,seen}=await lookupRun({code:'Turkmenistan'});assert.equal(r.query.entityCode,'TM');assert.ok(seen.some(u=>u.pathname.endsWith('/signals/raw/country/TM')));
});
test('Failed event endpoint is unknown, not a negative alert or a positive CSV value',async()=>{
 const {r}=await lookupRun({failAlerts:true});const f=r.candidates[0];assert.equal(r.eventsChecked,false);assert.equal(f.iodaAlerts.bgp,'UNKNOWN');assert.equal(C.buildRecord(r,f.id)['IODA BGP Auto Alert'],'NA');assert.match(C.renderDraftBrief(r,f.id,{}),/BGP \(routing\): not checked/);
});
test('Evidence links use exact raw API request and require a claim and URL for outside evidence',async()=>{
 const {r}=await lookupRun(); const f=r.candidates[0];const p=C.buildPacket(r,f.id,{external:[{text:'unlinked claim',url:''},{text:'linked claim',url:'https://example.org/report'}]});assert.equal(p.sources[0].url,r.requests.find(u=>u.includes('/signals/raw/')));assert.match(p.sources[0].url,/maxPoints=/);assert.equal(p.externalNotes.length,1);assert.match(p.sources.find(s=>s.id==='E1').type,/not independently verified/);
});
test('Saved historical cases render both charts, packets, briefs and CSV without errors',()=>{
 const fs=require('node:fs'),path=require('node:path');const dir=path.join(__dirname,'../data/cases');
 for(const file of fs.readdirSync(dir).filter(f=>f.endsWith('.json'))){
  const r=JSON.parse(fs.readFileSync(path.join(dir,file)));const f=C.pickFocus(r);assert.ok(f,file);
  assert.ok(C.chartSeries(r,'normal').length);assert.ok(C.chartSeries(r,'window').length);assert.ok(C.buildPacket(r,f.id,{}).focus);assert.match(C.renderDraftBrief(r,f.id,{}),/Historical analysis/);assert.ok(C.toCSV(r.candidates.map(c=>C.buildRecord(r,c.id))).includes('Begin time'));
 }
});
