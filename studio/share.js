"use strict";

const shareMax = 24000;
const shareJSONMax = 12000;
const shareEncoder = new TextEncoder();

function shareMetadata(input) {
  const text = (value,length) => typeof value === "string" && value.length <= length;
  if (!input || !text(input.name,80) || !input.name.trim() ||
      !text(input.description,500) || !text(input.author,60) ||
      !Array.isArray(input.tags) || input.tags.length > 8 ||
      !input.tags.every(tag=>text(tag,24) && tag.trim())) throw Error("Invalid sharing metadata.");
  return {name:input.name, description:input.description, author:input.author,
    tags:[...input.tags], ...puzzleExtras(input,false)};
}
const shareBase64 = bytes => btoa(String.fromCharCode(...bytes)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/,"");
const shareBytes = code => Uint8Array.from(atob(code.replaceAll("-","+").replaceAll("_","/")),c=>c.charCodeAt(0));

async function shareDigest(bytes) {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),
    b=>b.toString(16).padStart(2,"0")).join("");
}
async function shareTransform(bytes, transform, limit) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const output = [];
  let count = 0;
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) break;
      count += value.length;
      if (count > limit) {
        await reader.cancel();
        throw Error("Expanded sharing data is too large.");
      }
      output.push(value);
    }
  } finally { reader.releaseLock(); }
  const result = new Uint8Array(count);
  let offset = 0;
  for (const chunk of output) { result.set(chunk,offset); offset += chunk.length; }
  return result;
}
async function encodeShare(entry, version = 2) {
  const {puzzle} = entry;
  let data = shareEncoder.encode(JSON.stringify({version, width:puzzle.cols.length,height:puzzle.rows.length,
    rows:puzzle.rows, cols:puzzle.cols, ...shareMetadata(entry)}));
  if (data.length > shareJSONMax) throw Error("Sharing data is too large.");
  if (version === 2) data = await shareTransform(data,new CompressionStream("deflate"),shareJSONMax);
  return "MP"+version+"."+shareBase64(data)+"."+await shareDigest(data);
}
async function decodeShare(text) {
  if (text.length > shareMax) throw Error("Share code exceeds the input limit.");
  const code = text.trim();
  const match = /^MP([12])\.([A-Za-z0-9_-]+)\.([a-f0-9]{64})$/.exec(code);
  if (!match) throw Error("Unknown or invalid share format.");
  const packed = shareBytes(match[2]);
  if (packed.length > shareJSONMax || shareBase64(packed) !== match[2]) throw Error("Invalid or oversized payload.");
  if (await shareDigest(packed) !== match[3]) throw Error("Share checksum mismatch.");
  const version = Number(match[1]);
  if (version === 2 && typeof DecompressionStream !== "function") {
    throw Error("This browser needs an update to open compressed MP2 share codes.");
  }
  let data, source;
  try {
    const bytes = version === 2 ? await shareTransform(packed,new DecompressionStream("deflate"),shareJSONMax) : packed;
    source = new TextDecoder("utf-8",{fatal:true}).decode(bytes);
    data = parseEnvelope(source,shareJSONMax);
  } catch (error) {
    throw Error("Malformed or oversized share payload. "+error.message);
  }
  if (data?.version !== version) throw Error("Share version does not match its envelope.");
  const puzzle = validate(JSON.stringify({version:1,rows:data.rows,cols:data.cols}));
  if (data.width !== puzzle.cols.length || data.height !== puzzle.rows.length) throw Error("Sharing dimensions do not match the clues.");
  return {puzzle,...shareMetadata(version===1 ? {author:"",tags:[],...data} : data)};
}
function shareIdentity(entry) {
  const metadata = shareMetadata({author:"",tags:[],...entry});
  metadata.tags.sort();
  return JSON.stringify({puzzle:entry.puzzle,...metadata});
}
function saveCanvas(canvas,name) {
  canvas.toBlob(blob => {
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url; anchor.download = name; anchor.click();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  },"image/png");
}
function shareCard(entry) {
  const canvas=$("share-card");
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="#ecf2ee"; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="#204b3b"; ctx.font="600 26px system-ui";
  ctx.fillText("MoonPicross Studio",28,46,590);
  ctx.font="700 32px system-ui"; ctx.fillText(entry.name,28,96,590);
  ctx.font="17px system-ui"; ctx.fillText(dimensions(entry.puzzle)+" · "+(entry.difficulty || "Unrated"),28,132,590);
  ctx.fillText("Author: "+(entry.author || "Anonymous"),28,163,590);
  ctx.fillText("MoonBit verified unique solution",28,194,590);
  const w=entry.puzzle.cols.length,h=entry.puzzle.rows.length;
  const cell=Math.min(13,200/Math.max(w,h));
  const x0=430,y0=220;
  // Thumbnail shows the puzzle grid and clue lengths without giving away the answer.
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    ctx.fillStyle=(x+y)%2 ? "#dbe7df" : "#f7fbf8";
    ctx.fillRect(x0+x*cell,y0+y*cell,cell-0.7,cell-0.7);
  }
  ctx.fillStyle="#204b3b"; ctx.font="12px monospace";
  for (let i=0;i<h;i+=Math.max(1,Math.ceil(h/10))) ctx.fillText(entry.puzzle.rows[i].join(" ") || "0",
    340,y0+i*cell+Math.min(cell,12),85);
  ctx.font="17px system-ui";
  if (entry.tags.length) ctx.fillText(entry.tags.map(tag=>"#"+tag).join(" "),28,245,260);
}
function shareQR(code) {
  const canvas=$("share-qr");
  canvas.hidden=true;
  $("download-qr").disabled=true;
  if (code.length > 1600) {
    $("qr-status").textContent="Too long for a conveniently scannable QR code. Use the full text code.";
    return;
  }
  const qr=qrcode(0,"M");
  qr.addData(code,"Byte"); qr.make();
  const count=qr.getModuleCount(), unit=5;
  canvas.width=canvas.height=(count+8)*unit;
  const ctx=canvas.getContext("2d");
  ctx.fillStyle="white"; ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle="black";
  for (let y=0;y<count;y++) for (let x=0;x<count;x++) if (qr.isDark(y,x)) ctx.fillRect((x+4)*unit,(y+4)*unit,unit,unit);
  canvas.hidden=false; $("download-qr").disabled=false;
  $("qr-status").textContent="Scan the QR with a camera app and paste the text, or import its PNG directly.";
}
let shareRevision=0, importRequest=0;
for (const id of ["share-author","share-tags"]) $(id).oninput=()=>{originalText.delete($(id)); clearShareOutput(); feedback("share-status","");};
function clearShareOutput() {
  shareRevision++;
  $("share-output").value="";
  $("share-card").hidden=$("share-qr").hidden=true;
  $("copy-share").disabled=$("download-card").disabled=$("download-qr").disabled=true;
  $("qr-status").textContent="Create a share code to show its QR here.";
  return shareRevision;
}
function renderShare(id) {
  importRequest++;
  $("share-import").disabled=false;
  const select=$("share-select"), old=id || select.value;
  select.replaceChildren(...state.custom.map(entry=>{
    const option=element("option",entry.name); option.value=entry.id; return option;
  }));
  if (state.custom.some(entry=>entry.id===old)) select.value=old;
  $("build-share").disabled=!select.value;
  select.onchange=() => {
    clearShareOutput();
    feedback("share-status","");
    const entry=state.custom.find(item=>item.id===select.value);
    putText("share-author",entry?.author ?? "");
    putText("share-tags",entry?.tags?.join(", ") ?? "");
  };
  select.onchange();
}
$("build-share").onclick = async () => {
  const original=state.custom.find(entry=>entry.id===$("share-select").value);
  if (!original) return;
  const tagText=readText("share-tags");
  const tags=tagText===(original.tags ?? []).join(", ") ? [...(original.tags ?? [])] :
    tagText.split(",").map(text=>text.trim()).filter(Boolean);
  const entry={...original,author:readText("share-author"),tags};
  $("build-share").disabled=true;
  const revision=clearShareOutput();
  feedback("share-status","Verifying puzzle with MoonBit…");
  try {
    if ((await analyze(entry.puzzle)).status!=="Unique") throw Error("Only verified unique puzzles can be shared.");
    const code=await encodeShare(entry, typeof CompressionStream === "function" ? 2 : 1);
    if (revision!==shareRevision) return;
    $("share-output").value=code;
    $("copy-share").disabled=$("download-card").disabled=false;
    shareCard({...entry,...shareMetadata(entry)});
    $("share-card").hidden=false;
    shareQR(code);
    feedback("share-status","Share code ready.","success");
  } catch(error) { if (revision===shareRevision) feedback("share-status",error.message,"error"); }
  finally { $("build-share").disabled=!$("share-select").value; }
};
$("copy-share").onclick = async () => {
  const field=$("share-output"); field.focus(); field.select();
  try {
    await navigator.clipboard.writeText(field.value);
    feedback("share-status","Share code copied.","success");
  } catch {
    let copied=false;
    try { copied=document.execCommand("copy"); } catch { /* Use the selected text. */ }
    if (copied) feedback("share-status","Share code copied.","success");
    else feedback("share-status","Code selected. Use your browser’s Copy command.");
  }
};
$("download-card").onclick=()=>saveCanvas($("share-card"),"moonpicross-card.png");
$("download-qr").onclick=()=>saveCanvas($("share-qr"),"moonpicross-qr.png");
$("share-input").oninput = () => { importRequest++; $("share-import").disabled=false; feedback("import-status",""); };
$("share-import").onclick = () => importCode($("share-input").value);
async function importCode(text) {
  const request=++importRequest, epoch=routeVersion;
  const current=()=>request===importRequest && epoch===routeVersion;
  const control=$("share-import");
  control.disabled=true;
  feedback("import-status","Checking integrity and uniqueness…");
  try {
    const entry=await decodeShare(text);
    if (!current()) return;
    const result=await analyze(entry.puzzle);
    if (!current()) return;
    if (result.status!=="Unique") throw Error(statusText[result.status] ?? result.status);
    const identity=shareIdentity(entry);
    if (state.custom.some(item=>shareIdentity(item)===identity)) {
      feedback("import-status","This puzzle is already in your library.");
      return;
    }
    if (state.custom.length>=puzzleLimit) throw Error("Your custom library is full.");
    const next={...state, custom:[...state.custom,{...entry,id:"custom-"+crypto.randomUUID()}]};
    if (!store(next)) throw Error("Could not save the imported puzzle.");
    state=next;
    renderShare();
    feedback("import-status","Verified puzzle added to your library.","success");
  } catch(error) { if (current()) feedback("import-status",error.message,"error"); }
  finally { if (request===importRequest) control.disabled=false; }
}
$("qr-import").onchange = async event => {
  const file=event.target.files[0]; event.target.value="";
  if (!file) return;
  const request=++importRequest, epoch=routeVersion;
  let url,image;
  try {
    if (file.size>6*1024*1024) throw Error("QR image exceeds 6 MiB.");
    const [w,h]=photoDimensions(new Uint8Array(await file.arrayBuffer()));
    if (!w || !h || w*h>8_000_000) throw Error("QR image is too large.");
    url=URL.createObjectURL(file); image=new Image(); image.src=url; await image.decode();
    const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
    const canvas=document.createElement("canvas");
    canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));
    canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
    const ctx=canvas.getContext("2d"); ctx.drawImage(image,0,0,canvas.width,canvas.height);
    const result=jsQR(ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height,
      {inversionAttempts:"attemptBoth"});
    if (!result || result.data.length>shareMax) throw Error("No supported, readable share QR was found.");
    if (request!==importRequest || epoch!==routeVersion) return;
    $("share-input").value=result.data;
    await importCode(result.data);
  } catch(error) { if (request===importRequest && epoch===routeVersion) feedback("import-status",error.message,"error"); }
  finally { if (request===importRequest) $("share-import").disabled=false; if (url) URL.revokeObjectURL(url); image?.removeAttribute("src"); }
};
