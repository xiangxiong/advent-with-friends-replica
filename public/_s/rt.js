window.__gfHuman=function(){return Promise.resolve('')};

(function(){
  function gfShareUrl(raw,origin,fb){
  raw=(raw||'').trim();if(!raw)return fb;
  try{var x=new URL(raw,origin+'/');if((x.protocol==='http:'||x.protocol==='https:')&&x.origin===origin)return x.href}catch(e){}
  try{console.warn('data-gf-share-url must be a path or URL on this site: '+raw)}catch(e){}
  return fb;
}
  var d=document,root=d.documentElement,preview=!!window.GF_PREVIEW;
  var path=(location.pathname.replace(/\/+$/,'')||'/'),pub=path;
  var gp=d.querySelector('meta[name="gf-path"]');if(gp&&!preview)path=gp.getAttribute('content')||path;
  if(preview){var m=path.match(/^\/_preview\/[^/]+(\/.*)?$/);path=(m&&m[1])||'/';}
  var all=function(s){return Array.prototype.slice.call(d.querySelectorAll(s))};
  var LK='gf_like:'+path;
  function store(k,v){try{if(v===undefined)return localStorage.getItem(k);if(v===null)localStorage.removeItem(k);else localStorage.setItem(k,v)}catch(e){return null}}
  function track(n,p){try{if(window.pvuv)window.pvuv('event',n,p||{})}catch(e){}}
  function setText(sel,v){all(sel).forEach(function(el){el.textContent=String(v)})}
  function msg(sel,t){all(sel).forEach(function(el){el.textContent=t})}
  function post(u,b){return fetch(u,{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b)}).then(function(r){return r.json().then(function(j){j.__status=r.status;return j})})}
  function ago(t){var s=Math.max(1,Math.round((Date.now()-t)/1000));var u=[[31536000,'y'],[2592000,'mo'],[86400,'d'],[3600,'h'],[60,'m']];for(var i=0;i<u.length;i++)if(s>=u[i][0])return Math.floor(s/u[i][0])+u[i][1]+' ago';return 'just now'}
  var likes=0,liked=store(LK)==='1';
  function paintLike(){all('[data-gf-like]').forEach(function(b){b.setAttribute('aria-pressed',liked?'true':'false');if(liked)b.setAttribute('data-gf-liked','');else b.removeAttribute('data-gf-liked')});setText('[data-gf-like-count]',likes)}
  var TPL_C=d.querySelector('template[data-gf-comment-tpl]'),TPL_R=d.querySelector('template[data-gf-reply-tpl]');
  function tplFor(reply){return (reply&&TPL_R)||TPL_C}
  function clear(box){Array.prototype.slice.call(box.childNodes).forEach(function(n){if(!(n.nodeType===1&&n.tagName==='TEMPLATE'))box.removeChild(n)})}
  function render(c,reply){
    var tpl=tplFor(reply),node;
    if(tpl){node=tpl.content.firstElementChild.cloneNode(true)}else{node=d.createElement('li');node.innerHTML='<b data-gf-c-name></b> <span data-gf-c-to></span> <time data-gf-c-time></time><p data-gf-c-text></p><button type="button" data-gf-c-reply>Reply</button><ul data-gf-c-replies></ul>'}
    var one=function(s){return node.matches&&node.matches(s)?node:node.querySelector(s)};
    var put=function(s,v){var el=one(s);if(el)el.textContent=v};
    node.setAttribute('data-gf-id',c.id);
    if(c.owner)node.setAttribute('data-gf-owner','');
    put('[data-gf-c-name]',c.name||'Player');put('[data-gf-c-text]',c.text);
    var to=one('[data-gf-c-to]');if(to){if(c.reply_to){to.textContent='@'+c.reply_to;to.hidden=false}else to.hidden=true}
    var ow=one('[data-gf-c-owner]');if(ow)ow.hidden=!c.owner;
    var tm=node.querySelector('[data-gf-c-time]');if(tm){tm.textContent=ago(c.at);tm.setAttribute('datetime',new Date(c.at).toISOString())}
    var box=node.querySelector('[data-gf-c-replies]');
    if(box){clear(box);(c.replies||[]).forEach(function(r){box.appendChild(render(r,true))});if(!(c.replies||[]).length)box.setAttribute('data-gf-empty','');}
    else (c.replies||[]).forEach(function(r){node.appendChild(render(r,true))});
    return node;
  }
  function fill(list,mode){
    all('[data-gf-comments]').forEach(function(box){
      clear(box);
      if(mode==='off'){box.setAttribute('data-gf-off','');return}
      if(!list.length)box.setAttribute('data-gf-empty','');else box.removeAttribute('data-gf-empty');
      list.forEach(function(c){box.appendChild(render(c))});
    });
    if(mode==='off')all('[data-gf-comment-form]').forEach(function(f){f.setAttribute('data-gf-off','');f.hidden=true});
  }
  var home=null,replying=null;
  function replyForm(){return d.querySelector('[data-gf-comment-form]')}
  function startReply(item){
    var f=replyForm();if(!f)return;
    if(!home){home=d.createComment('gf-form');f.parentNode.insertBefore(home,f)}
    var root=item.parentElement&&item.parentElement.closest('[data-gf-id]')||item;
    replying={id:item.getAttribute('data-gf-id'),root:root};
    var who=item.querySelector('[data-gf-c-name]');
    all('[data-gf-reply-to]').forEach(function(el){el.textContent='Replying to '+(who?who.textContent:'this comment');el.hidden=false});
    all('[data-gf-reply-cancel]').forEach(function(el){el.hidden=false});
    f.setAttribute('data-gf-replying','');
    var box=root.querySelector('[data-gf-c-replies]');
    (box&&box.parentNode?box.parentNode:root).insertBefore(f,box?box.nextSibling:null);
    var t=f.querySelector('[name=text]');if(t)t.focus();
  }
  function endReply(){
    var f=replyForm();replying=null;
    all('[data-gf-reply-to]').forEach(function(el){el.textContent='';el.hidden=true});
    all('[data-gf-reply-cancel]').forEach(function(el){el.hidden=true});
    if(f){f.removeAttribute('data-gf-replying');if(home&&home.parentNode)home.parentNode.insertBefore(f,home)}
  }
  all('[data-gf-reply-to],[data-gf-reply-cancel]').forEach(function(el){el.hidden=true});
  all('[data-gf-comments],[data-gf-comment-form]').forEach(function(el){el.setAttribute('data-nosnippet','')});
  var hasUi=all('[data-gf-like],[data-gf-like-count],[data-gf-comments],[data-gf-comment-count],[data-gf-comment-form]').length>0;
  if(hasUi){
    if(preview){paintLike();setText('[data-gf-comment-count]',0);fill([],'open')}
    else fetch('/_e?p='+encodeURIComponent(path),{credentials:'same-origin'}).then(function(r){return r.json()}).then(function(j){
      likes=j.likes||0;paintLike();setText('[data-gf-comment-count]',j.comments||0);fill(j.list||[],j.mode);
    }).catch(function(){paintLike()});
  }
  var opened=Date.now();
  all('[data-gf-comment-form] [name=name]').forEach(function(el){if(!el.value)el.value=store('gf_name')||''});
  all('[data-gf-comment-form]').forEach(function(f){
    if(!f.querySelector('[name=website]')){var h=d.createElement('input');h.name='website';h.tabIndex=-1;h.autocomplete='off';h.setAttribute('aria-hidden','true');h.style.cssText='position:absolute;left:-9999px;width:1px;height:1px;opacity:0';f.appendChild(h)}
  });
  var ERR={empty:'Please write a comment first.',too_long:'That comment is too long.',link:'Links are not allowed in comments.',spam:'That looks like spam.',rate:'You are commenting too fast. Try again later.',busy:'Comments are busy right now. Try again later.',duplicate:'You already posted that.',off:'Comments are closed.',parent_gone:'That comment is no longer available.',thread_full:'This conversation is full.',challenge:'Please complete the human check and try again.'};
  d.addEventListener('submit',function(e){
    var f=e.target;if(!f||!f.matches||!f.matches('[data-gf-comment-form]'))return;
    e.preventDefault();
    if(preview){msg('[data-gf-comment-msg]','Preview: comments work on the published site.');return}
    var get=function(n){var el=f.querySelector('[name='+n+']');return el?el.value:''};
    var btn=f.querySelector('[type=submit],button:not([type])');if(btn)btn.disabled=true;
    var rep=replying;var nm=get('name').trim();if(nm)store('gf_name',nm.slice(0,30));
    window.__gfHuman().then(function(tk){return post('/_e/comment',{p:path,name:get('name'),text:get('text'),website:get('website'),t:Date.now()-opened,parent:rep?rep.id:undefined,cf_turnstile:tk||undefined})}).then(function(j){
      if(j.ok){
        var t=f.querySelector('[name=text]');if(t)t.value='';
        if(j.status==='live'&&j.comment){
          if(rep){var box=rep.root.querySelector('[data-gf-c-replies]')||rep.root;if(box.removeAttribute)box.removeAttribute('data-gf-empty');box.appendChild(render(j.comment,true))}
          else all('[data-gf-comments]').forEach(function(box){box.removeAttribute('data-gf-empty');box.insertBefore(render(j.comment),box.querySelector(':scope > [data-gf-id]'))});
          all('[data-gf-comment-count]').forEach(function(el){el.textContent=String((parseInt(el.textContent,10)||0)+1)});msg('[data-gf-comment-msg]','Thanks!')}
        else msg('[data-gf-comment-msg]','Thanks! Your comment will appear after review.');
        if(rep)endReply();
        track('comment');
      }else msg('[data-gf-comment-msg]',ERR[j.error]||'Could not post your comment. Try again later.');
    }).catch(function(){msg('[data-gf-comment-msg]','Could not post your comment. Try again later.')}).then(function(){if(btn)btn.disabled=false});
  });
  var NET={x:'https://x.com/intent/post?url={u}&text={t}',facebook:'https://www.facebook.com/sharer/sharer.php?u={u}',reddit:'https://www.reddit.com/submit?url={u}&title={n}',whatsapp:'https://wa.me/?text={t}%20{u}',telegram:'https://t.me/share/url?url={u}&text={t}'};
  function sharePath(u){try{var x=new URL(u);return x.pathname+x.search}catch(e){return pub}}
  function copy(u){
    var done=function(){msg('[data-gf-share-msg]','Link copied');track('share',{via:'copy',path:sharePath(u)})};
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(u).then(done,function(){prompt('Copy this link',u)});else{prompt('Copy this link',u)}
  }
  d.addEventListener('click',function(e){
    var t=e.target;if(!t||!t.closest)return;
    var rb=t.closest('[data-gf-c-reply]');
    if(rb){e.preventDefault();var item=rb.closest('[data-gf-id]');if(item)startReply(item);return}
    if(t.closest('[data-gf-reply-cancel]')){e.preventDefault();endReply();return}
    var lb=t.closest('[data-gf-like]');
    if(lb){
      e.preventDefault();if(preview){liked=!liked;likes+=liked?1:-1;paintLike();return}
      var want=!liked;liked=want;likes=Math.max(0,likes+(want?1:-1));paintLike();store(LK,want?'1':null);
      post('/_e/like',{p:path,on:want}).then(function(j){if(j.ok){likes=j.likes;paintLike();if(want)track('like')}}).catch(function(){});
      return;
    }
    var sb=t.closest('[data-gf-share]');
    if(sb){
      e.preventDefault();
      var u=gfShareUrl(sb.getAttribute('data-gf-share-url'),location.origin,preview?location.href:location.origin+pub),net=sb.getAttribute('data-gf-share');
      var title=(sb.getAttribute('data-gf-share-title')||'').trim()||d.title,text=(sb.getAttribute('data-gf-share-text')||'').trim(),sp=sharePath(u);
      if(NET[net]){window.open(NET[net].replace('{u}',encodeURIComponent(u)).replace('{t}',encodeURIComponent(text||title)).replace('{n}',encodeURIComponent(title)),'_blank','noopener,width=640,height=560');track('share',{via:net,path:sp});return}
      if(net!=='copy'&&navigator.share&&matchMedia('(pointer:coarse)').matches){var sd={title:title,url:u};if(text)sd.text=text;navigator.share(sd).then(function(){track('share',{via:'native',path:sp})}).catch(function(){});return}
      copy(u);
    }
  });
})();(function(){
  if(window.GF_PREVIEW&&!window.GF_PREVIEW_SAAS)return;
  var d=document;
  try{if(!/(?:^|;\s*)gf_src=/.test(d.cookie)){var q=new URLSearchParams(location.search),cut=function(x){return String(x||'').slice(0,120)},rf='';
    try{if(d.referrer){var ru=new URL(d.referrer);if(ru.host!==location.host)rf=ru.host+ru.pathname}}catch(e){}
    var ad=q.get('gclid')?'google-ads':q.get('fbclid')?'facebook-ads':q.get('msclkid')?'bing-ads':q.get('ttclid')?'tiktok-ads':'';
    var sv={r:cut(rf),l:cut(location.pathname),s:cut(q.get('utm_source')||ad),m:cut(q.get('utm_medium')),c:cut(q.get('utm_campaign')),k:cut(q.get('utm_term')||q.get('keyword')),t:Math.floor(Date.now()/1000)};
    d.cookie='gf_src='+encodeURIComponent(JSON.stringify(sv))+'; Path=/; Max-Age=15552000; SameSite=Lax'+(location.protocol==='https:'?'; Secure':'')}}catch(e){}
  var all=function(s){return Array.prototype.slice.call(d.querySelectorAll(s))};
  var here=function(){return location.pathname+location.search};
  function getJ(u){return fetch(u,{credentials:'same-origin'}).then(function(r){return r.json().then(function(j){if(!r.ok){var e=new Error(j.message||j.error||('HTTP '+r.status));e.code=j.error;e.status=r.status;throw e}return j})})}
  function postJ(u,b){return fetch(u,{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b||{})}).then(function(r){return r.json().then(function(j){if(!r.ok){var e=new Error(j.message||j.error||('HTTP '+r.status));e.code=j.error;e.status=r.status;if(j.reason)e.reason=j.reason;if(j.retry_after)e.retry_after=j.retry_after;throw e}return j})})}
  var meP=null;
  function me(fresh){if(!meP||fresh)meP=getJ('/_auth/me?next='+encodeURIComponent(here())).catch(function(e){return {logged_in:false,off:e.status===404}});return meP}
  function login(){location.href='/_auth/google/start?next='+encodeURIComponent(here())}
  function logout(){return postJ('/_auth/logout').then(function(){location.reload()})}
  function paint(s){
    try{d.dispatchEvent(new CustomEvent('gf:me',{detail:s}))}catch(e){}
    all('[data-gf-if-member]').forEach(function(el){el.hidden=!s.logged_in});
    all('[data-gf-if-guest]').forEach(function(el){el.hidden=!!s.logged_in});
    if(s.off)all('[data-gf-login],[data-gf-buy],[data-gf-subscribe],[data-gf-checkin]').forEach(function(el){el.hidden=true});
    var m=s.member||{};
    all('[data-gf-member-name]').forEach(function(el){el.textContent=m.name||''});
    all('[data-gf-member-email]').forEach(function(el){el.textContent=m.email||''});
    all('img[data-gf-member-avatar]').forEach(function(el){if(m.avatar)el.src=m.avatar;el.hidden=!m.avatar});
    var pz=s.paused||{};
    all('[data-gf-if-open]').forEach(function(el){el.hidden=!!pz[el.getAttribute('data-gf-if-open')]});
    all('[data-gf-if-paused]').forEach(function(el){el.hidden=!pz[el.getAttribute('data-gf-if-paused')]});
    if(pz.pay)all('[data-gf-buy],[data-gf-subscribe]').forEach(function(el){el.hidden=true});
    var cd=s.credits_detail||{};
    all('[data-gf-credits]').forEach(function(el){var b=el.getAttribute('data-gf-credits');el.textContent=String((b&&b in cd?cd[b]:s.credits)||0)});
    var plan=s.plan||null,lv=s.level||0,fs=s.features||[];
    all('[data-gf-plan-name]').forEach(function(el){el.textContent=plan?plan.name:''});
    all('[data-gf-plan-end]').forEach(function(el){el.textContent=plan&&plan.period_end?new Date(plan.period_end).toISOString().slice(0,10):''});
    all('[data-gf-if-subscribed]').forEach(function(el){el.hidden=!plan});
    all('[data-gf-if-free]').forEach(function(el){el.hidden=!!plan});
    all('[data-gf-if-level]').forEach(function(el){el.hidden=lv<Number(el.getAttribute('data-gf-if-level')||0)});
    all('[data-gf-if-feature]').forEach(function(el){el.hidden=fs.indexOf(el.getAttribute('data-gf-if-feature'))<0});
    all('[data-gf-cancel]').forEach(function(el){el.hidden=!(plan&&plan.renews)});
    all('[data-gf-resume]').forEach(function(el){el.hidden=!(plan&&!plan.renews)});
    all('[data-gf-manage]').forEach(function(el){el.hidden=!(plan&&plan.manage)});
    all('[data-gf-checkin]').forEach(function(el){
      if(s.off||(s.logged_in?!s.checkin:s.checkin_on===false)){el.hidden=true;return}
      var done=!!(s.checkin&&!s.checkin.available);el.disabled=done;
      if(done)el.setAttribute('data-gf-done','');else el.removeAttribute('data-gf-done');
    });
  }
  function refresh(){return me(true).then(function(s){paint(s);return s})}
  var catalog=null;
  function loadCatalog(){if(!catalog)catalog=getJ('/_pay/products').catch(function(){return {products:[],plans:[]}});return catalog}
  function listProducts(){return loadCatalog().then(function(j){return j.products||[]})}
  function listPlans(){return loadCatalog().then(function(j){return j.plans||[]})}
  function checkout(body,guest,w,s0){
    body.next=here();
    var away=function(u){if(w&&!w.closed){try{w.location.href=u;return}catch(e){}}location.href=u};
    var shut=function(){if(w&&!w.closed)try{w.close()}catch(e){}};
    return (s0?Promise.resolve(s0):me()).then(function(s){
      if(!s.logged_in&&!guest){shut();login();return}
      return postJ('/_pay/checkout',body).catch(function(e){shut();if(e.code==='login_required'&&!s.logged_in){login();return null}throw e}).then(function(j){
        if(!j)return;meP=null;
        if(j.url)away(j.url);
        else if(j.qr){shut();var stop=waitPaid(j.order);document.dispatchEvent(new CustomEvent('gf:pay-qr',{detail:{order:j.order,provider:j.provider,qr:j.qr,expires_at:j.expires_at,stop:stop}}))}
        else shut();
        return j});
    });
  }
  function blankTab(o){if(!(o&&o.newTab))return null;try{return window.open('about:blank','_blank')}catch(e){return null}}
  function payStatus(order){return getJ('/_pay/order/'+encodeURIComponent(order))}
  function waitPaid(order){var n=0,t=setInterval(function(){if(++n>150){clearInterval(t);return}payStatus(order).then(function(s){if(s.status==='paid'){clearInterval(t);document.dispatchEvent(new CustomEvent('gf:pay-done',{detail:s}));location.href=s.next||(location.pathname+'?paid=1')}else if(s.status==='canceled'){clearInterval(t);document.dispatchEvent(new CustomEvent('gf:pay-done',{detail:s}))}}).catch(function(){})},4000);return function(){clearInterval(t)}}
  function buy(key,provider,opts){var w=blankTab(opts);return Promise.all([me(),loadCatalog()]).then(function(r){var p=(r[1].products||[]).filter(function(x){return x.key===key})[0];return checkout({product:key,provider:provider||''},!!(p&&p.guest),w,r[0])},function(e){if(w&&!w.closed)try{w.close()}catch(x){}throw e})}
  var SBZ_SDK='https://checkout.subotiz.com/static/subotiz/v0/subotiz.js',sdkP={},embedCur=null;
  function loadSdk(u){return Promise.reject(new Error("Payments are not configured for this private preview. No payment was taken."));}
  function dropEmbed(){var c=embedCur;embedCur=null;if(c)try{c.destroy()}catch(e){}}
  function mount(sel,what,opts){
    var o=opts||{},w=what||{},body={provider:w.provider||'',embed:true};if(w.plan)body.plan=w.plan;else body.product=w.product;
    var guestOk=false;
    var fail=function(){var e=new Error('The payment form could not be loaded.');e.code='embed_failed';return Promise.reject(e)};
    var hosted=function(s0){if(o.fallback===false)return fail();var b={provider:w.provider||''};if(w.plan)b.plan=w.plan;else b.product=w.product;return checkout(b,guestOk,null,s0)};
    dropEmbed();
    var hasEl=!!document.querySelector(sel);
    return Promise.all([me(),loadCatalog(),hasEl?loadSdk(SBZ_SDK).then(function(){return true},function(){return false}):false]).then(function(r){
      if(!w.plan){var p=(r[1].products||[]).filter(function(x){return x.key===w.product})[0];guestOk=!!(p&&p.guest)}
      if(!r[0].logged_in&&(w.plan||!guestOk)){login();return null}
      if(!r[2])return hosted(r[0]);
      body.next=here();
      return postJ('/_pay/checkout',body).then(function(j){
        meP=null;
        if(!j.embed){if(j.url)location.href=j.url;return j}
        return loadSdk(j.embed.sdk||SBZ_SDK).then(function(){
          return window.Subotiz().initEmbeddedCheckout({fetchSessionId:function(){return Promise.resolve(j.embed.session_id)},environment:j.embed.environment,
            onComplete:function(){document.dispatchEvent(new CustomEvent('gf:pay-complete',{detail:{order:j.order}}));location.href='/_pay/subotiz/return?order='+encodeURIComponent(j.order)}});
        }).then(function(c){
          if(!document.querySelector(sel)){try{c.destroy()}catch(e){}throw new Error('gone')}
          embedCur=c;c.mount(sel);
          return {order:j.order,provider:j.provider,embedded:true,unmount:function(){if(embedCur===c)dropEmbed();else try{c.destroy()}catch(e){}}};
        }).catch(function(){return hosted()});
      });
    });
  }
  function restore(email){return postJ('/_auth/guest/restore',{email:String(email||'')}).then(function(j){return {ok:!!j.ok}})}
  function change(key){return subAction('change',key)}
  function subscribe(key,provider,opts){var w=blankTab(opts);return me().then(function(s){if(s.plan&&s.plan.key!==key){if(w&&!w.closed)try{w.close()}catch(e){}return change(key)}return checkout({plan:key,provider:provider||''},false,w,s)})}
  function subAction(a,plan){return postJ('/_pay/subscription',{action:a,plan:plan||''}).then(function(j){return refresh().then(function(){return j})})}
  function manage(){return postJ('/_pay/portal',{next:here()}).then(function(j){if(j.url)location.href=j.url;return j})}
  function checkin(){return me().then(function(s){if(!s.logged_in){login();return}return postJ('/_auth/checkin').then(function(j){return refresh().then(function(){return j})})})}
  function variants(tool){return getJ('/_ai/variants?tool='+encodeURIComponent(tool)).then(function(j){return j.variants||[]})}
  function aiFetch(u,init){return fetch(u,init).catch(function(){var e=new Error('Network error, please try again.');e.code='network';throw e}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok){var e=new Error(j.message||j.error||('HTTP '+r.status));e.code=j.error||'http_'+r.status;e.status=r.status;throw e}return j})})}
  function upload(file,opts){
    var fail=function(code,msg,status){var e=new Error(msg);e.code=code;if(status)e.status=status;return Promise.reject(e)};
    if(!file||typeof file.size!=='number')return fail('bad_request','Pick an image file.');
    if(file.type&&['image/jpeg','image/png','image/webp'].indexOf(file.type)<0)return fail('bad_type','Only JPEG, PNG or WebP images are accepted.');
    if(file.size>5*1024*1024)return fail('too_large','Images must be 5 MB or smaller.');
    var pair=opts&&opts.pair;
    var human=pair||!window.__gfHuman?Promise.resolve(''):me().then(function(s){return s&&s.logged_in?'':window.__gfHuman()}).catch(function(){return ''});
    return human.then(function(tk){
      var fd=new FormData();if(pair)fd.append('pair',String(pair));if(tk)fd.append('cf_turnstile',tk);fd.append('file',file,file.name||'image');
      return aiFetch('/_ai/upload',{method:'POST',credentials:'same-origin',body:fd}).then(function(j){return j.upload})
    })
  }
  function jobs(opts){var o=opts||{},q=[];if(o.tool)q.push('tool='+encodeURIComponent(o.tool));if(o.limit)q.push('limit='+encodeURIComponent(o.limit));if(o.before)q.push('before='+encodeURIComponent(o.before));
    return getJ('/_ai/jobs'+(q.length?'?'+q.join('&'):'')).then(function(j){return j.jobs||[]}).catch(function(e){if(e.status===401||e.status===404)return [];throw e})}
  function skip(id){return postJ('/_ai/skip',{job:id}).then(function(j){if(typeof j.credits==='number')all('[data-gf-credits]').forEach(function(el){el.textContent=String(j.credits)});return j.job})}
  function pair(opts){var b={};if(opts&&opts.max!=null)b.max=opts.max;return aiFetch('/_ai/pair',{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b)}).then(function(j){return j.pair})}
  function pairStatus(code){return aiFetch('/_ai/pair/'+encodeURIComponent(code),{credentials:'same-origin',cache:'no-store'}).then(function(j){return j.pair})}
  function pairCancel(code){return aiFetch('/_ai/pair/'+encodeURIComponent(code),{method:'DELETE',credentials:'same-origin'}).then(function(j){return {ok:!!j.ok}})}
  function run(tool,input,onUpdate,opts){
    var k='';try{var rb=crypto.getRandomValues(new Uint8Array(12));for(var ri=0;ri<rb.length;ri++)k+=('0'+rb[ri].toString(16)).slice(-2)}catch(x){k=String(Date.now())+String(Math.random()).slice(2,10)}
    return postJ('/_ai/run',{tool:tool,input:input||{},variant:opts&&opts.variant||undefined,k:k}).then(function(j){
      var id=j.job&&j.job.id;if(!id)throw new Error('no job');
      if(onUpdate)try{onUpdate(j.job)}catch(e){}
      if(typeof j.credits==='number')all('[data-gf-credits]').forEach(function(el){el.textContent=String(j.credits)});
      return new Promise(function(res,rej){
        var tries=0;
        (function tick(){
          tries++;
          getJ('/_ai/job/'+encodeURIComponent(id)).then(function(r){
            var job=r.job;if(onUpdate)try{onUpdate(job)}catch(e){}
            if(job.status==='succeeded')return res(job);
            if(job.status==='failed'||job.status==='canceled'){var e=new Error(job.message||job.error||'failed');e.code=job.error_code||('job_'+job.status);e.reason=job.error_reason||'';e.job=job;if(typeof r.credits==='number')all('[data-gf-credits]').forEach(function(el){el.textContent=String(r.credits)});return rej(e)}
            setTimeout(tick,tries<10?2000:5000);
          }).catch(function(e){if(tries>360)return rej(e);setTimeout(tick,5000)});
        })();
      });
    });
  }
  function credits(){return getJ('/_auth/credits').then(function(j){return j.history||[]})}
  credits.spend=function(key,amount,note){
    var b={key:String(key||''),amount:Number(amount)};if(note)b.note=String(note);
    var go=function(n){return postJ('/_auth/credits/spend',b).catch(function(e){if(e.code==='spend_pending'&&n<3)return new Promise(function(r){setTimeout(r,1000)}).then(function(){return go(n+1)});throw e})};
    return go(0).then(function(j){
      if(typeof j.credits==='number')all('[data-gf-credits]').forEach(function(el){if(!el.getAttribute('data-gf-credits'))el.textContent=String(j.credits)});
      if(!j.already)refresh();
      return {key:j.key,amount:j.amount,already:!!j.already,at:j.at,credits:j.credits}});
  };
  credits.unlocked=function(keys){
    var q=keys==null?'':'?keys='+encodeURIComponent([].concat(keys).join(','));
    return getJ('/_auth/credits/unlocked'+q).then(function(j){return j.unlocked||{}}).catch(function(e){if(e.status===401||e.status===404)return {};throw e});
  };
  function orders(opts){var q=[];if(opts&&opts.all)q.push('all=1');if(opts&&opts.limit)q.push('limit='+Number(opts.limit));return getJ('/_auth/orders'+(q.length?'?'+q.join('&'):'')).then(function(j){return j.orders||[]})}
  window.GF={me:function(){return me()},login:login,restore:restore,logout:logout,refresh:refresh,checkin:checkin,credits:credits,orders:orders,ai:{run:run,variants:variants,jobs:jobs,skip:skip,upload:upload,pair:pair,pairStatus:pairStatus,pairCancel:pairCancel},pay:{products:listProducts,plans:listPlans,buy:buy,mount:mount,status:payStatus,subscribe:subscribe,cancel:function(){return subAction('cancel')},resume:function(){return subAction('resume')},change:change,manage:manage}};
  var ACTS='[data-gf-login],[data-gf-logout],[data-gf-buy],[data-gf-subscribe],[data-gf-cancel],[data-gf-resume],[data-gf-manage],[data-gf-checkin]';
  d.addEventListener('click',function(e){
    var t=e.target&&e.target.closest?e.target.closest(ACTS):null;if(!t)return;
    e.preventDefault();
    if(t.hasAttribute('data-gf-login'))return login();
    if(t.hasAttribute('data-gf-logout'))return logout();
    if(t.disabled||t.getAttribute('aria-busy')==='true')return;
    var p=t.getAttribute('data-gf-provider');var job=null;var nt={newTab:t.hasAttribute('data-gf-new-tab')};
    if(t.hasAttribute('data-gf-buy'))job=buy(t.getAttribute('data-gf-buy'),p,nt);
    else if(t.hasAttribute('data-gf-subscribe'))job=subscribe(t.getAttribute('data-gf-subscribe'),p,nt);
    else if(t.hasAttribute('data-gf-cancel'))job=subAction('cancel');
    else if(t.hasAttribute('data-gf-resume'))job=subAction('resume');
    else if(t.hasAttribute('data-gf-manage'))job=manage();
    else if(t.hasAttribute('data-gf-checkin'))job=checkin();
    if(!job)return;
    t.setAttribute('aria-busy','true');
    job.then(function(){t.removeAttribute('aria-busy')},function(err){t.removeAttribute('aria-busy');alert(err.message)});
  });
  function payBack(){
    if(typeof URLSearchParams==='undefined')return;
    var q=new URLSearchParams(location.search);var paid=q.get('paid')==='1',pend=q.get('payment')==='pending';
    all('[data-gf-if-paid]').forEach(function(el){el.hidden=!paid});
    all('[data-gf-if-pending]').forEach(function(el){el.hidden=!pend});
    if((paid||pend)&&history.replaceState){q.delete('paid');q.delete('payment');var rest=q.toString();history.replaceState(history.state,'',location.pathname+(rest?'?'+rest:'')+location.hash)}
  }
  function boot(){
    payBack();
    if(d.querySelector('[data-gf-login],[data-gf-logout],[data-gf-if-member],[data-gf-if-guest],[data-gf-member-name],[data-gf-member-email],[data-gf-member-avatar],[data-gf-credits],[data-gf-checkin],[data-gf-plan-name],[data-gf-plan-end],[data-gf-if-open],[data-gf-if-paused],[data-gf-buy],[data-gf-subscribe],[data-gf-if-subscribed],[data-gf-if-free],[data-gf-if-level],[data-gf-if-feature],[data-gf-cancel],[data-gf-resume],[data-gf-manage]'))me().then(paint);
    var priced=all('[data-gf-price],[data-gf-original-price],[data-gf-discount]');
    if(priced.length)loadCatalog().then(function(j){
      var items=(j.products||[]).concat(j.plans||[]);
      var find=function(k){return items.filter(function(x){return x.key===k})[0]};
      all('[data-gf-price]').forEach(function(el){var p=find(el.getAttribute('data-gf-price'));if(p)el.textContent=p.price_text});
      all('[data-gf-original-price]').forEach(function(el){var p=find(el.getAttribute('data-gf-original-price'));el.hidden=!(p&&p.original_price_text);if(p)el.textContent=p.original_price_text||''});
      all('[data-gf-discount]').forEach(function(el){var p=find(el.getAttribute('data-gf-discount'));el.hidden=!(p&&p.discount);if(p&&p.discount)el.textContent='-'+p.discount+'%'});
    });
  }
  if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',boot);else boot();
})();(function(){
  var d=document,w=window,nav=navigator,preview=!!w.GF_PREVIEW,G=w.GF=w.GF||{};
  var all=function(s){return Array.prototype.slice.call(d.querySelectorAll(s))};
  var zh=/^zh/i.test(d.documentElement.lang||'');
  var TEXT=zh?{"denied":"\u901a\u77e5\u88ab\u6d4f\u89c8\u5668\u62e6\u4f4f\u4e86\uff1a\u5230\u6d4f\u89c8\u5668\u7684\u7f51\u7ad9\u8bbe\u7f6e\u91cc\u5141\u8bb8\u672c\u7ad9\u53d1\u901a\u77e5\uff0c\u518d\u70b9\u4e00\u6b21","unsupported":"\u8fd9\u4e2a\u6d4f\u89c8\u5668\u6536\u4e0d\u4e86\u901a\u77e5","rate":"\u64cd\u4f5c\u592a\u9891\u7e41\u4e86\uff0c\u660e\u5929\u518d\u8bd5","bad_email":"\u90ae\u7bb1\u5730\u5740\u597d\u50cf\u4e0d\u5bf9","not_ready":"\u90ae\u4ef6\u8ba2\u9605\u6682\u65f6\u8fd8\u4e0d\u80fd\u7528","busy":"\u4eca\u5929\u8ba2\u9605\u7684\u4eba\u592a\u591a\u4e86\uff0c\u660e\u5929\u518d\u8bd5","challenge":"\u8bf7\u5148\u5b8c\u6210\u4eba\u673a\u9a8c\u8bc1\u518d\u63d0\u4ea4","send_failed":"\u786e\u8ba4\u4fe1\u6ca1\u53d1\u51fa\u53bb\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5","network":"\u7f51\u7edc\u4e0d\u901a\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5","ok":"\u786e\u8ba4\u4fe1\u5df2\u7ecf\u53d1\u5230\u4f60\u7684\u90ae\u7bb1\uff0c\u70b9\u4fe1\u91cc\u7684\u6309\u94ae\u5c31\u8ba2\u597d\u4e86\uff08\u6ca1\u6536\u5230\u7684\u8bdd\u770b\u770b\u5783\u573e\u90ae\u4ef6\uff09","throttled":"\u4e0d\u4e45\u524d\u5df2\u7ecf\u7ed9\u8fd9\u4e2a\u90ae\u7bb1\u53d1\u8fc7\u786e\u8ba4\u4fe1\u4e86\uff0c\u5148\u53bb\u90ae\u7bb1\u91cc\u627e\u627e\uff08\u4e5f\u770b\u770b\u5783\u573e\u90ae\u4ef6\uff09\uff1b\u6ca1\u6709\u7684\u8bdd\u660e\u5929\u518d\u8bd5","other":"\u51fa\u4e86\u70b9\u95ee\u9898\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5"}:{"denied":"Notifications are blocked. Allow them for this site in your browser settings, then tap again.","unsupported":"This browser can't receive notifications.","rate":"Too many tries. Please try again tomorrow.","bad_email":"That doesn't look like an email address.","not_ready":"Email updates aren't available yet.","busy":"Too many sign-ups today. Please try again tomorrow.","challenge":"Please complete the check and try again.","send_failed":"We couldn't send the confirmation email. Please try again later.","network":"You seem to be offline. Please try again.","ok":"Check your inbox and tap the button in the email to confirm (look in spam if it is not there).","throttled":"We already sent a confirmation email to this address recently. Check your inbox and spam folder, or try again tomorrow.","other":"Something went wrong. Please try again later."};
  function err(code){var e=new Error(TEXT[code==='bad_subscription'?'unsupported':code]||TEXT.other);e.code=code;return e}
  function post(u,b){return fetch(u,{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b||{})}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok||j.error){var e=err(j.error||'other');e.status=r.status;throw e}return j})},function(){throw err('network')})}
  function tz(){try{return Intl.DateTimeFormat().resolvedOptions().timeZone||''}catch(e){return ''}}
  function hasManifest(){return !!d.querySelector('link[rel="manifest"][href="/manifest.webmanifest"]')}
  function standalone(){return !!((w.matchMedia&&w.matchMedia('(display-mode: standalone)').matches)||nav.standalone)}
  function isIos(){var u=nav.userAgent||'';return /iPhone|iPad|iPod/.test(u)||(/Macintosh/.test(u)&&nav.maxTouchPoints>1)}
  var bip=null,installed=false;
  w.addEventListener('beforeinstallprompt',function(e){bip=e;if(d.querySelector('[data-gf-install]'))e.preventDefault();paint()});
  w.addEventListener('appinstalled',function(){installed=true;bip=null;paint()});
  function installState(){if(installed||standalone())return 'installed';if(bip)return 'prompt';if(isIos())return 'ios';return 'unavailable'}
  function install(){var s=installState();if(s!=='prompt')return Promise.resolve(s);var e=bip;bip=null;return Promise.resolve(e.prompt()).then(function(){return e.userChoice}).then(function(c){var r=c&&c.outcome==='accepted'?'accepted':'dismissed';if(r==='accepted')installed=true;paint();return r})}
  function pushOk(){return 'serviceWorker' in nav&&'PushManager' in w&&'Notification' in w}
  function reg(){return nav.serviceWorker.register('/_sw.js',{scope:'/'}).then(function(){return nav.serviceWorker.ready})}
  function u8(s){var p=s.replace(/-/g,'+').replace(/_/g,'/');p+='==='.slice((p.length+3)%4);var b=atob(p),o=new Uint8Array(b.length);for(var i=0;i<b.length;i++)o[i]=b.charCodeAt(i);return o}
  function sameKey(a,b){if(!a)return true;a=new Uint8Array(a);if(a.length!==b.length)return false;for(var i=0;i<a.length;i++)if(a[i]!==b[i])return false;return true}
  var LS='gf_push';
  function saved(){try{return JSON.parse(localStorage.getItem(LS)||'[]')||[]}catch(e){return []}}
  function save(t){try{localStorage.setItem(LS,JSON.stringify(t||[]))}catch(e){}}
  function permission(){return new Promise(function(ok){if(Notification.permission!=='default')return ok(Notification.permission);var r=Notification.requestPermission(ok);if(r&&r.then)r.then(ok)})}
  function pushSubscribe(topic){
    topic=String(topic||'default');
    if(preview){var t=saved();if(t.indexOf(topic)<0)t.push(topic);save(t);paint();return Promise.resolve({topics:t,preview:true})}
    if(!pushOk())return Promise.reject(err(isIos()&&!standalone()?'install_first':'unsupported'));
    return permission().then(function(p){if(p!=='granted')throw err('denied')}).then(function(){return Promise.all([reg(),fetch('/_n/key').then(function(r){return r.json()},function(){throw err('network')})])}).then(function(x){
      var r=x[0],key=x[1]&&x[1].key;if(!key)throw err('unavailable');var k=u8(key);
      return r.pushManager.getSubscription().then(function(s){if(s&&!sameKey(s.options&&s.options.applicationServerKey,k))return s.unsubscribe().then(function(){return null});return s}).then(function(s){return s||r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:k})});
    }).then(null,function(e){throw e.code?e:friendly(e)}).then(function(s){return post('/_n/push',{sub:s.toJSON(),topic:topic,tz:tz()})}).then(function(j){save(j.topics);paint();return {topics:j.topics||[]}});
  }
  function friendly(e){var x=err(Notification.permission==='denied'?'denied':'unsupported');x.cause=e;return x}
  function current(){if(!pushOk())return Promise.resolve(null);return nav.serviceWorker.getRegistration('/').then(function(r){return r?r.pushManager.getSubscription():null})}
  function pushUnsubscribe(topic){
    if(preview){var t=topic?saved().filter(function(x){return x!==topic}):[];save(t);paint();return Promise.resolve({topics:t,preview:true})}
    return current().then(function(s){
      if(!s){save([]);paint();return {topics:[]}}
      return post('/_n/push/off',{endpoint:s.endpoint,topic:topic||undefined}).then(function(j){var t=j.topics||[];save(t);return (t.length?Promise.resolve():s.unsubscribe().catch(function(){})).then(function(){paint();return {topics:t}})});
    });
  }
  function pushStatus(){
    var out={supported:pushOk(),permission:'Notification' in w?Notification.permission:'unsupported',topics:[]};
    if(preview){out.topics=saved();return Promise.resolve(out)}
    if(!out.supported)return Promise.resolve(out);
    return current().then(function(s){if(!s){save([]);return out}return post('/_n/push/state',{endpoint:s.endpoint}).then(function(j){save(j.topics);out.topics=j.topics||[];return out},function(){out.topics=saved();return out})});
  }
  var opened=Date.now();
  function subscribe(email,topic,extra){
    if(preview)return Promise.resolve({status:'pending',preview:true});
    return (w.__gfHuman?w.__gfHuman():Promise.resolve('')).then(function(tk){return post('/_n/email',{email:String(email||''),topic:String(topic||'default'),tz:tz(),t:Date.now()-opened,website:(extra&&extra.website)||undefined,cf_turnstile:tk||undefined})}).then(function(j){var r={status:j.status||'pending'};if(j.retry_after)r.retry_after=j.retry_after;return r});
  }
  var R={install:install,installState:installState,push:{subscribe:pushSubscribe,unsubscribe:pushUnsubscribe,status:pushStatus},subscribe:subscribe};
  for(var k in R)G[k]=R[k];
  function iosHint(){all('[data-gf-install-ios]').forEach(function(x){x.hidden=false})}
  function paint(){
    var st=installState();
    all('[data-gf-install]').forEach(function(el){el.hidden=!(st==='prompt'||st==='ios')});
    var on=saved(),can=pushOk()||(isIos()&&!standalone());
    all('[data-gf-push]').forEach(function(el){var t=el.getAttribute('data-gf-push')||'default',yes=on.indexOf(t)>=0;el.hidden=!can;el.setAttribute('aria-pressed',yes?'true':'false');if(yes)el.setAttribute('data-gf-done','');else el.removeAttribute('data-gf-done')});
  }
  function say(box,text,fallback){if(box){box.textContent=text;box.hidden=false}else if(fallback)alert(text)}
  d.addEventListener('click',function(e){
    var t=e.target&&e.target.closest?e.target.closest('[data-gf-install],[data-gf-push]'):null;if(!t)return;
    e.preventDefault();if(t.getAttribute('aria-busy')==='true')return;
    if(t.hasAttribute('data-gf-install')){install().then(function(r){if(r==='ios')iosHint()});return}
    var topic=t.getAttribute('data-gf-push')||'default',on=saved().indexOf(topic)>=0;
    t.setAttribute('aria-busy','true');
    (on?pushUnsubscribe(topic):pushSubscribe(topic)).then(function(){t.removeAttribute('aria-busy');var b=d.querySelector('[data-gf-push-msg]');if(b)b.hidden=true},function(er){t.removeAttribute('aria-busy');if(er.code==='install_first')return iosHint();say(d.querySelector('[data-gf-push-msg]'),er.message,true)});
  });
  d.addEventListener('submit',function(e){
    var f=e.target&&e.target.closest?e.target.closest('form[data-gf-newsletter]'):null;if(!f)return;
    e.preventDefault();if(f.getAttribute('aria-busy')==='true')return;
    var em=f.querySelector('[name="email"]'),hp=f.querySelector('[name="website"]'),btn=f.querySelector('[type="submit"],button'),box=f.querySelector('[data-gf-newsletter-msg]');
    f.setAttribute('aria-busy','true');if(btn)btn.disabled=true;
    subscribe(em?em.value:'',f.getAttribute('data-gf-newsletter')||'default',{website:hp&&hp.value}).then(function(r){
      f.removeAttribute('aria-busy');if(btn)btn.disabled=false;
      if(r&&r.status==='throttled'){say(box,TEXT.throttled,true);return}
      f.setAttribute('data-gf-done','');
      Array.prototype.slice.call(f.querySelectorAll('[data-gf-newsletter-done]')).forEach(function(x){x.hidden=false});say(box,TEXT.ok,false);
    },function(er){f.removeAttribute('aria-busy');if(btn)btn.disabled=false;say(box,er.message,true)});
  });
  function boot(){
    paint();
    if(preview||!('serviceWorker' in nav))return;
    var later=function(f){try{var p=f();if(p&&typeof p.then==='function')p.then(null,function(){})}catch(e){}};
    var regLater=function(){later(function(){return nav.serviceWorker.register('/_sw.js',{scope:'/'})})};
    if(hasManifest()){if(d.readyState==='complete')regLater();else w.addEventListener('load',regLater)}
    else if(nav.serviceWorker.controller)later(function(){var g=nav.serviceWorker.getRegistration('/');return g&&typeof g.then==='function'?g.then(function(r){if(!r||!r.active||!r.pushManager||!/\/_sw\.js$/.test(r.active.scriptURL))return;return r.pushManager.getSubscription().then(function(s){if(!s)return r.unregister()})}):g});
    if(saved().length)pushStatus().then(paint).catch(function(){});
  }
  if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',boot);else boot();
})();(function(){
  var d=document,w=window,preview=!!w.GF_PREVIEW,G=w.GF=w.GF||{};
  var all=function(s){return Array.prototype.slice.call(d.querySelectorAll(s))};
  var zh=/^zh/i.test(d.documentElement.lang||'');
  var TEXT=zh?{"empty":"\u5148\u5199\u4e0b\u4f60\u7684\u95ee\u9898","too_long":"\u5185\u5bb9\u592a\u957f\u4e86\uff0c\u6700\u591a 4000 \u5b57","bad_email":"\u90ae\u7bb1\u5730\u5740\u597d\u50cf\u4e0d\u5bf9","rate":"\u4eca\u5929\u63d0\u4ea4\u5f97\u592a\u591a\u4e86\uff0c\u660e\u5929\u518d\u8bd5","busy":"\u73b0\u5728\u63d0\u4ea4\u7684\u4eba\u592a\u591a\u4e86\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5","challenge":"\u8bf7\u5148\u5b8c\u6210\u4eba\u673a\u9a8c\u8bc1\u518d\u63d0\u4ea4","not_found":"\u8fd9\u4e2a\u5de5\u5355\u627e\u4e0d\u5230\u4e86","network":"\u7f51\u7edc\u4e0d\u901a\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5","other":"\u51fa\u4e86\u70b9\u95ee\u9898\uff0c\u8fc7\u4e00\u4f1a\u513f\u518d\u8bd5","ok":"\u5df2\u7ecf\u6536\u5230\uff0c\u56de\u590d\u4f1a\u663e\u793a\u5728\u8fd9\u4e2a\u9875\u9762\u4e0a\u7684\u300c\u6211\u7684\u5de5\u5355\u300d\u91cc","me":"\u6211","site":"\u56de\u590d","open":"\u7b49\u5f85\u56de\u590d","answered":"\u5df2\u56de\u590d","closed":"\u5df2\u5904\u7406","reply":"\u8ffd\u95ee","send":"\u53d1\u9001","empty_list":"\u8fd8\u6ca1\u6709\u63d0\u4ea4\u8fc7\u5de5\u5355"}:{"empty":"Please describe your question first.","too_long":"That is too long (4000 characters max).","bad_email":"That doesn't look like an email address.","rate":"Too many requests today. Please try again tomorrow.","busy":"We are getting a lot of requests. Please try again in a while.","challenge":"Please complete the check and try again.","not_found":"This ticket could not be found.","network":"You seem to be offline. Please try again.","other":"Something went wrong. Please try again later.","ok":"Got it. Our reply will show up under \"My tickets\" on this site.","me":"You","site":"Reply","open":"Waiting for reply","answered":"Answered","closed":"Closed","reply":"Add a message","send":"Send","empty_list":"No tickets yet."};
  var opened=Date.now(),last=null,seenSent=false;
  var path=(location.pathname.replace(/\/+$/,'')||'/');
  function err(code){var e=new Error(TEXT[code]||TEXT.other);e.code=code;return e}
  function req(m,b){return fetch('/_t'+(m==='SEEN'?'?seen=1':''),m==='POST'?{method:'POST',headers:{'content-type':'application/json'},credentials:'same-origin',body:JSON.stringify(b||{})}:{credentials:'same-origin'}).then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok||j.error){var e=err(j.error||'other');e.status=r.status;throw e}return j})},function(){throw err('network')})}
  function human(){return w.__gfHuman?w.__gfHuman().catch(function(){return ''}):Promise.resolve('')}
  function emit(j){last=j;try{d.dispatchEvent(new CustomEvent('gf:tickets',{detail:j}))}catch(e){}paint()}
  function list(){if(preview){var j={tickets:[],unread:0,preview:true};emit(j);return Promise.resolve(j)}return req('GET').then(function(j){emit(j);return j})}
  function seen(){if(preview||!last||!last.unread)return Promise.resolve(last);return req('SEEN').then(function(j){emit(j);return j})}
  function send(o){o=o||{};var text=String(o.text||'').trim();if(text.length<2)return Promise.reject(err('empty'));
    if(preview)return Promise.resolve({ok:true,ticket:null,preview:true});
    return human().then(function(tk){return req('POST',{text:text,subject:o.subject||'',email:o.email||'',name:o.name||'',thread:o.thread||'',p:path,website:o.website||'',t:Date.now()-opened,cf_turnstile:tk||undefined})}).then(function(j){if(j&&j.ticket)mark();return list().then(function(){return j},function(){return j})})}
  G.ticket={send:send,list:list,seen:seen};
  function el(tag,cls,txt){var e=d.createElement(tag);if(cls)e.className=cls;if(txt!=null)e.textContent=txt;return e}
  function when(t){try{return new Date(t).toLocaleString()}catch(e){return ''}}
  function paintBadge(){var n=last?last.unread||0:0;all('[data-gf-ticket-badge]').forEach(function(b){if(n){b.hidden=false;b.textContent=String(n)}else b.hidden=true})}
  function paintList(){all('[data-gf-tickets]').forEach(function(box){
    var ts=(last&&last.tickets)||[];box.textContent='';
    if(!ts.length){box.setAttribute('data-gf-empty','');box.appendChild(el('p','gf-ticket-empty',TEXT.empty_list));return}
    box.removeAttribute('data-gf-empty');
    ts.forEach(function(t){
      var c=el('div','gf-ticket');c.setAttribute('data-status',t.status);c.setAttribute('data-id',t.id);if(t.unread)c.setAttribute('data-gf-unread','');
      var h=el('div','gf-ticket-head');h.appendChild(el('b','gf-ticket-subject',t.subject||''));h.appendChild(el('span','gf-ticket-status',TEXT[t.status]||t.status));c.appendChild(h);
      (t.messages||[]).forEach(function(m){var x=el('div','gf-ticket-msg');x.setAttribute('data-from',m.from);x.appendChild(el('div','gf-ticket-who',(m.from==='me'?TEXT.me:TEXT.site)+' · '+when(m.at)));var p=el('div','gf-ticket-text',m.text);p.style.whiteSpace='pre-wrap';x.appendChild(p);c.appendChild(x)});
      var f=el('form','gf-ticket-reply');var ta=el('textarea');ta.name='text';ta.rows=2;ta.placeholder=TEXT.reply;var bt=el('button',null,TEXT.send);bt.type='submit';var ms=el('div','gf-ticket-note');
      f.appendChild(ta);f.appendChild(bt);f.appendChild(ms);
      f.addEventListener('submit',function(e){e.preventDefault();bt.disabled=true;send({text:ta.value,thread:t.id}).then(function(){},function(x){ms.textContent=x.message;bt.disabled=false})});
      c.appendChild(f);box.appendChild(c)})
  })}
  function paint(){paintBadge();paintList();watchSeen()}
  var io=null;
  function watchSeen(){if(!last||!last.unread||seenSent)return;var boxes=all('[data-gf-tickets]');if(!boxes.length)return;
    if(!('IntersectionObserver' in w)){seenSent=true;seen();return}
    if(io)io.disconnect();io=new IntersectionObserver(function(es){if(es.some(function(x){return x.isIntersecting})){io.disconnect();seenSent=true;seen().then(function(){seenSent=false},function(){seenSent=false})}});boxes.forEach(function(b){io.observe(b)})}
  function bindForms(){all('form[data-gf-ticket]').forEach(function(f){if(f.__gfT)return;f.__gfT=1;
    if(!f.querySelector('[name="website"]')){var hp=d.createElement('input');hp.name='website';hp.tabIndex=-1;hp.autocomplete='off';hp.setAttribute('aria-hidden','true');hp.style.cssText='position:absolute;left:-9999px;width:1px;height:1px;opacity:0';f.appendChild(hp)}
    var v=function(n){var x=f.querySelector('[name="'+n+'"]');return x?x.value:''};
    var say=function(t){var m=f.querySelectorAll('[data-gf-ticket-msg]');for(var i=0;i<m.length;i++)m[i].textContent=t;if(!m.length&&t&&t!==TEXT.ok)alert(t)};
    f.addEventListener('submit',function(e){e.preventDefault();var b=f.querySelector('[type="submit"]');if(b)b.disabled=true;
      send({text:v('text'),subject:v('subject'),email:v('email'),name:v('name'),website:v('website')}).then(function(){f.reset();f.setAttribute('data-gf-done','');say(TEXT.ok);if(b)b.disabled=false},function(x){say(x.message);if(b)b.disabled=false})})})}
  var TK='gf_tk';
  function had(){try{return localStorage.getItem(TK)==='1'}catch(e){return false}}
  function mark(){try{localStorage.setItem(TK,'1')}catch(e){}}
  function start(){bindForms();if(d.querySelector('[data-gf-tickets]')||(had()&&d.querySelector('[data-gf-ticket-badge]')))list().then(function(j){if(j&&j.tickets&&j.tickets.length)mark()},function(){})}
  if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',start);else start();
})();(function(){
  var frame=document.querySelector('[data-gf-frame]');
  if(!frame)return;
  var started=false,t0=0,touched=false,f=null;
  var gm=document.querySelector('meta[name="gf-game"]');
  var base={game:(gm&&gm.getAttribute('content'))||'',title:(frame.getAttribute('data-gf-title')||'').slice(0,80),path:location.pathname};
  function track(name,props){
    var p={},k;for(k in base)p[k]=base[k];if(props)for(k in props)p[k]=props[k];
    try{if(window.pvuv)window.pvuv('event',name,p)}catch(e){}
  }
  function each(sel,fn){Array.prototype.forEach.call(frame.querySelectorAll(sel),fn)}
  each('[data-gf-loading]',function(el){el.hidden=true});
  function ready(f){
    if(frame.getAttribute('data-gf-state')==='playing')return;
    frame.setAttribute('data-gf-state','playing');
    f.style.opacity='1';
    each('[data-gf-loading]',function(el){el.hidden=true});
    track('play_loaded',{ms:Date.now()-t0});
  }
  function interact(){
    if(touched||!f)return;
    setTimeout(function(){
      if(touched||!f||document.activeElement!==f)return;
      touched=true;track('play_interact',{ms:Date.now()-t0});
    },0);
  }
  window.addEventListener('blur',interact);
  function start(auto){
    if(started)return;started=true;t0=Date.now();
    var src=frame.getAttribute('data-gf-src');
    if(!src)return;
    frame.setAttribute('data-gf-state','loading');
    document.documentElement.setAttribute('data-gf-playing','');
    each('[data-gf-cover]',function(el){el.hidden=true});
    each('[data-gf-loading]',function(el){el.hidden=false});
    f=document.createElement('iframe');
    f.src=src;f.title=frame.getAttribute('data-gf-title')||document.title;
    f.setAttribute('allow','fullscreen; autoplay; gamepad; accelerometer; gyroscope');
    f.setAttribute('allowfullscreen','');
    f.setAttribute('loading','eager');
    f.style.cssText='position:absolute;inset:0;width:100%;height:100%;border:0;display:block;opacity:0;transition:opacity .25s';
    if(getComputedStyle(frame).position==='static')frame.style.position='relative';
    f.addEventListener('load',function(){ready(f)});
    setTimeout(function(){ready(f)},20000);
    frame.appendChild(f);
    track('play_start',auto===true?{auto:true}:null);
    setTimeout(function(){track('play_60s')},60000);
  }
  function fsElement(){
    return document.fullscreenElement||document.webkitFullscreenElement||null;
  }
  function inFs(){
    var el=fsElement();
    return !!(el&&(el===frame||(frame.contains&&frame.contains(el))));
  }
  function markFs(on){
    if(on){frame.setAttribute('data-gf-fs','1');document.documentElement.setAttribute('data-gf-fs','1')}
    else{frame.removeAttribute('data-gf-fs');document.documentElement.removeAttribute('data-gf-fs')}
    each('[data-gf-exit-fullscreen]',function(el){el.hidden=!on});
  }
  function exitFs(){
    var fn=document.exitFullscreen||document.webkitExitFullscreen||document.webkitCancelFullScreen;
    if(fn){try{var p=fn.call(document);if(p&&p.catch)p.catch(function(){})}catch(e){}}
    if(screen.orientation&&screen.orientation.unlock){try{var u=screen.orientation.unlock();if(u&&u.catch)u.catch(function(){})}catch(e){}}
  }
  function enterFs(){
    var fn=frame.requestFullscreen||frame.webkitRequestFullscreen;
    if(fn){try{var p=fn.call(frame);if(p&&p.catch)p.catch(function(){})}catch(e){}}
    if(screen.orientation&&screen.orientation.lock){try{screen.orientation.lock('landscape').catch(function(){})}catch(e){}}
    track('fullscreen');
  }
  function fullscreen(){
    start();
    if(inFs()){exitFs();return}
    enterFs();
  }
  function syncFs(){markFs(inFs())}
  document.addEventListener('fullscreenchange',syncFs);
  document.addEventListener('webkitfullscreenchange',syncFs);
  document.addEventListener('keydown',function(e){
    if(!e||(e.key!=='Escape'&&e.key!=='Esc')||!inFs())return;
    exitFs();
  });
  each('[data-gf-exit-fullscreen]',function(el){el.hidden=true});
  document.addEventListener('click',function(e){
    var t=e.target;
    if(!t||!t.closest)return;
    if(t.closest('[data-gf-exit-fullscreen]')){e.preventDefault();exitFs();return}
    if(t.closest('[data-gf-fullscreen]')){e.preventDefault();fullscreen();return}
    if(t.closest('[data-gf-play]')){e.preventDefault();start()}
  });
  if(frame.hasAttribute('data-gf-autoload'))start(true);
})();