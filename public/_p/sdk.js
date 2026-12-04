
window.__gfHuman=function(){return Promise.resolve('')};

(function(){
var s=document.currentScript&&document.currentScript.src||'';var base=s?s.replace(/\/_p\/sdk\.js.*$/,''):'';
var VK='gfv:',V='',TR=/([#&])gfv=[A-Za-z0-9._-]+(&?)/;
function stripTok(u){return String(u||'').replace(TR,function(m,a,b){return b||a==='#'?a:''}).replace(/[#&]$/,'')}
function urlTok(){try{var m=/(?:^#|&)gfv=([A-Za-z0-9._-]+)/.exec(location.hash);return m?m[1]:''}catch(x){return ''}}
function setUrl(withTok){try{var u=stripTok(location.href);if(withTok&&V)u+=(u.indexOf('#')<0?'#':'&')+'gfv='+V;if(u!==location.href)history.replaceState(history.state,'',u)}catch(x){}}
function vget(){if(!V){try{var n=String(window.name||'');if(n.indexOf(VK)===0)V=n.slice(VK.length)}catch(x){}}return V}
function vset(t){V=t;try{var n=String(window.name||'');if(!n||n.indexOf(VK)===0)window.name=VK+t}catch(x){}if(document.visibilityState==='hidden')setUrl(1)}
function vdrop(){V='';try{if(String(window.name||'').indexOf(VK)===0)window.name=''}catch(x){}setUrl(0)}
(function(){var t=urlTok();if(t){vset(t);setUrl(0)}else vget();
if(!window.addEventListener||!document.addEventListener)return;
document.addEventListener('visibilitychange',function(){setUrl(document.visibilityState==='hidden')});
addEventListener('pagehide',function(){setUrl(1)});addEventListener('pageshow',function(){setUrl(0)});
document.addEventListener('click',function(e){if(!V)return;var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a||a.origin!==location.origin||a.hasAttribute('download'))return;if(a.pathname===location.pathname&&a.search===location.search)return;if(!TR.test(a.hash))a.href=a.href+(a.hash?'&':'#')+'gfv='+V},true)})();
function req(m,p,b,again){var h=b?{'content-type':'application/json'}:{},t=vget();try{h['x-aw-timezone']=Intl.DateTimeFormat().resolvedOptions().timeZone}catch(x){}if(t)h['x-gf-v']=t;return fetch(base+p,{method:m,credentials:'same-origin',headers:h,body:b?JSON.stringify(b):undefined}).then(function(r){if(r.headers&&r.headers.get('x-gf-v-drop'))vdrop();var nt=r.headers&&r.headers.get('x-gf-v');if(nt)vset(nt);return r.json().catch(function(){return {error:r.status===503?'busy':'bad_response'}}).then(function(j){if(r.ok&&j.error==='bad_response'){var x=new Error('bad_response');x.code='bad_response';x.status=r.status;throw x}if(!r.ok){if(j.error==='no_session'&&!again)return req(m,p,b,1);if(j.error==='no_session')j={error:'cookies_blocked',message:'This browser blocks cookies, so this can not be saved. Allow cookies for this site and reload.'};var e=new Error(j.message||j.error||('HTTP '+r.status));e.code=j.error;e.status=r.status;throw e}return j})})}
function pad(n){return(n<10?'0':'')+n}
function today(){var d=new Date();return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())}
var q=function(o){return Object.keys(o).filter(function(k){return o[k]!=null}).map(function(k){return k+'='+encodeURIComponent(o[k])}).join('&')};
var OB='gfs_outbox',busy=0,timer=0;
function obRead(){try{var a=JSON.parse(localStorage.getItem(OB)||'[]');return Array.isArray(a)?a:[]}catch(x){return []}}
function obWrite(a){try{if(a.length)localStorage.setItem(OB,JSON.stringify(a));else localStorage.removeItem(OB)}catch(x){}}
function newKey(){var c='abcdefghijklmnopqrstuvwxyz0123456789',s='',r=null;try{r=crypto.getRandomValues(new Uint8Array(20))}catch(x){}for(var i=0;i<20;i++)s+=c[(r?r[i]:Math.floor(Math.random()*256))%36];return s}
function emit(n,d){try{window.dispatchEvent(new CustomEvent(n,{detail:d}))}catch(x){}}
function retryable(e){if(!e)return true;if(e.code==='in_flight'||e.code==='busy'||e.code==='bad_response')return true;if(!e.status)return e.name==='TypeError'||!e.code;return e.status>=500||e.status===429||e.status===408}
function go(p,b,human){return (human&&window.__gfHuman?window.__gfHuman():Promise.resolve('')).then(function(t){if(human)b.cf_turnstile=t||undefined;return req('POST',p,b)})}
function schedule(){var a=obRead();if(!a.length)return;clearTimeout(timer);timer=setTimeout(flush,Math.min(300000,3000*Math.pow(2,a[0].tries||0))*(0.6+Math.random()*0.8))}
function flush(){if(busy)return Promise.resolve();var a=obRead();if(!a.length)return Promise.resolve();var e=a[0];
if(Date.now()-e.at>2*86400000){obWrite(a.slice(1));emit('gfs:failed',{key:e.key,path:e.p,data:e.b,error:'expired'});return flush()}
busy=1;return go(e.p,e.b,e.human).then(function(r){busy=0;obWrite(obRead().filter(function(x){return x.key!==e.key}));emit('gfs:synced',{key:e.key,path:e.p,data:e.b,result:r});return flush()},function(err){busy=0;var b=obRead();
if(retryable(err)){b.forEach(function(x){if(x.key===e.key)x.tries=(x.tries||0)+1});obWrite(b);schedule();return}
obWrite(b.filter(function(x){return x.key!==e.key}));emit('gfs:failed',{key:e.key,path:e.p,data:e.b,error:err.code||err.message});return flush()})}
function write(p,b,merge,human){var k=newKey();b.k=k;if(merge)obWrite(obRead().filter(function(x){return x.merge!==merge}));
return go(p,b,human).catch(function(e){if(!retryable(e))throw e;var a=obRead();a.push({key:k,p:p,b:b,merge:merge||'',human:!!human,at:Date.now(),tries:0});obWrite(a.slice(-200));e.queued=true;e.key=k;schedule();throw e})}
if(window.addEventListener){window.addEventListener('online',function(){flush()});if(document.addEventListener)document.addEventListener('visibilitychange',function(){if(!document.hidden)setTimeout(flush,Math.random()*3000)});setTimeout(flush,1500+Math.random()*6000)}
window.GFS={
shareUrl:function(u){return stripTok(u||location.href)},
today:today,
pending:function(){return obRead().map(function(x){return {key:x.key,path:x.p,data:x.b,at:x.at,tries:x.tries||0}})},
sync:function(){return flush()},
data:function(c,k){return req('GET','/_d/'+c+(k?'/'+k:''))},
me:function(){return req('GET','/_p/me')},
setName:function(n){return write('/_p/me',{name:n},'me')},
load:function(g){return req('GET','/_p/'+g+'/save').then(function(r){return r.value})},
save:function(g,v){return write('/_p/'+g+'/save',{value:v},'save:'+g)},
claim:function(g,keep){return keep?req('POST','/_p/'+g+'/claim',{keep:keep}):req('GET','/_p/'+g+'/claim')},
unscore:function(g,scope){return req('POST','/_p/'+g+'/unscore',{scope:scope||'all'})},
score:function(g,score,scope,proof){var b={scope:scope||'all',score:score};if(proof){b.run=proof.run;b.moves=proof.moves;return req('POST','/_p/'+g+'/score',b)}return write('/_p/'+g+'/score',b)},
run:function(g){return req('POST','/_p/'+g+'/run',{})},
rng:function(seed){var a=seed|0;var f=function(){a=(a+0x6D2B79F5)|0;var t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};f.state=function(){return a};return f},
board:function(g,scope,limit,opts){return req('GET','/_p/'+g+'/board?'+q({scope:scope||'all',limit:limit,me:opts&&opts.me===false?0:null}))},
boards:function(g,scopes,limit,opts){return req('GET','/_p/'+g+'/boards?'+q({scopes:[].concat(scopes||[]).join(','),limit:limit,me:opts&&opts.me===false?0:null})).then(function(r){return r.boards})},
pick:function(g,scope,field,choice){return write('/_p/'+g+'/tally',{scope:scope,field:field,choice:choice==null?null:choice},'pick:'+g+':'+scope+':'+field)},
tally:function(g,scope){return req('GET','/_p/'+g+'/tally?'+q({scope:scope}))},
rec:{
create:function(g,data,secret,opts){var b={data:data,secret:secret};if(opts&&opts.ownerKey)b.owner_key=true;return write('/_p/'+g+'/rec',b,'',true)},
ownerKey:function(g,id,reset){return req('POST','/_p/'+g+'/rec/'+id+'/owner_key',reset?{reset:true}:{}).then(function(r){return r.owner_key})},
claimOwner:function(g,id,key){return req('POST','/_p/'+g+'/rec/'+id+'/claim',{key:key})},
claimWith:function(g,id,field,value){return req('POST','/_p/'+g+'/rec/'+id+'/claim',{field:field,value:value})},
get:function(g,id){return req('GET','/_p/'+g+'/rec/'+id)},
mine:function(g){return req('GET','/_p/'+g+'/rec?mine=1').then(function(r){return r.items})},
check:function(g,id,field,value){return req('POST','/_p/'+g+'/rec/'+id+'/check',{field:field,value:value})},
report:function(g,id,reason){return req('POST','/_p/'+g+'/rec/'+id+'/report',{reason:reason||''})},
remove:function(g,id){return req('POST','/_p/'+g+'/rec/'+id+'/delete',{})},
removeEntry:function(g,id,entry){return req('POST','/_p/'+g+'/rec/'+id+'/remove',{entry:entry})},
update:function(g,id,data,secret){var b={data:data};if(secret)b.secret=secret;return req('POST','/_p/'+g+'/rec/'+id+'/update',b)},
scope:function(id){return 'rec:'+id}
}
};})();