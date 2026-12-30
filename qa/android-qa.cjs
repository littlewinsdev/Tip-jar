const {_android}=require('playwright');
const {execFileSync}=require('child_process'), assert=require('assert/strict'),fs=require('fs');
const serial='emulator-5554', pkg='com.littlewinsdev.tipjar.qa';
const adb=(...args)=>execFileSync('adb',['-s',serial,...args],{encoding:'utf8',timeout:90000}).trim();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function dump(){adb('shell','uiautomator','dump','/sdcard/window.xml');return adb('shell','cat','/sdcard/window.xml')}
function nodeList(xml){return [...xml.matchAll(/<node\b[^>]*>/g)].map(m=>m[0]).map(s=>{const val=k=>(s.match(new RegExp(k+'="([^"]*)"'))||[])[1];return {text:val('text'),desc:val('content-desc'),rid:val('resource-id'),bounds:val('bounds')}})}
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
  async function saveFile(selector,expected){
   await page.locator(selector).click({timeout:30000});await sleep(1500);
   const save=await findNode(n=>n.text==='Save'||n.rid?.endsWith(':id/button1')&&n.text?.toUpperCase()==='SAVE');tap(save);
   for(let i=0;i<15;i++){if(dialogs.at(-1)==='Export saved successfully.')break;await sleep(1500)}
   assert.equal(dialogs.at(-1),'Export saved successfully.');const files=adb('shell','find','/sdcard/Download','/sdcard/Documents','-name',expected,'-type','f','2>/dev/null','||','true');assert.ok(files.includes(expected),files);return files.split('\n').find(x=>x.endsWith(expected));
  }
  let file=await saveFile('#backup','tip-jar-backup.json');const json=JSON.parse(adb('shell','cat',file));assert.deepEqual(json.shifts,shifts);console.log('PASS native Android JSON Save As and actual output bytes');
  file=await saveFile('#export','tip-jar-shifts.csv');const csv=adb('shell','cat',file);assert.ok(csv.includes('"131"'));assert.ok(csv.includes('QA only'));console.log('PASS native Android CSV Save As and actual output bytes');
  await page.locator('#backup').click({timeout:30000});await findNode(n=>n.text==='Save');adb('shell','input','keyevent','4');
  for(let i=0;i<15;i++){if(dialogs.at(-1)?.startsWith('Export cancelled'))break;await sleep(1500)}
  assert.ok(dialogs.at(-1)?.startsWith('Export cancelled'));assert.deepEqual(await read(),shifts);console.log('PASS cancel native picker preserves shift');
  await page.locator('#add').click({timeout:30000});
  await page.locator('#hoursInput').fill('2');await page.locator('#cash').fill('20');await page.locator('#save').click({timeout:30000});
  assert.equal((await read()).length,2);
  await page.locator('#restore').click({timeout:30000});
  const backupFile=await findNode(n=>n.text==='tip-jar-backup.json');tap(backupFile);
  for(let i=0;i<15;i++){if(dialogs.at(-1)==='Backup restored successfully.')break;await sleep(1500)}
  assert.equal(dialogs.at(-1),'Backup restored successfully.');assert.deepEqual(await read(),shifts);
  console.log('PASS native Android restore selection replaced synthetic shifts with saved backup');
  console.log('Remaining: native invalid file and insets visual check');
 }finally{if(device)await device.close().catch(()=>{});}
})().catch(e=>{console.error(e);process.exitCode=1});
