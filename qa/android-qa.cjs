const {_android}=require('playwright');
const {execFileSync}=require('child_process'), assert=require('assert/strict'),fs=require('fs');
const serial='emulator-5554', pkg='com.littlewinsdev.tipjar.qa';
const path=require('path'),os=require('os');
const adb=(...args)=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8',timeout:90000}).trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function dump(){adb('shell','uiautomator','dump','/sdcard/window.xml');return adb('shell','cat','/sdcard/window.xml')}
function nodeList(xml){return [...xml.matchAll(/<node\b[^>]*>/g)].map(m=>m[0]).map(s=>{const val=k=>(s.match(new RegExp(k+'="([^"]*)"'))||[])[1];return {text:val('text'),desc:val('content-desc'),rid:val('resource-id'),cls:val('class'),pkg:val('package'),bounds:val('bounds')}})}
function tap(node){const m=node.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);adb('shell','input','tap',String(Math.floor((+m[1]+ +m[3])/2)),String(Math.floor((+m[2]+ +m[4])/2)))}
async function findNode(pred){for(let i=0;i<7;i++){try{const nodes=nodeList(dump()),n=nodes.find(pred);if(n)return n;console.log('Observed fields:',nodes.filter(x=>x.text||x.desc).map(x=>x.text||x.desc).join(' | ').slice(0,800));}catch(e){console.log('UI not idle:',e.message)}await sleep(2500)}throw Error('Expected native UI control not visible')}
(async()=>{
 let device;
 try {
  console.log('Device API',adb('shell','getprop','ro.build.version.sdk'));
  assert.equal(adb('shell','getprop','ro.build.version.sdk'),'36');
  console.log(adb('install','-r','android/app/build/outputs/apk/qa/app-qa.apk'));
  adb('shell','input','keyevent','224');adb('shell','wm','dismiss-keyguard');
  console.log('Launch:',adb('shell','am','start','-W','-n',pkg+'/com.littlewinsdev.tipjar.MainActivity'));
  console.log('WebView provider:',adb('shell','dumpsys','webviewupdate'));
  device=(await _android.devices()).find(d=>d.serial()===serial);
  assert.ok(device,'Isolated Android virtual device not found');
  let page;
  try {
    const webView=await device.webView({pkg},{timeout:90000});
    console.log('QA WebView package:',webView.pkg(),'PID:',webView.pid());
    assert.equal(webView.pkg(),pkg);
    page=await webView.page();
    await page.waitForURL('https://appassets.androidplatform.net/assets/index.html',{timeout:60000});
    await page.waitForSelector('#add',{timeout:60000});
  } catch(e) {
    console.error('WebView attachment failed:',e.message);
    try{console.log('Activity:',adb('shell','dumpsys','activity','activities').split('\n').filter(x=>x.includes('mResumedActivity')||x.includes('topResumedActivity')).join('\n'))}catch{}
    try{console.log('WebView debug sockets:',adb('shell','cat','/proc/net/unix').split('\n').filter(x=>x.includes('webview_devtools_remote')).join('\n'))}catch{}
    try{console.log('Isolated emulator crashes:',adb('logcat','-d','-b','crash','-t','100'))}catch{}
    throw e;
  }
  assert.ok(page.url().startsWith('https://appassets.androidplatform.net/assets/'));
  console.log('PASS isolated QA page loads on Android 16');
  const dialogs=[];let accept=true;page.on('dialog',async d=>{dialogs.push(d.message());if(d.type()==='confirm'&&!accept)await d.dismiss();else await d.accept()});
  const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('littlewins-tipjar-v1')||'[]'));
  await page.locator('#add').click({timeout:60000});
  for(const [id,v] of Object.entries({hoursInput:'6',cash:'40',card:'100',tipIn:'5',tipPct:'10',wage:'4',notes:'QA only'}))await page.locator('#'+id).fill(v,{timeout:30000});
  await page.locator('#applyPct').click({timeout:30000});
  assert.equal(await page.locator('#tipOut').inputValue(),'14.00');
  await page.locator('#save').click({timeout:30000});assert.equal(await page.locator('#monthNet').textContent(),'$131.00');assert.equal(await page.locator('#monthRate').textContent(),'$21.83');const shifts=await read();assert.equal(shifts.length,1);
  console.log('PASS real Android shift math and storage');
  async function waitForFreshDialog(from,predicate,label){
   for(let i=0;i<30;i++){const fresh=dialogs.slice(from);if(fresh.some(predicate))return;const error=fresh.find(x=>/Could not |Finish or cancel/.test(x));if(error)throw Error(label+': '+error);await sleep(1000)}
   throw Error(label+' missing new result; dialogs='+JSON.stringify(dialogs.slice(from)));
  }
  const isSaveControl=n=>String(n.text||'').trim().toUpperCase()==='SAVE';
  async function saveFile(selector,expected){
   const before=dialogs.length;
   await page.locator(selector).click({timeout:30000});await sleep(1500);
   const save=await findNode(isSaveControl);tap(save);
   await waitForFreshDialog(before,x=>x==='Export saved successfully.',expected);
   const files=adb('shell','find','/sdcard/Download','/sdcard/Documents','-name',expected,'-type','f','2>/dev/null','||','true');
   const paths=files.split('\n').filter(x=>x.endsWith('/'+expected));assert.equal(paths.length,1,'Expected one new output: '+files);
   const contents=adb('shell','cat',paths[0]);assert.ok(contents.length>0,'Output empty after fresh success: '+expected);return contents;
  }
  const json=JSON.parse(await saveFile('#backup','tip-jar-backup.json'));assert.equal(json.app,'littlewins-tipjar');assert.equal(json.version,1);assert.deepEqual(json.shifts,shifts);console.log('PASS native Android JSON Save As and actual output bytes');
  const csv=await saveFile('#export','tip-jar-shifts.csv');
  const quote=row=>row.map(v=>'"'+String(v).replace(/"/g,'""')+'"').join(',');
  const expectedCsv=[quote(['Date','Hours','Cash tips','Card tips','Tip out','Tip in','Gross tips','Net tips','Net tips per hour','Base hourly wage','Estimated base wages','Combined gross','Notes']),quote([shifts[0].date,6,40,100,14,5,140,131,'21.83',4,24,155,'QA only'])].join('\n');
  assert.equal(csv.replace(/\r\n/g,'\n'),expectedCsv,'Synthetic CSV output must match every header and value');console.log('PASS native Android CSV Save As and actual output bytes');
  const beforeCancel=dialogs.length;
  await page.locator('#backup').click({timeout:30000});await findNode(isSaveControl);adb('shell','input','keyevent','4');
  await waitForFreshDialog(beforeCancel,x=>x.startsWith('Export cancelled'),'Cancel backup');assert.deepEqual(await read(),shifts);console.log('PASS cancel native picker preserves shift');
  await page.locator('#add').click({timeout:30000});
  await page.locator('#hoursInput').fill('2');await page.locator('#cash').fill('20');await page.locator('#save').click({timeout:30000});assert.equal((await read()).length,2);
  const beforeRestore=dialogs.length;
  await page.locator('#restore').click({timeout:30000});
  let backupFile;
  try { backupFile=await findNode(n=>n.text==='tip-jar-backup.json'); }
  catch(e) {
   console.log('Backup not listed in initial file-picker location; checking Downloads.');
   const roots=await findNode(n=>n.desc==='Show roots'||n.text==='Show roots');tap(roots);
   const downloads=await findNode(n=>n.text==='Downloads');tap(downloads);
   backupFile=await findNode(n=>n.text==='tip-jar-backup.json');
  }
  tap(backupFile);
  await waitForFreshDialog(beforeRestore,x=>x==='Backup restored successfully.','Restore');assert.ok(dialogs.slice(beforeRestore).some(x=>x.startsWith('Replace all current shifts')));assert.deepEqual(await read(),shifts);
  console.log('PASS native Android restore selection replaced synthetic shifts with saved backup');
   const temp=fs.mkdtempSync(path.join(os.tmpdir(),'tipjar-qa-'));
  const badName='tip-jar-invalid-qa.json',badLocal=path.join(temp,badName);
  fs.writeFileSync(badLocal,JSON.stringify({app:'littlewins-tipjar',version:1,shifts:[{...shifts[0],date:'2026-02-30'}]}));
  adb('push',badLocal,'/sdcard/Download/'+badName);
  try{adb('shell','am','broadcast','-a','android.intent.action.MEDIA_SCANNER_SCAN_FILE','-d','file:///sdcard/Download/'+badName)}catch{}
  const beforeInvalid=dialogs.length;
  await page.locator('#restore').click({timeout:30000});
  let invalidFile;
  try{invalidFile=await findNode(n=>n.text===badName)}catch(e){
   tap(await findNode(n=>n.desc==='Show roots'||n.text==='Show roots'));
   tap(await findNode(n=>n.text==='Downloads'));
   invalidFile=await findNode(n=>n.text===badName);
  }
  tap(invalidFile);
  await waitForFreshDialog(beforeInvalid,x=>x.startsWith('Could not restore:'),'Invalid backup');
  assert.deepEqual(await read(),shifts);console.log('PASS native invalid backup rejected with all shifts preserved');
  // A WebView CDP alert can be acknowledged while its native dialog is still drawn. Dismiss only the exact synthetic invalid-backup alert if present.
  for(let i=0;i<5;i++){const nodes=nodeList(dump());const alert=nodes.find(n=>n.text?.includes('Could not restore: Invalid Tip Jar backup'));if(!alert)break;const ok=nodes.find(n=>String(n.text||'').toUpperCase()==='OK');assert.ok(ok,'Synthetic invalid-backup alert has no OK control');tap(ok);await sleep(400)}
  await page.locator('#privacy-link').click({timeout:30000});
  await page.waitForURL('https://appassets.androidplatform.net/assets/privacy.html',{timeout:30000});
  assert.equal(await page.locator('h1').textContent(),'Tip Jar Privacy Policy');
  assert.ok((await page.locator('body').textContent()).includes('GitHub Pages'));
  await page.getByRole('link',{name:'Return to Tip Jar'}).click({timeout:30000});
  await page.waitForURL('https://appassets.androidplatform.net/assets/index.html',{timeout:30000});
  await page.waitForSelector('#add');
  assert.deepEqual(await read(),shifts);console.log('PASS in-app privacy link, hosting disclosure, return and persisted shifts');
  function capture(label){
   const png=execFileSync('adb',['-s',serial,'exec-out','screencap','-p'],{timeout:30000,maxBuffer:20*1024*1024});
   const jpg=execFileSync(process.env.QA_IMAGE_PYTHON||'python3',['-c','import sys,io; from PIL import Image; im=Image.open(io.BytesIO(sys.stdin.buffer.read())).convert("RGB"); im.thumbnail((480,900)); im.save(sys.stdout.buffer,format="JPEG",quality=72,optimize=True)'],{input:png,timeout:30000,maxBuffer:1024*1024});
   const encoded=jpg.toString('base64'),chunks=encoded.match(/.{1,2000}/g)||[];
   assert.ok(chunks.length&&jpg.length<150000,'Unexpected screenshot size');
   chunks.forEach((chunk,i)=>console.log('QA_IMAGE '+label+' '+(i+1)+'/'+chunks.length+' '+chunk));
   console.log('QA_IMAGE_END '+label+' '+jpg.length);
  }
  async function measure(){
   return page.evaluate(()=>({w:window.innerWidth,h:window.visualViewport?.height||window.innerHeight,offset:window.visualViewport?.offsetTop||0,focus:document.activeElement?.id,notes:(()=>{const r=document.getElementById('notes').getBoundingClientRect();return {top:r.top,bottom:r.bottom}})(),save:(()=>{const r=document.getElementById('save').getBoundingClientRect();return {top:r.top,bottom:r.bottom}})()}));
  }
  function imeShown(){return /mInputShown=true|mIsInputViewShown=true/.test(adb('shell','dumpsys','input_method'));}
  async function restartQA(){
   adb('shell','am','force-stop',pkg);
   console.log('Relaunch:',adb('shell','am','start','-W','-n',pkg+'/com.littlewinsdev.tipjar.MainActivity'));
   const pid=Number(adb('shell','pidof',pkg).split(' ')[0]);
   let fresh;
   for(let i=0;i<10;i++){const v=await device.webView({pkg},{timeout:30000});if(v.pid()===pid){fresh=v;break}await sleep(1000)}
   assert.ok(fresh,'Relaunched QA WebView missing');page=await fresh.page();await page.waitForURL('https://appassets.androidplatform.net/assets/index.html',{timeout:60000});await page.waitForSelector('#add');
   assert.deepEqual(await read(),shifts);console.log('PASS native relaunch retains shift data');
  }
  async function nativeTapNotes(){
   await page.locator('#notes').evaluate(el=>el.scrollIntoView({block:'center',behavior:'instant'}));await sleep(700);
   const v=await findNode(n=>n.cls==='android.webkit.WebView'&&n.pkg===pkg&&n.bounds?.match(/\d/));
   const b=v.bounds.match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
   assert.ok(b,'WebView screen bounds absent');
   const q=await page.evaluate(()=>{const r=document.getElementById('notes').getBoundingClientRect();return {x:(r.left+r.right)/2,y:(r.top+r.bottom)/2,w:innerWidth,h:innerHeight}});
   const scale=(+b[3]- +b[1])/q.w,x=Math.round(+b[1]+q.x*scale),y=Math.round(+b[2]+q.y*scale);
   assert.ok(x>+b[1]&&x<+b[3]&&y>+b[2]&&y<+b[4],'Notes outside native WebView');
   adb('shell','input','tap',String(x),String(y));
  }
  async function checkLayout(label){
   adb('shell','settings','put','secure','show_ime_with_hard_keyboard','1');
   const allImes=adb('shell','ime','list','-a','-s');
   const current=adb('shell','settings','get','secure','default_input_method');
   console.log('QA IME provider:',current,'Available:',allImes);
   const latin=allImes.split('\n').find(x=>x.includes('com.android.inputmethod.latin'));
   if(latin){adb('shell','ime','enable',latin);adb('shell','ime','set',latin);}
   await page.evaluate(()=>scrollTo(0,0));await sleep(500);capture(label+'-home');
   await page.locator('#add').click({timeout:30000});
   const before=await measure();
   await nativeTapNotes();
   let after;
   for(let i=0;i<12;i++){await sleep(500);after=await measure();if(after.focus==='notes'&&imeShown()&&before.h-after.h>60)break}
   if(!imeShown()||before.h-after.h<=60){await nativeTapNotes();await sleep(2500);after=await measure();}
   await page.locator('#notes').evaluate(el=>el.scrollIntoView({block:'center'}));await sleep(700);after=await measure();
   capture(label+'-keyboard');
   console.log('QA_LAYOUT '+label+' '+JSON.stringify({before,after,imeShown:imeShown()}));
   assert.equal(after.focus,'notes','Notes input must have focus');
   assert.ok(imeShown()&&before.h-after.h>60,'Actual keyboard view or reduced viewport was not shown');
   assert.ok(after.notes.top>=after.offset-5&&after.notes.bottom<=after.offset+after.h+5,'Focused notes input clipped by keyboard');
   adb('shell','input','keyevent','4');await sleep(900);
   await page.locator('#save').scrollIntoViewIfNeeded();await sleep(500);
   const closed=await measure();capture(label+'-save');
   assert.ok(closed.save.top>=closed.offset-5&&closed.save.bottom<=closed.offset+closed.h+5,'Save control not inside viewport');
   await page.locator('#cancel').click({timeout:30000});
   assert.deepEqual(await read(),shifts);console.log('PASS '+label+' keyboard and save control visible, test edits cancelled');
  }
  // Start visual checks from a fresh, persisted launch so no stale native dialog covers the screen.
  adb('shell','am','force-stop',pkg);
  // 320x640 dp, rendered at double physical resolution so LatinIME can draw normally.
  adb('shell','wm','size','640x1280');adb('shell','wm','density','320');
  console.log('Small device:',adb('shell','wm','size'),adb('shell','wm','density'));
  await restartQA();
  await checkLayout('small');
  adb('shell','am','force-stop',pkg);
  adb('shell','wm','size','720x1280');adb('shell','wm','density','320');
  console.log('Compact device:',adb('shell','wm','size'),adb('shell','wm','density'));
  await restartQA();
  await checkLayout('compact');
  console.log('All functional and layout metrics complete; review actual synthetic screenshots separately.');
 }finally{if(device)await device.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
