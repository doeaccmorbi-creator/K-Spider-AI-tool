/* =========================================================================
   Dr. Shreyansh Academy — Books Library (books.js)
   Premium students download the chapter books (Master Notes, Practice Book,
   Rank Booster) as Word files; teachers also get the Teacher Edition.
   Chapter 1 Practice Book is a free sample. Files are protected on the server
   (functions/tools/dsa-academy/assets/[[path]].js) — a link alone does not open them.
   NEW screen only; no existing screen is modified.
   To add Chemistry / Physics later: upload the files to assets/<Subject>/chN/ (capital first letter, e.g. Biology) and add the chapter
   titles in BOOKS below.
   ========================================================================= */
(function(){
'use strict';
var BOOKS={
  Biology:{ cls:'Class 11', unit:{1:'I',5:'II',8:'III',11:'IV',14:'V'}, titles:{
    1:'The Living World',2:'Biological Classification',3:'Plant Kingdom',4:'Animal Kingdom',5:'Morphology of Flowering Plants',
    6:'Anatomy of Flowering Plants',7:'Structural Organisation in Animals',8:'Cell: The Unit of Life',9:'Cell Cycle and Cell Division',
    10:'Biomolecules',11:'Photosynthesis in Higher Plants',12:'Respiration in Plants',13:'Plant Growth and Development',
    14:'Breathing and Exchange of Gases',15:'Body Fluids and Circulation',16:'Digestion and Absorption',
    17:'Excretory Products and their Elimination',18:'Locomotion and Movement',19:'Neural Control and Coordination',
    20:'Chemical Coordination and Integration'} },
  Biology12:{ label:'Biology 12', cls:'Class 12', titles:{
    1:'Sexual Reproduction in Flowering Plants',2:'Human Reproduction',3:'Reproductive Health',4:'Principles of Inheritance and Variation',5:'Molecular Basis of Inheritance',6:'Evolution',7:'Human Health and Disease',8:'Microbes in Human Welfare',9:'Biotechnology: Principles and Processes',10:'Biotechnology and its Applications',11:'Organisms and Populations',12:'Ecosystem',13:'Biodiversity and Conservation'} },
  Chemistry:{ cls:'Class 11', dir:'Chemistry11', titles:{
    1:'Some Basic Concepts of Chemistry',2:'Structure of Atom',3:'Classification of Elements and Periodicity in Properties',4:'Chemical Bonding and Molecular Structure',5:'States of Matter',6:'Thermodynamics',7:'Equilibrium',8:'Redox Reactions',9:'Hydrogen',10:'The s-Block Elements',11:'The p-Block Elements (Group 13 and 14)',12:'Organic Chemistry: Some Basic Principles and Techniques',13:'Hydrocarbons',14:'Environmental Chemistry'} },
  Physics:{ cls:'Class 11', titles:{} },
  Physics12:{ label:'Physics 12', cls:'Class 12', titles:{
    1:'Electric Charges and Fields',2:'Electrostatic Potential and Capacitance',3:'Current Electricity',4:'Moving Charges and Magnetism',5:'Magnetism and Matter',6:'Electromagnetic Induction',7:'Alternating Current',8:'Electromagnetic Waves',9:'Ray Optics and Optical Instruments',10:'Wave Optics',11:'Dual Nature of Radiation and Matter',12:'Atoms',13:'Nuclei',14:'Semiconductor Electronics',15:'Communication Systems (Reference)',16:'Experimental Skills'} },
  Maths11:{ label:'Maths 11', cls:'Class 11', kinds:['Master_Notes','Practice_Book','Rank_Booster','Teacher_Edition'], titles:{
    1:'Sets',2:'Relations and Functions',3:'Trigonometric Functions',4:'Complex Numbers and Quadratic Equations',5:'Linear Inequalities',6:'Permutations and Combinations',7:'Binomial Theorem',8:'Sequences and Series',9:'Straight Lines',10:'Conic Sections',11:'Introduction to Three Dimensional Geometry',12:'Limits and Derivatives',13:'Statistics',14:'Probability'} },
  Maths12:{ label:'Maths 12', cls:'Class 12', tag:{14:'Extra'},
    file:function(ch,kind){ var k=kind.replace('_',''), c=+ch;
      if(c===14) return 'Maths12/Internal_Assessment/Maths_InternalAssessment_'+k+'.docx';
      return 'Maths12/Chapter_'+(c<10?'0':'')+c+'/Maths_Ch'+c+'_'+this.titles[c].replace(/ /g,'')+'_'+k+'.docx'; },
    titles:{
    1:'Relations and Functions',2:'Inverse Trigonometric Functions',3:'Matrices',4:'Determinants',5:'Continuity and Differentiability',6:'Applications of Derivatives',7:'Integrals',8:'Applications of Integrals',9:'Differential Equations',10:'Vector Algebra',11:'Three Dimensional Geometry',12:'Linear Programming',13:'Probability',14:'Internal Assessment'} }
};
var KINDS=[['Master_Notes','📘','Master Notes'],['Practice_Book','📝','Practice Book'],['Rank_Booster','🚀','Rank Booster'],['Teacher_Edition','👩‍🏫','Teacher Edition']];
var DEFAULT_KINDS=['Practice_Book','Rank_Booster'];
/* books shown for a subject; Teacher Edition is for staff only */
function kindsFor(sub){ var list=BOOKS[sub].kinds||DEFAULT_KINDS; return KINDS.filter(function(k){ return list.indexOf(k[0])>=0&&(k[0]!=='Teacher_Edition'||isStaff()); }); }
function namesFor(sub){ var n=kindsFor(sub).map(function(k){ return k[1+1]; }); var last=n.pop(); return n.length?n.join(', ')+' and '+last:last; }
var B={sub:'Biology',busy:'',q:''};
function esc(s){ return String(s==null?'':s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];}); }
function me(){ return DB.currentUser; }
function isStaff(){ var u=me(); return !!u&&(u.role==='admin'||(u.role==='faculty'&&u.approved!==false)); }
function isPrem(){ var u=me(); return !!u&&u.plan==='premium'&&!u.planExpired; }
function again(){ if(ROUTE.view==='books'||ROUTE.view==='subject'||ROUTE.view==='chapter') render(); }
function live(){ return !!window.FIREBASE_ENABLED&&typeof fbAuth!=='undefined'; }


function isFree(sub,ch,kind){ return !BOOKS[sub].noFree&&kind==='Practice_Book'&&+ch===1; }
function tagFor(d,ch){ return (d.tag&&d.tag[ch])||'Chapter '+ch; }
function filePath(sub,ch,kind){ var d=BOOKS[sub]; return d.file?d.file(ch,kind):(d.dir||sub)+'/ch'+ch+'/Chapter'+ch+'_'+kind+'.docx'; }
function btnsFor(sub,ch){
  var can=isPrem()||isStaff();
  return kindsFor(sub).map(function(k){
    var free=isFree(sub,ch,k[0]), ok=can||free, id=sub+'|'+ch+'|'+k[0];
    return '<button class="btn btn-sm btn-outline" style="'+(ok?'':'opacity:.55')+'" onclick="booksDl(\''+sub+'\','+ch+',\''+k[0]+'\')">'+(B.busy===id?'⏳ …':(ok?k[1]:'🔒')+' '+k[2])+(free&&!can?' <span style="color:#16a34a">· free</span>':'')+'</button>';
  }).join(' ');
}
window.booksHas=function(sub,ch){ var d=BOOKS[sub]; return !!(d&&d.titles&&d.titles[ch]); };
window.booksBtns=function(sub,ch){ return window.booksHas(sub,ch)?btnsFor(sub,ch):''; };
window.booksSection=function(sub){
  var d=BOOKS[sub]; if(!d||!Object.keys(d.titles).length) return '';
  var can=isPrem()||isStaff();
  var rows=Object.keys(d.titles).map(function(ch){
    return '<div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;padding:10px 0;border-top:1px solid var(--border,rgba(255,255,255,.08))"><div style="flex:1;min-width:200px"><span style="font-size:11.5px;color:var(--muted)">'+tagFor(d,ch)+'</span> <b style="margin-left:6px">'+esc(d.titles[ch])+'</b></div><div style="display:flex;gap:8px;flex-wrap:wrap">'+btnsFor(sub,ch)+'</div></div>';
  }).join('');
  return '<div class="card" style="padding:18px 20px;margin-top:22px"><h3 style="font-size:16px;margin-bottom:4px">📚 '+esc(sub)+' Books — all '+Object.keys(d.titles).length+' chapters</h3><p style="font-size:13px;color:var(--muted);margin-bottom:8px">'+namesFor(sub)+' as Word (.docx) with all diagrams.'+(can?'':' Chapter 1 Practice Book is free; Premium unlocks the rest.')+'</p>'+rows+'</div>';
};
window.booksChapterCard=function(sub,ch){
  if(!window.booksHas(sub,ch)) return '<div class="empty"><div class="ic">📚</div>Books for this chapter are coming soon.</div>';
  return '<div class="card" style="padding:26px"><h3 style="font-size:17px;margin-bottom:6px">📚 Chapter '+ch+' Books</h3><p style="color:var(--muted);font-size:13.5px;margin-bottom:16px">Download the '+namesFor(sub)+' for this chapter as Word (.docx) with all diagrams.</p><div style="display:flex;gap:10px;flex-wrap:wrap">'+btnsFor(sub,ch)+'</div></div>';
};
window.renderBooks=function(){
  var u=me(); if(!u) return renderAuth();
  var d=BOOKS[B.sub], n=Object.keys(d.titles).length, can=isPrem()||isStaff();
  var tabs=Object.keys(BOOKS).map(function(s){ var c=Object.keys(BOOKS[s].titles).length;
    return '<button class="btn btn-sm '+(s===B.sub?'btn-gold':'btn-outline')+'" onclick="booksSub(\''+s+'\')">'+(BOOKS[s].label||s)+(c?'':' · soon')+'</button>'; }).join(' ');
  var lock=can?'':'<div class="card" style="padding:16px 18px;margin-bottom:16px;border:1px solid var(--gold-500,#d4a62a)"><b>⭐ Premium feature</b><div style="font-size:13.5px;color:var(--muted);margin-top:4px;line-height:1.6">'+(d.noFree?'':'Chapter 1 Practice Book is a free sample. ')+'Unlock Premium to download every chapter\'s '+namesFor(B.sub)+'.</div><button class="btn btn-gold btn-sm" style="margin-top:10px" onclick="go(\'plans\')">Unlock with Premium →</button></div>';
  var q=B.q.toLowerCase(), rows='';
  if(!n){ rows='<div class="card" style="padding:34px;text-align:center"><div style="font-size:32px;margin-bottom:8px">📚</div><div style="font-size:14px;color:var(--muted)">'+esc(d.label||B.sub)+' books are coming soon.</div></div>'; }
  else Object.keys(d.titles).forEach(function(ch){
    var t=d.titles[ch]; if(q&&(t+' chapter '+ch).toLowerCase().indexOf(q)<0) return;
    var btns=btnsFor(B.sub,ch);
    rows+='<div class="card" style="padding:14px 18px;margin-bottom:10px;display:flex;gap:12px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:210px"><div style="font-size:11.5px;color:var(--muted)">'+tagFor(d,ch)+'</div><div style="font-weight:700">'+esc(t)+'</div></div><div style="display:flex;gap:8px;flex-wrap:wrap">'+btns+'</div></div>';
  });
  return '<div class="app-shell">'+sidebar('books')+'<div class="main" style="max-width:1040px">'+
    '<div class="main-head"><div><h2>Books Library</h2><p>Chapter-wise notes, practice and rank-booster books with all diagrams · downloads as Word (.docx)</p></div></div>'+
    '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:14px">'+tabs+(n?'<input id="bk-q" class="input" placeholder="Search chapter…" value="'+esc(B.q)+'" oninput="booksQ(this.value)" style="margin-left:auto;max-width:240px">':'')+'</div>'+
    lock+rows+'</div></div>';
};
window.booksSub=function(s){ B.sub=s; B.q=''; again(); };
window.booksQ=function(v){ B.q=v; again(); setTimeout(function(){ var e=document.getElementById('bk-q'); if(e){ e.focus(); try{ e.setSelectionRange(v.length,v.length); }catch(x){} } },0); };
window.booksDl=async function(sub,ch,kind){
  if(!live()||!fbAuth.currentUser){ toast('Please log in with Google to download books','⚠️'); return; }
  if(kind==='Teacher_Edition'&&!isStaff()){ toast('This file is for teachers only.','⚠️'); return; }
  var free=isFree(sub,ch,kind);
  if(!free&&!isPrem()&&!isStaff()){ toast('Premium plan required — see Plans','⭐'); go('plans'); return; }
  var id=sub+'|'+ch+'|'+kind, path=filePath(sub,ch,kind), name=path.split('/').pop();
  if(B.busy) return; B.busy=id; again();
  try{
    var tok=await fbAuth.currentUser.getIdToken();
    var r=await fetch('assets/'+path,{headers:{Authorization:'Bearer '+tok},cache:'no-store'});
    if(!r.ok){ var m='Download failed ('+r.status+')'; try{ m=(await r.json()).error||m; }catch(e){} toast(m,'⚠️'); return; }
    var b=await r.blob(); var hd=new Uint8Array(await b.slice(0,2).arrayBuffer()); if(hd[0]!==80||hd[1]!==75){ toast('File not found on server. Please tell the admin.','⚠️'); return; } var a=document.createElement('a'); a.href=URL.createObjectURL(b); a.download=BOOKS[sub].file?name:sub+'_'+name; document.body.appendChild(a); a.click();
    setTimeout(function(){ URL.revokeObjectURL(a.href); a.remove(); },4000); toast('Downloading '+name,'⬇️');
  }catch(e){ toast('Could not download. Check your internet and try again.','⚠️'); }
  finally{ B.busy=''; again(); }
};
})();
