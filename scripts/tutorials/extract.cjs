// node extract.cjs <tool-result.txt> <out.mp3>
const fs=require('fs'); const raw=fs.readFileSync(process.argv[2],'utf8');
let j; try{ j=JSON.parse(raw);}catch{ const t=JSON.parse(raw); j=t; }
if (Array.isArray(j)) j = JSON.parse(j.find(x=>x.type==='text').text);
const b64 = j.base64 || j.mp3Base64 || j.audioBase64 || j.dataBase64 || j.data;
console.log(Object.keys(j).join(','), j.durationMs, j.costCredits);
if (b64) fs.writeFileSync(process.argv[3], Buffer.from(b64,'base64')); else console.log('no base64; url:', (j.url||'').slice(0,60));
