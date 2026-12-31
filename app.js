const $ = id => document.getElementById(id);
const fmt = (n, digits=1) => n.toLocaleString('fr-FR',{maximumFractionDigits:digits,minimumFractionDigits:digits});
const log = msg => { $('log').textContent = (new Date().toLocaleTimeString()+' · '+msg+'\n'+$('log').textContent).slice(0,12000); };
const supported = window.isSecureContext && !!navigator.bluetooth;
let device=null, batteryChar=null, batteryListener=null, busy=false, battery=null;
let gpsSpeed=null, gpsTime=0, watch=null, riding=false, started=0, lastFix=null, meters=0, maxSpeed=null;
let history=[];
try { history=JSON.parse(localStorage.getItem('nd-rides')||'[]'); if(!Array.isArray(history)) history=[]; } catch {}
$('compat').textContent=supported?'Web Bluetooth disponible dans ce navigateur.':'Web Bluetooth indisponible : utilisez Chrome sur Android ou un ordinateur compatible, en HTTPS ou localhost. Safari sur iPhone ne le prend pas en charge.';
for(const id of ['connect','settingsConnect']) $(id).disabled=!supported;
function state(text){$('connection').textContent=text;}
function clearBattery(){battery=null;$('percent').textContent='—';$('fill').style.strokeDasharray='0 100';}
function onDisconnect(){
  if(batteryChar && batteryListener) batteryChar.removeEventListener('characteristicvaluechanged',batteryListener);
  batteryChar=null;batteryListener=null;clearBattery();
  state('● Hors ligne');$('detail').textContent='Périphérique déconnecté.';$('bledata').textContent='Aucune mesure BLE reçue.';
  $('connect').textContent='Reconnecter BLE';log('Connexion interrompue.');
}
function receiveBattery(value){
  if(value.byteLength<1)return;
  const n=value.getUint8(0);
  if(n>100){log('Niveau de batterie hors plage.');return;}
  battery=n;$('percent').textContent=n+' %';$('fill').style.strokeDasharray=n+' 100';
  $('bledata').textContent='Batterie standard : '+n+' % · '+new Date().toLocaleTimeString();
}
async function connect(){
  if(!supported||busy)return;
  if(device?.gatt?.connected){log('Déconnectez avant de sélectionner un autre périphérique.');return;}
  busy=true;
  try{
    // The browser presents its permission chooser. Only the standard battery service is requested.
    const chosen=await navigator.bluetooth.requestDevice({acceptAllDevices:true,optionalServices:['battery_service']});
    if(device)device.removeEventListener('gattserverdisconnected',onDisconnect);
    device=chosen;device.addEventListener('gattserverdisconnected',onDisconnect);
    state('● Connexion…');
    const server=await device.gatt.connect();
    state('● BLE connecté');$('detail').textContent='Périphérique : '+(device.name||'Sans nom');
    $('connect').textContent='BLE connecté';log('Connexion GATT établie.');
    try{
      const service=await server.getPrimaryService('battery_service');
      batteryChar=await service.getCharacteristic('battery_level');
      if(batteryChar.properties.read) receiveBattery(await batteryChar.readValue());
      if(batteryChar.properties.notify){
        batteryListener=e=>receiveBattery(e.target.value);
        batteryChar.addEventListener('characteristicvaluechanged',batteryListener);
        await batteryChar.startNotifications();
      }
    }catch(e){log('Batterie standard inaccessible : '+e.message);$('bledata').textContent='Service batterie standard indisponible.';}
  }catch(e){state('● Hors ligne');log('Connexion : '+e.message);}
  finally{busy=false;}
}
$('connect').onclick=connect;$('settingsConnect').onclick=connect;
$('disconnect').onclick=()=>{if(device?.gatt?.connected)device.gatt.disconnect();};
for(const b of document.querySelectorAll('nav button')) b.onclick=()=>{
  document.querySelectorAll('.page').forEach(p=>p.classList.toggle('active',p.id===b.dataset.page));
  document.querySelectorAll('nav button').forEach(n=>n.classList.toggle('selected',n===b));
  if(b.dataset.page==='stats')renderStats();
};
$('full').onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch(e){log('Plein écran indisponible : '+e.message);}};
try{$('units').value=localStorage.getItem('nd-unit')||'km';}catch{}
$('units').onchange=()=>{try{localStorage.setItem('nd-unit',$('units').value);}catch{}render();};
const duration=s=>{s=Math.max(0,Math.floor(s));return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');};
function haversine(a,b){
  const rad=x=>x*Math.PI/180, dlat=rad(b.latitude-a.latitude),dlon=rad(b.longitude-a.longitude);
  const h=Math.sin(dlat/2)**2+Math.cos(rad(a.latitude))*Math.cos(rad(b.latitude))*Math.sin(dlon/2)**2;
  return 6371000*2*Math.atan2(Math.sqrt(h),Math.sqrt(1-h));
}
function fix(p){
  if(!riding)return;
  const c=p.coords;
  if(c.accuracy>50){gpsSpeed=null;lastFix=null;return;}
  if(lastFix && p.timestamp>lastFix.timestamp){
    const d=haversine(lastFix.coords,c),dt=(p.timestamp-lastFix.timestamp)/1000;
    if(d/dt<=45 && d>=Math.max(3,Math.min(c.accuracy,lastFix.coords.accuracy)*0.5))meters+=d;
  }
  lastFix=p;
  gpsSpeed=Number.isFinite(c.speed)&&c.speed>=0?c.speed*3.6:null;
  gpsTime=Date.now();
  if(gpsSpeed!==null)maxSpeed=Math.max(maxSpeed??0,gpsSpeed);
  render();
}
function stop(){
  riding=false;if(watch!==null)navigator.geolocation.clearWatch(watch);watch=null;
  const seconds=(Date.now()-started)/1000;
  if(lastFix){history.unshift({date:new Date().toISOString(),km:meters/1000,seconds,max:maxSpeed});try{localStorage.setItem('nd-rides',JSON.stringify(history));}catch(e){log('Historique non enregistré.');}}
  gpsSpeed=null;lastFix=null;$('ride').textContent='Démarrer le trajet GPS';render();renderStats();
}
$('ride').onclick=()=>{
  if(riding){stop();return;}
  if(!$('gps').checked||!navigator.geolocation||!window.isSecureContext){log('GPS indisponible ou désactivé.');$('ride').textContent='GPS indisponible';return;}
  riding=true;started=Date.now();meters=0;maxSpeed=null;lastFix=null;gpsSpeed=null;
  $('ride').textContent='Terminer le trajet';
  watch=navigator.geolocation.watchPosition(fix,e=>{log('GPS : '+e.message);if(e.code===1&&riding)stop();else{gpsSpeed=null;lastFix=null;}},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
};
$('gps').onchange=()=>{if(!$('gps').checked&&riding)stop();};
function render(){
  const speed=gpsSpeed!==null&&Date.now()-gpsTime<5000&&riding?gpsSpeed:null;
  const mi=$('units').value==='mi';
  $('speed').textContent=speed===null?'—':Math.round(speed*(mi?0.621371:1));
  $('unit').textContent=mi?'mph':'km/h';$('source').textContent=speed===null?'VITESSE INDISPONIBLE':'GPS';
  $('distance').textContent=fmt(meters/1000,2)+' km';
  if(riding)$('elapsed').textContent=duration((Date.now()-started)/1000);
}
function renderStats(){
  const r=riding?{km:meters/1000,seconds:(Date.now()-started)/1000,max:maxSpeed}:history[0];
  $('statDistance').textContent=r?fmt(r.km,2)+' km':'—';
  $('average').textContent=r&&r.seconds>0&&r.km>0?fmt(r.km*3600/r.seconds)+' km/h':'—';
  $('maximum').textContent=r?.max!=null?fmt(r.max)+' km/h':'—';
  const box=$('history');box.replaceChildren();
  if(!history.length){box.textContent='Aucun trajet enregistré.';return;}
  for(const item of history){const el=document.createElement('div');el.className='entry';el.textContent=new Date(item.date).toLocaleString('fr-FR')+' · '+fmt(item.km,2)+' km · '+duration(item.seconds);box.append(el);}
}
setInterval(render,1000);render();renderStats();
