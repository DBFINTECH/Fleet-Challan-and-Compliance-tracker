import type { ChallanRecord, PaymentMode, PortalInfo, Vehicle } from '../types/fleet.ts';
import { getLast5 } from './format.ts';

export const STATE_CODE_TO_NAME: Record<string, string> = {
  AN: 'Andaman and Nicobar Islands',
  AP: 'Andhra Pradesh',
  AR: 'Arunachal Pradesh',
  AS: 'Assam',
  BR: 'Bihar',
  CG: 'Chhattisgarh',
  CH: 'Chandigarh',
  DD: 'Dadra and Nagar Haveli and Daman and Diu',
  DL: 'Delhi',
  GA: 'Goa',
  GJ: 'Gujarat',
  HP: 'Himachal Pradesh',
  HR: 'Haryana',
  JH: 'Jharkhand',
  JK: 'Jammu and Kashmir',
  KA: 'Karnataka',
  KL: 'Kerala',
  LA: 'Ladakh',
  LD: 'Lakshadweep',
  MH: 'Maharashtra',
  ML: 'Meghalaya',
  MN: 'Manipur',
  MP: 'Madhya Pradesh',
  MZ: 'Mizoram',
  NL: 'Nagaland',
  OD: 'Odisha',
  OR: 'Odisha',
  PB: 'Punjab',
  PY: 'Puducherry',
  RJ: 'Rajasthan',
  SK: 'Sikkim',
  TG: 'Telangana',
  TN: 'Tamil Nadu',
  TR: 'Tripura',
  TS: 'Telangana',
  UK: 'Uttarakhand',
  UP: 'Uttar Pradesh',
  WB: 'West Bengal',
};

export interface DirectGovernmentPortalOption {
  id: string;
  title: string;
  subtitle: string;
  url: string;
  badge: string;
  paymentMode: PaymentMode;
  isPrimary: boolean;
}

const NEXTGEN_PARIVAHAN_URL = 'https://echallan.parivahan.nic.in/challan';
const PARIVAHAN_URL = 'https://echallan.parivahan.gov.in/index/accused-challan';
const VIRTUAL_COURTS_URL = 'https://vcourts.gov.in/virtualcourt/';
const VAHAN_RTO_URL = 'https://vahan.parivahan.gov.in/vahanservice/vahan/ui/statevalidation/homepage.xhtml';

// Official 32 States/UTs migrated by MoRTH from legacy echallan.parivahan.gov.in to NextGen echallan.parivahan.nic.in/challan
export const NEXTGEN_ECHALLAN_STATES = new Set([
  'AN', 'AR', 'AS', 'BR', 'CH', 'CG', 'DD', 'DL', 'GA', 'GJ',
  'HP', 'HR', 'JH', 'JK', 'KA', 'KL', 'LA', 'MH', 'ML', 'MN',
  'MZ', 'NL', 'PB', 'PY', 'RJ', 'SK', 'TN', 'TR', 'UK', 'UP',
  'WB', 'AP',
]);

export function inferChallanStateCode(challan: ChallanRecord, vehicle?: Vehicle): string {
  const fromChallan = (challan.state || '').trim().toUpperCase().slice(0, 2);
  if (fromChallan && STATE_CODE_TO_NAME[fromChallan]) return fromChallan;
  const fromPrefix = (challan.challanNo || '').replace(/^VC/i, '').trim().toUpperCase().slice(0, 2);
  if (fromPrefix && STATE_CODE_TO_NAME[fromPrefix]) return fromPrefix;
  const fromVeh = (vehicle?.stateCode || challan.vehicleRegNo || '').trim().toUpperCase().slice(0, 2);
  if (fromVeh && STATE_CODE_TO_NAME[fromVeh]) return fromVeh;
  return 'IN';
}

export function resolveRelevantPaymentPortals(
  challans: ChallanRecord[],
  portals: PortalInfo[],
  vehicles: Vehicle[],
): DirectGovernmentPortalOption[] {
  const primary = challans[0];
  if (!primary) return [];

  const primaryVehicle = vehicles.find((v) => v.regNo === primary.vehicleRegNo);
  const stateCode = inferChallanStateCode(primary, primaryVehicle);
  const stateName = STATE_CODE_TO_NAME[stateCode] || stateCode;
  const isNextGenState = NEXTGEN_ECHALLAN_STATES.has(stateCode);

  const isCourtChallan =
    challans.some(
      (c) =>
        c.status === 'court' ||
        c.category === 'court' ||
        /^VC/i.test(c.challanNo) ||
        (c.challanType && /court/i.test(c.challanType)),
    );

  // Only these 7 states actually operate a Transport Department Virtual Court on vcourts.gov.in;
  // UP/RJ/MP/HR/HP Virtual Courts handle Traffic Police only, so RTO/Overloading/Sec 194 challans
  // return "This number does not exist" on vcourts.gov.in and must open on Parivahan/NextGen first.
  const VC_TRANSPORT_STATES = new Set(['AS', 'CG', 'GJ', 'KL', 'MH', 'MN', 'UK']);
  const isTransportOffense =
    primary.category === 'rto' ||
    primary.category === 'overload' ||
    /overload|permit|goods|transport|fitness|tax|alteration|rto|sec\s*194/i.test(
      `${primary.offense || ''} ${primary.section || ''}`,
    );
  const isRegularCourtOnly = Boolean(
    primary.challanType && /^court payable$/i.test(primary.challanType.trim()),
  );
  const preferVirtualCourtFirst =
    isCourtChallan &&
    !isRegularCourtOnly &&
    (!isTransportOffense || VC_TRANSPORT_STATES.has(stateCode));

  const isRtoChallan = primary.category === 'rto' || primary.category === 'overload' || isTransportOffense;

  // Find dedicated state traffic/RTO portal from the All-India portals (ignoring generic Parivahan/NextGen/VC URLs)
  const matchedPortalById = portals.find((p) => p.id === primary.portalId);
  const isDedicatedStateUrl = (url?: string) =>
    Boolean(url && url !== PARIVAHAN_URL && url !== NEXTGEN_PARIVAHAN_URL && url !== VIRTUAL_COURTS_URL);

  const matchedStatePortal =
    (matchedPortalById && isDedicatedStateUrl(matchedPortalById.payUrl)
      ? matchedPortalById
      : portals.find((p) => p.stateCode.toUpperCase() === stateCode && isDedicatedStateUrl(p.payUrl))) || null;

  const options: DirectGovernmentPortalOption[] = [];
  const seenUrls = new Set<string>();

  const pushUnique = (opt: DirectGovernmentPortalOption) => {
    if (seenUrls.has(opt.url)) return;
    seenUrls.add(opt.url);
    options.push(opt);
  };

  if (preferVirtualCourtFirst) {
    pushUnique({
      id: 'virtual_courts',
      title: `eCourts Virtual Court (${stateName})`,
      subtitle: 'Official Judiciary portal for Traffic Virtual Court challans',
      url: VIRTUAL_COURTS_URL,
      badge: 'Primary Portal',
      paymentMode: 'Virtual Court e-Pay',
      isPrimary: true,
    });
  }

  if (matchedStatePortal) {
    pushUnique({
      id: matchedStatePortal.id,
      title: `${matchedStatePortal.shortName} (${stateName})`,
      subtitle: matchedStatePortal.coverage || 'Official State Traffic / Transport Payment Portal',
      url: matchedStatePortal.payUrl,
      badge: options.length === 0 ? 'Primary State Portal' : 'State Portal',
      paymentMode: 'State Traffic Portal Gateway',
      isPrimary: options.length === 0,
    });
  }

  if (isNextGenState) {
    pushUnique({
      id: 'nextgen_parivahan',
      title: `NextGen e-Challan Portal (${stateName})`,
      subtitle:
        'Official MoRTH NextGen Portal (echallan.parivahan.nic.in) — active portal for UP, RJ, BR, HR, HP, GJ, MH, DL & 24 more states',
      url: NEXTGEN_PARIVAHAN_URL,
      badge: options.length === 0 ? 'Primary Portal' : 'NextGen Portal',
      paymentMode: 'Parivahan e-Challan Gateway',
      isPrimary: options.length === 0,
    });
  }

  pushUnique({
    id: 'parivahan_echallan',
    title: isNextGenState
      ? 'MoRTH Parivahan Legacy Gateway'
      : 'MoRTH Parivahan Official e-Challan Gateway',
    subtitle: isNextGenState
      ? 'Legacy Parivahan portal (echallan.parivahan.gov.in) — fallback if challan is older or pending verification'
      : 'Central Government official portal for MP, OD & non-NextGen states (UPI / NetBanking / Cards)',
    url: PARIVAHAN_URL,
    badge: options.length === 0 ? 'Primary Portal' : 'Legacy Parivahan',
    paymentMode: 'Parivahan e-Challan Gateway',
    isPrimary: options.length === 0,
  });

  if (!isNextGenState) {
    pushUnique({
      id: 'nextgen_parivahan',
      title: 'NextGen e-Challan Portal (32 States)',
      subtitle: 'Official MoRTH NextGen Portal (echallan.parivahan.nic.in/challan) for check, pay & challan download',
      url: NEXTGEN_PARIVAHAN_URL,
      badge: 'NextGen Portal',
      paymentMode: 'Parivahan e-Challan Gateway',
      isPrimary: false,
    });
  }

  if (!preferVirtualCourtFirst) {
    pushUnique({
      id: 'virtual_courts_alt',
      title: `eCourts Virtual Court (${stateName})`,
      subtitle: 'Use if NextGen/Parivahan confirms the challan has been transferred to Virtual Court',
      url: VIRTUAL_COURTS_URL,
      badge: 'Virtual Court',
      paymentMode: 'Virtual Court e-Pay',
      isPrimary: false,
    });
  }

  if (isRtoChallan) {
    pushUnique({
      id: 'vahan_rto',
      title: 'Vahan 4.0 RTO Citizen Services',
      subtitle: 'Official MoRTH portal for RTO tax, permit, fitness & checkpost dues',
      url: VAHAN_RTO_URL,
      badge: 'RTO Portal',
      paymentMode: 'Vahan RTO Portal',
      isPrimary: false,
    });
  }

  return options;
}

export interface AutoFillPayload {
  challanId?: string;
  challanNo: string;
  vehicleRegNo: string;
  chassisLast5: string;
  engineLast5: string;
  stateCode: string;
  stateName: string;
  dept: 'transport' | 'traffic';
  parivahanMode: 'vehicle' | 'challan';
  amount?: number;
  appOrigin?: string;
}

export function extractAutoFillPayload(
  challan: ChallanRecord,
  vehicle?: Vehicle,
): AutoFillPayload {
  const stateCode = inferChallanStateCode(challan, vehicle);
  const challanNo = (challan.challanNo || '').trim().toUpperCase();
  const vehicleRegNo = (challan.vehicleRegNo || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  const chassisLast5 = vehicle?.chassisNo ? getLast5(vehicle.chassisNo).toUpperCase() : '';
  const engineLast5 = vehicle?.engineNo ? getLast5(vehicle.engineNo).toUpperCase() : '';
  const isTransportOffense =
    challan.category === 'rto' ||
    challan.category === 'overload' ||
    /overload|permit|goods|transport|fitness|tax|alteration|rto|sec\s*194/i.test(
      `${challan.offense || ''} ${challan.section || ''}`,
    );
  // Short-format (<19 char) RTO/Overloading challans (e.g. 17-char UP512251023162047)
  // are rejected by Parivahan's Challan Number tab with "Invalid Challan Number."
  // Using Vehicle Number + Chassis/Engine Last 5 pulls the full vehicle challan table cleanly.
  const useVehicleModeOnParivahan = Boolean(
    vehicleRegNo &&
      (chassisLast5 || engineLast5) &&
      (!challanNo || challanNo.length < 19),
  );
  const appOrigin =
    typeof window !== 'undefined' && window.location && window.location.origin
      ? window.location.origin
      : '';
  return {
    challanId: challan.id,
    challanNo,
    vehicleRegNo,
    chassisLast5,
    engineLast5,
    stateCode,
    stateName: STATE_CODE_TO_NAME[stateCode] || stateCode,
    dept: isTransportOffense ? 'transport' : 'traffic',
    parivahanMode: useVehicleModeOnParivahan ? 'vehicle' : 'challan',
    amount: Math.round(Number(challan.echallanPrice ?? challan.amount) || 0),
    appOrigin,
  };
}

function encodeBase64Url(jsonStr: string): string {
  try {
    const bytes = new TextEncoder().encode(jsonStr);
    let bin = '';
    for (let i = 0; i < bytes.length; i++) {
      bin += String.fromCharCode(bytes[i]);
    }
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  } catch {
    return '';
  }
}

/**
 * Broadcasts the active challan auto-fill job to the FleetChallan Chrome/Edge Companion Extension
 * via window.postMessage so the extension stores it in chrome.storage.local BEFORE the portal tab
 * opens (survives 302 server redirects and cross-domain hops on .gov.in portals).
 */
export function stageAutoPayForExtension(data: AutoFillPayload): void {
  if (typeof window === 'undefined') return;
  try {
    window.postMessage(
      {
        type: 'FLEETCHALLAN_STAGE_AUTOPAY',
        payload: {
          cid: data.challanId || '',
          c: data.challanNo,
          v: data.vehicleRegNo,
          ch: data.chassisLast5,
          en: data.engineLast5,
          sc: data.stateCode,
          sn: data.stateName,
          dt: data.dept,
          pm: data.parivahanMode,
          amt: data.amount || 0,
          ao: data.appOrigin || window.location.origin || '',
          ts: Date.now(),
        },
      },
      '*',
    );
  } catch {
    // Non-fatal if extension is not installed
  }
}

/**
 * Appends a strictly client-side URL hash fragment (#fc_auto=...) that is NEVER transmitted
 * to the government server over HTTP. When the official portal loads in Chrome/Edge with the
 * FleetChallan v2.5.0 extension, all fields & captcha auto-fill and completed payment receipts
 * auto-sync back into FleetChallan.
 */
export function buildAutoFillPortalUrl(baseUrl: string, data: AutoFillPayload): string {
  const payload = JSON.stringify({
    cid: data.challanId || '',
    c: data.challanNo,
    v: data.vehicleRegNo,
    ch: data.chassisLast5,
    en: data.engineLast5,
    sc: data.stateCode,
    sn: data.stateName,
    dt: data.dept,
    pm: data.parivahanMode,
    amt: data.amount || 0,
    ao: data.appOrigin || '',
    ts: Date.now(),
  });
  const encoded = encodeBase64Url(payload);
  if (!encoded) return baseUrl;
  const cleanBase = baseUrl.split('#')[0];
  return `${cleanBase}#fc_auto=${encoded}`;
}

/**
 * Generates a self-contained, zero-extension All-Browser Full Auto-Payment Auto-Pilot script / bookmarklet
 * (works natively on Chrome, Edge, Firefox, Safari, Opera — ZERO extension required).
 *
 * Automated end-to-end pipeline:
 * 1. Decodes live #fc_auto=... hash from the opened portal tab (one dragged bookmark works for EVERY challan).
 * 2. Auto-fills Challan No. OR Vehicle No. + Chassis/Engine Last 5 on Parivahan Legacy, NextGen, Virtual Courts & State portals.
 * 3. Auto-reads & fills Captcha (instant local math solver + zero-CORS window.opener AI bridge).
 * 4. Auto-clicks GET DETAIL / Submit / Search (with automatic retry on invalid captcha or fallback to Vehicle mode).
 * 5. Once challan table loads, highlights the exact challan row and auto-clicks Pay Now -> Bank Payment Gateway.
 * 6. Continuously watches for Payment Success / Paid / Disposed / GRN / UTR receipt and auto-saves back to FleetChallan
 *    via window.opener so FleetChallan marks the challan Paid, saves Receipt PDF in data/receipts/, and auto-downloads it.
 */
export function buildPortalAutoFillScript(data: AutoFillPayload): string {
  const safeJson = JSON.stringify({
    cid: data.challanId || '',
    c: data.challanNo,
    v: data.vehicleRegNo,
    ch: data.chassisLast5,
    en: data.engineLast5,
    sc: data.stateCode,
    sn: data.stateName,
    dt: data.dept,
    pm: data.parivahanMode,
    amt: data.amount || 0,
    ao: data.appOrigin || '',
    aa: 1,
  });

  return `(function(){
var fb=${safeJson};
var SK='fc_bm_job_v2';
function decHash(){
  try{
    var m=/[#&]fc_auto=([A-Za-z0-9_-]+)/.exec(location.hash||'');
    if(!m||!m[1])return null;
    var p=m[1].replace(/-/g,'+').replace(/_/g,'/');
    while(p.length%4)p+='=';
    var bin=atob(p),arr=new Uint8Array(bin.length);
    for(var i=0;i<bin.length;i++)arr[i]=bin.charCodeAt(i);
    var o=JSON.parse(new TextDecoder().decode(arr));
    try{sessionStorage.setItem(SK,JSON.stringify(o));}catch(e){}
    return o;
  }catch(e){return null;}
}
var d=decHash();
if(!d){try{var sr=sessionStorage.getItem(SK);if(sr)d=JSON.parse(sr);}catch(e){}}
if(!d||(!d.c&&!d.v))d=fb;
else{if(!d.ao&&fb.ao)d.ao=fb.ao;if(!d.c&&fb.c)d.c=fb.c;if(!d.v&&fb.v)d.v=fb.v;if(!d.amt&&fb.amt)d.amt=fb.amt;if(!d.cid&&fb.cid)d.cid=fb.cid;}
var h=(location.hostname||'').toLowerCase();
var st={busy:false,busyAt:0,capTries:0,payClicked:false,receiptSent:false,watching:false,switchedVeh:false};
function fire(el){try{el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('keyup',{bubbles:true}));}catch(e){}}
function vis(el){if(!el||el.disabled)return false;try{var s=getComputedStyle(el);if(s.display==='none'||s.visibility==='hidden'||s.opacity==='0')return false;var r=el.getBoundingClientRect();return r.width>0&&r.height>0;}catch(e){return false;}}
function isTxt(el){if(!el||el.disabled||el.readOnly||!vis(el))return false;if(el.tagName==='TEXTAREA')return true;if(el.tagName!=='INPUT')return false;var t=(el.getAttribute('type')||el.type||'text').toLowerCase();return ['radio','checkbox','hidden','submit','button','reset','image','file','range','color'].indexOf(t)<0;}
function meta(el){var p=[el.id||'',el.name||'',el.placeholder||'',el.getAttribute('aria-label')||'',el.className||''];try{if(el.id){var l=document.querySelector('label[for="'+el.id.replace(/"/g,'\\"')+'"]');if(l)p.push(l.textContent||'');}}catch(e){}return p.join(' ').toLowerCase();}
function isCap(el){var m=meta(el);return m.indexOf('captcha')>=0||m.indexOf('security code')>=0;}
function fill(el,val){if(!el||!val)return null;try{var pr=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var ds=Object.getOwnPropertyDescriptor(pr,'value');if(ds&&ds.set)ds.set.call(el,val);else el.value=val;}catch(e){el.value=val;}try{var lb=el.parentElement&&el.parentElement.querySelector('label');if(lb)lb.classList.add('active');}catch(e){}fire(el);el.style.outline='2px solid #059669';el.style.boxShadow='0 0 0 2px #059669';el.style.backgroundColor='#ecfdf5';return el;}
function findIn(sels,exCap){for(var i=0;i<sels.length;i++){try{var ls=document.querySelectorAll(sels[i]);for(var j=0;j<ls.length;j++){if(isTxt(ls[j])&&(!exCap||!isCap(ls[j])))return ls[j];}}catch(e){}}return null;}
function findCap(){return findIn(['#fcaptcha_code_police','#fcaptcha_code','#captcha_code','#captchatab1','#txtCaptcha','#captcha','input[name*="captcha" i]','input[id*="captcha" i]','input[placeholder*="captcha" i]','input[placeholder*="security code" i]'],false);}
function findVis(cap){
  var sels=['#captcha_image_police','#captcha_image','#captchaImg','#imgCaptcha','#captcha_img','#captchacode','img[id*="captcha" i]','img[src*="captcha" i]','img[alt*="captcha" i]','img[class*="captcha" i]','canvas[id*="captcha" i]','svg[id*="captcha" i]'];
  for(var i=0;i<sels.length;i++){try{var l=document.querySelectorAll(sels[i]);for(var j=0;j<l.length;j++){if(vis(l[j]))return l[j];}}catch(e){}}
  var p=cap&&cap.parentElement;
  for(var k=0;k<6&&p;k++){var vs=p.querySelectorAll('img,canvas,svg');for(var m=0;m<vs.length;m++){if(!vis(vs[m]))continue;var r=vs[m].getBoundingClientRect(),sr=String(vs[m].getAttribute('src')||'').toLowerCase(),cl=String(vs[m].className||'').toLowerCase();if(sr.indexOf('refresh')>=0||sr.indexOf('reload')>=0||sr.indexOf('audio')>=0||cl.indexOf('refresh')>=0)continue;if(r.width>=45&&r.width<=380&&r.height>=16&&r.height<=130)return vs[m];}p=p.parentElement;}
  if(cap){
    var cr=cap.getBoundingClientRect(),best=null,bestDist=9999,all=document.querySelectorAll('img,canvas,svg');
    for(var n=0;n<all.length;n++){
      if(!vis(all[n]))continue;
      var ar=all[n].getBoundingClientRect(),asrc=String(all[n].getAttribute('src')||'').toLowerCase();
      if(asrc.indexOf('refresh')>=0||asrc.indexOf('logo')>=0||asrc.indexOf('audio')>=0)continue;
      if(ar.width<45||ar.width>380||ar.height<16||ar.height>130)continue;
      var dy=cr.top-ar.bottom,dx=Math.abs((ar.left+ar.width/2)-(cr.left+cr.width/2));
      if(dy>=-40&&dy<=220&&dx<=280){var dist=Math.abs(dy)+dx*0.5;if(dist<bestDist){bestDist=dist;best=all[n];}}
    }
    if(best)return best;
  }
  return null;
}
function findSub(cap){
  var bx=(cap&&cap.closest&&cap.closest('form,.tab-pane,.card,.panel'))||document;
  var bs=bx.querySelectorAll('button,input[type="submit"],input[type="button"],a.btn');
  for(var i=0;i<bs.length;i++){if(!vis(bs[i]))continue;var t=String(bs[i].textContent||bs[i].value||'').toLowerCase();if(t.indexOf('get detail')>=0||t.indexOf('submit')>=0||t.indexOf('search')>=0||t.indexOf('verify')>=0)return bs[i];}
  return null;
}
function capToDataUrl(v,cb){
  if(!v)return cb(null);
  function drawImg(imgEl){
    try{
      if(imgEl.src&&imgEl.src.indexOf('data:image/')===0&&imgEl.src.indexOf('svg')===-1&&imgEl.src.length>60)return cb(imgEl.src);
      var w=imgEl.naturalWidth||Math.round(imgEl.getBoundingClientRect().width)||160,hh=imgEl.naturalHeight||Math.round(imgEl.getBoundingClientRect().height)||50;
      var sc=w<240?2:1;
      var c=document.createElement('canvas');c.width=w*sc;c.height=hh*sc;
      var x=c.getContext('2d');
      if(x){x.imageSmoothingEnabled=false;x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(imgEl,0,0,c.width,c.height);return cb(c.toDataURL('image/png'));}
    }catch(e){
      if(imgEl.src&&/^https?:/i.test(imgEl.src)){
        fetch(imgEl.src,{credentials:'include'}).then(function(r){return r.blob();}).then(function(bl){
          var fr=new FileReader();fr.onload=function(){cb(typeof fr.result==='string'?fr.result:null);};fr.onerror=function(){cb(null);};fr.readAsDataURL(bl);
        }).catch(function(){cb(null);});
        return;
      }
    }
    cb(null);
  }
  try{
    var tag=(v.tagName||'').toUpperCase();
    if(tag==='CANVAS')return cb(v.toDataURL('image/png'));
    if(tag==='IMG'){
      if(!v.complete||!v.naturalWidth){
        var doneW=false,tm=setTimeout(function(){if(!doneW){doneW=true;drawImg(v);}},800);
        v.addEventListener('load',function onL(){v.removeEventListener('load',onL);if(!doneW){doneW=true;clearTimeout(tm);drawImg(v);}});
        return;
      }
      return drawImg(v);
    }
    if(tag==='SVG'){
      var xml=new XMLSerializer().serializeToString(v),img=new Image();
      img.onload=function(){try{var r=v.getBoundingClientRect(),c=document.createElement('canvas');c.width=Math.max(240,Math.round((r.width||160)*2));c.height=Math.max(80,Math.round((r.height||50)*2));var x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);cb(c.toDataURL('image/png'));}catch(e){cb(null);}};
      img.onerror=function(){cb(null);};
      img.src='data:image/svg+xml;base64,'+btoa(unescape(encodeURIComponent(xml)));return;
    }
  }catch(e){}
  cb(null);
}
function solveMath(cap){
  try{
    var bx=(cap&&cap.closest&&cap.closest('form,.form-group,.row,.card,div'))||document.body;
    var ns=bx.querySelectorAll('span,label,div,p,b,strong');
    for(var i=0;i<ns.length;i++){if(!vis(ns[i]))continue;var t=(ns[i].textContent||'').replace(/\\s+/g,' ').trim();if(t.length>=3&&t.length<=28){var m=/(\\d{1,3})\\s*([+\\-xX*])\\s*(\\d{1,3})/.exec(t);if(m){var a=+m[1],b=+m[3],o=m[2];if(o==='+')return String(a+b);if(o==='-')return String(a-b);if(o==='*'||o==='x'||o==='X')return String(a*b);}}}
  }catch(e){}
  return null;
}
function callBridge(path,body,cb){
  var ao=(d.ao||'').replace(/\\/+$/,'');
  var done=false;
  function fin(r){if(done)return;done=true;cb(r);}
  function tryFetch(){
    if(!ao)return fin({ok:false,error:'Open portal from FleetChallan Start Full Auto-Pay button'});
    fetch(ao+path,{method:'POST',mode:'cors',credentials:'omit',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})})
      .then(function(r){if(!r.ok&&r.status>=400&&r.status!==422)throw new Error('HTTP '+r.status);return r.json().catch(function(){return {ok:false,error:'HTTP '+r.status};});})
      .then(fin)
      .catch(function(){
        fetch(ao+path,{method:'POST',mode:'cors',credentials:'include',headers:{'Content-Type':'application/json'},body:JSON.stringify(body||{})})
          .then(function(r){return r.json().catch(function(){return {ok:false,error:'HTTP '+r.status};});})
          .then(fin)
          .catch(function(){fin({ok:false,error:'Re-open portal via FleetChallan Start Full Auto-Pay button'});});
      });
  }
  if(window.opener){
    var id='fcbm_'+Date.now()+'_'+Math.random().toString(36).slice(2,7),acked=false;
    function onM(ev){
      if(!ev.data||ev.data.reqId!==id)return;
      if(ev.data.type==='FLEETCHALLAN_PORTAL_API_ACK'){acked=true;clearTimeout(tAck);return;}
      if(ev.data.type==='FLEETCHALLAN_PORTAL_API_RES'){window.removeEventListener('message',onM);clearTimeout(tAck);clearTimeout(tMax);fin(ev.data.data||{ok:false});}
    }
    window.addEventListener('message',onM);
    var tAck=setTimeout(function(){if(!acked){window.removeEventListener('message',onM);clearTimeout(tMax);tryFetch();}},1200);
    var tMax=setTimeout(function(){window.removeEventListener('message',onM);fin({ok:false,error:'AI reader timed out - click Captcha to retry'});},18000);
    try{window.opener.postMessage({type:'FLEETCHALLAN_PORTAL_API_REQ',reqId:id,path:path,body:body||{}},'*');return;}catch(e){window.removeEventListener('message',onM);clearTimeout(tAck);clearTimeout(tMax);}
  }
  tryFetch();
}
function extractRef(txt){
  var ps=[/(?:grn|e-?grn)\\s*(?:no\\.?|number)?\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,/(?:utr|rrn)\\s*(?:no\\.?|number)?\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i,/(?:sbiepay|bank\\s*ref|transaction\\s*id|txn\\s*id|receipt\\s*no\\.?)\\s*[:#\\-]?\\s*([A-Z0-9\\/_-]{6,40})/i];
  var cn=String(d.c||'').toUpperCase();
  for(var i=0;i<ps.length;i++){var m=ps[i].exec(txt);if(m&&m[1]&&/\\d/.test(m[1])&&m[1].toUpperCase()!==cn)return m[1].trim().slice(0,52);}
  return '';
}
function saveReceipt(manual){
  if(st.receiptSent&&!manual)return;
  var txt=String((document.body&&document.body.innerText)||'');
  var ref=extractRef(txt)||('PORTAL-'+String(d.c||d.v||'PAID').slice(-8)+'-'+new Date().toISOString().slice(0,10).replace(/-/g,''));
  st.receiptSent=true;
  toast('Auto-Pay: Saving Paid Receipt ('+ref+') into FleetChallan & downloading PDF...',false);
  callBridge('/api/payments/auto-receipt',{
    challanId:d.cid||'',
    challanNo:d.c||'',
    vehicleRegNo:d.v||'',
    referenceNo:ref,
    paidAmount:d.amt||0,
    mode:h.indexOf('vcourts')>=0?'Virtual Court e-Pay':'Parivahan e-Challan Gateway',
    portalName:h,
    remarks:'Auto-Pay synced from '+h+' (Ref: '+ref+')'
  },function(res){
    if(res&&res.ok){toast('OK: Saved Paid Receipt ('+ref+') in FleetChallan & PDF auto-downloaded!',false);}
    else{st.receiptSent=false;toast('Return to FleetChallan tab & click "Payment Done - Auto-Save Receipt".',true);}
  });
}
function startWatch(){
  if(st.watching)return;
  st.watching=true;
  var ticks=0;
  var iv=setInterval(function(){
    ticks++;if(ticks>300){clearInterval(iv);return;}
    var body=String((document.body&&document.body.innerText)||''),low=body.toLowerCase();
    if(low.indexOf('payment failed')<0&&low.indexOf('transaction failed')<0){
      var hasOk=low.indexOf('payment successful')>=0||low.indexOf('paid successfully')>=0||low.indexOf('transaction successful')>=0||low.indexOf('receipt generated')>=0||low.indexOf('print receipt')>=0||low.indexOf('download receipt')>=0;
      var ref=extractRef(body);
      if(hasOk&&(ref||low.indexOf('challan paid')>=0||low.indexOf('e-receipt')>=0)){clearInterval(iv);saveReceipt(false);return;}
    }
    var alerts=document.querySelectorAll('.sweet-alert,.swal2-popup,.swal-modal,[role="alert"],.toast-message,.p-toast-message,#validateError');
    for(var a=0;a<alerts.length;a++){
      if(!vis(alerts[a]))continue;
      var at=(alerts[a].textContent||'').toLowerCase();
      if(at.indexOf('captcha')>=0&&st.capTries<3){
        var ok=alerts[a].querySelector('.confirm,.swal2-confirm,button');if(ok)try{ok.click();}catch(e){}
        st.busy=false;
        toast('Auto-Pay: Captcha mismatch - retrying automatically...',true);
        setTimeout(function(){readCap(true,true);},800);return;
      }
      if(!st.switchedVeh&&d.v&&(at.indexOf('invalid challan')>=0||at.indexOf('not found')>=0||at.indexOf('no record')>=0)){
        st.switchedVeh=true;st.busy=false;
        var ok2=alerts[a].querySelector('.confirm,.swal2-confirm,button');if(ok2)try{ok2.click();}catch(e){}
        toast('Auto-Pay: Switching to Vehicle '+d.v+' automatically...',true);
        setTimeout(function(){runFill('vehicle',true);},500);return;
      }
    }
    if(!st.payClicked){
      var target=(d.c||'').toUpperCase(),rows=document.querySelectorAll('table tr');
      for(var r=0;r<rows.length;r++){
        var rt=(rows[r].textContent||'').toUpperCase();
        if(target&&rt.indexOf(target)<0)continue;
        var rl=rt.toLowerCase();
        if((rl.indexOf('disposed')>=0||rl.indexOf('paid')>=0)&&rl.indexOf('unpaid')<0&&rl.indexOf('pay now')<0&&rl.indexOf('pending')<0){
          clearInterval(iv);saveReceipt(false);return;
        }
        var payBtns=rows[r].querySelectorAll('a,button,input[type="button"],input[type="submit"]');
        for(var b=0;b<payBtns.length;b++){
          if(!vis(payBtns[b]))continue;
          var bt=String(payBtns[b].textContent||payBtns[b].value||'').toLowerCase();
          if(bt.indexOf('pay now')>=0||bt.indexOf('pay online')>=0||bt==='pay'){
            st.payClicked=true;
            rows[r].style.backgroundColor='#d1fae5';rows[r].style.outline='3px solid #059669';
            payBtns[b].style.outline='3px solid #059669';
            toast('Auto-Pay: Found challan - opening Bank Payment Gateway...',false);
            setTimeout(function(btn){try{btn.click();}catch(e){}},350,payBtns[b]);
            return;
          }
        }
      }
    }
  },900);
}
function toast(msg,warn){
  var id='fc-bm-bar',el=document.getElementById(id);
  if(!el){
    el=document.createElement('div');el.id=id;
    el.style.cssText='position:fixed;top:12px;right:12px;z-index:2147483647;max-width:410px;padding:10px 12px;border-radius:10px;font:12px/1.4 Segoe UI,Arial,sans-serif;background:#0f172a;color:#f8fafc;border:2px solid #10b981;box-shadow:0 10px 28px rgba(0,0,0,.35);';
    var txt=document.createElement('div');txt.id='fc-bm-txt';el.appendChild(txt);
    var row=document.createElement('div');row.style.cssText='margin-top:8px;display:flex;gap:6px;flex-wrap:wrap;';
    function mkBtn(lbl,bg,fn){var b=document.createElement('button');b.type='button';b.textContent=lbl;b.style.cssText='padding:4px 8px;border:0;border-radius:6px;background:'+bg+';color:#fff;font:600 11px Segoe UI,Arial,sans-serif;cursor:pointer;';b.onclick=fn;row.appendChild(b);}
    if(d.c)mkBtn('Challan','#1d4ed8',function(){st.busy=false;runFill('challan',true);});
    if(d.v)mkBtn('Vehicle','#047857',function(){st.busy=false;runFill('vehicle',true);});
    mkBtn('Captcha','#b45309',function(){st.busy=false;readCap(true,true);});
    mkBtn('Save Paid Receipt','#059669',function(){saveReceipt(true);});
    mkBtn('X','#334155',function(){el.remove();});
    el.appendChild(row);document.body.appendChild(el);
  }
  el.style.borderColor=warn?'#f59e0b':'#10b981';
  var t=document.getElementById('fc-bm-txt');if(t)t.textContent=msg;
}
function submitAfterCap(cap,code,autoSub){
  fill(cap,code);
  var sb=findSub(cap);
  if(autoSub&&sb){
    sb.style.outline='3px solid #10b981';
    toast('Auto-Pay: Captcha "'+code+'" filled - clicking GET DETAIL automatically...',false);
    setTimeout(function(){try{sb.click();}catch(e){}},350);
  }else{
    toast('Auto-Pay: Captcha "'+code+'" filled - click GET DETAIL / Submit!',false);
  }
  startWatch();
}
function readCap(autoSub,force){
  try{
    var cap=findCap();
    if(!cap){toast('Auto-Pay: Captcha input not found yet - click Captcha to retry.',true);startWatch();return;}
    if(!force&&st.busy&&(Date.now()-st.busyAt)<15000)return;
    cap.focus();cap.style.boxShadow='0 0 0 2px #f59e0b';cap.style.outline='2px solid #f59e0b';
    var ma=solveMath(cap);
    if(ma){st.capTries++;submitAfterCap(cap,ma,autoSub);return;}
    var v=findVis(cap);
    if(!v){toast('Auto-Pay: Captcha image not detected - enter Captcha & click GET DETAIL.',true);startWatch();return;}
    st.busy=true;st.busyAt=Date.now();st.capTries++;
    toast('Auto-Pay: Solving Captcha via FleetChallan AI...',false);
    capToDataUrl(v,function(du){
      if(!du){st.busy=false;toast('Auto-Pay: Could not capture Captcha image - enter manually & click GET DETAIL.',true);startWatch();return;}
      callBridge('/api/payments/read-captcha',{imageDataUrl:du},function(res){
        st.busy=false;
        if(res&&res.ok&&res.text){submitAfterCap(cap,res.text,autoSub);}
        else{cap.focus();toast('Auto-Pay: Enter Captcha manually ('+((res&&res.error)||'retry')+') & click GET DETAIL.',true);startWatch();}
      });
    });
  }catch(err){
    st.busy=false;
    toast('Auto-Pay: Captcha step error ('+((err&&err.message)||'retry')+') - click Captcha button.',true);
    startWatch();
  }
}
function clickMode(mode){
  var target=mode==='vehicle'?'vehicle':'challan';
  var rs=document.querySelectorAll('input[type="radio"]');
  for(var i=0;i<rs.length;i++){
    var r=rs[i];if(r.disabled)continue;
    var lb=r.id?document.querySelector('label[for="'+r.id.replace(/"/g,'\\"')+'"]'):(r.nextElementSibling&&r.nextElementSibling.tagName==='LABEL'?r.nextElementSibling:null);
    var own=((r.id||'')+' '+(r.value||'')+' '+(lb?lb.textContent:'')).toLowerCase();
    if(own.indexOf(target)>=0){if(!r.checked){if(lb)lb.click();if(!r.checked)r.click();r.checked=true;fire(r);}return true;}
  }
  var tabs=document.querySelectorAll('button,[role="tab"],label,a,li,span');
  for(var j=0;j<tabs.length;j++){var lt=(tabs[j].textContent||'').trim().toLowerCase();if((lt===target+' number'||lt===target+' no')&&vis(tabs[j])){tabs[j].click();return true;}}
  return false;
}
function runFill(mode,autoSub){
  st.busy=false;
  startWatch();
  if(h.indexOf('vcourts.gov.in')>=0){
    var fs=document.getElementById('fstate_code'),pf=document.getElementById('payFineBTN'),pt=document.getElementById('mainMenuActive_police');
    if(fs&&pf&&!pt){for(var o=0;o<fs.options.length;o++){if(d.sn&&(fs.options[o].text||'').toLowerCase().indexOf(d.sn.toLowerCase())>=0){fs.selectedIndex=o;fire(fs);toast('Auto-Pay: Selected '+d.sn+' - opening Challan page...',false);setTimeout(function(){pf.disabled=false;pf.click();},900);return;}}}
    if(pt&&pt.className.indexOf('mainMenuActive')<0){pt.click();setTimeout(function(){runFill(mode,autoSub);},550);return;}
    var vc=document.getElementById('challan_no'),vv=document.getElementById('vehicle_no');
    if(mode==='vehicle'&&vv&&d.v){if(vc)vc.value='';fill(vv,d.v);}else if(vc&&d.c){if(vv)vv.value='';fill(vc,d.c);}
    setTimeout(function(){readCap(autoSub,true);},200);return;
  }
  clickMode(mode);
  setTimeout(function(){
    var filled='';
    if(mode==='vehicle'&&d.v){
      var ve=findIn(['#vehicle_no','#veh_no','#vehicle_number','#vehicleNo','#REG_NO','#reg_no','#txt','input[name*="vehicle" i]','input[id*="vehicle" i]','input[placeholder*="vehicle" i]','input[placeholder*="registration" i]'],true);
      if(!ve){var ins=document.querySelectorAll('input');for(var i=0;i<ins.length;i++){if(isTxt(ins[i])&&!isCap(ins[i])){ve=ins[i];break;}}}
      if(ve){fill(ve,d.v);filled=d.v;}
      var ce=findIn(['#chasis_no','#chassis_no','#chassiId','input[name*="chasis" i]','input[name*="chassis" i]','input[id*="chasis" i]','input[id*="chassis" i]','input[placeholder*="chassis" i]','input[placeholder*="chasis" i]'],true);
      var ee=findIn(['#engine_no','input[name*="engine" i]','input[id*="engine" i]','input[placeholder*="engine" i]'],true);
      if(ce&&d.ch){fill(ce,ce.maxLength===4?d.ch.slice(-4):d.ch);filled+=' + Ch:'+d.ch;}
      else if(ee&&d.en){fill(ee,ee.maxLength===4?d.en.slice(-4):d.en);filled+=' + En:'+d.en;}
    }else if(d.c){
      var cl=findIn(['#challan_no','#challanNo','#challan_number','#accused_challan','#txt','input[name*="challan" i]','input[id*="challan" i]','input[placeholder*="challan" i]','input[placeholder*="notice" i]'],true);
      if(!cl){var ins2=document.querySelectorAll('input');for(var k=0;k<ins2.length;k++){if(isTxt(ins2[k])&&!isCap(ins2[k])){cl=ins2[k];break;}}}
      if(cl){fill(cl,d.c);filled=d.c;}
    }
    toast('Auto-Pay: Filled ('+(filled||d.c||d.v)+') - Reading Captcha...',false);
    setTimeout(function(){readCap(autoSub,true);},250);
  },320);
}
runFill(d.pm==='vehicle'&&d.v?'vehicle':(d.c?'challan':'vehicle'),true);
})();`.replace(/\n\s*/g, '');
}

export function buildPortalBookmarkletHref(data: AutoFillPayload): string {
  return `javascript:${encodeURIComponent(buildPortalAutoFillScript(data))}`;
}


