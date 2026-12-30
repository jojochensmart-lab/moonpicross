"use strict";

const photoLimit = 12 * 1024 * 1024;
const photoPixels = 16_000_000;
function photoDimensions(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (at, length) => String.fromCharCode(...bytes.subarray(at,at+length));
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47 &&
      view.getUint32(4) === 0x0d0a1a0a && ascii(12,4) === "IHDR") {
    for (let at=8;at+12<=bytes.length;) {
      const size = view.getUint32(at);
      const kind = ascii(at+4,4);
      if (kind === "acTL") throw Error("Animated PNG is unsupported. Select a still image.");
      if (kind === "IDAT" || size > bytes.length-at-12) break;
      at += size+12;
    }
    return [view.getUint32(16),view.getUint32(20)];
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    for (let at=2; at+4 <= bytes.length;) {
      if (bytes[at++] !== 0xff) break;
      while (bytes[at] === 0xff) at++;
      const marker = bytes[at++];
      if (marker === 0xda || marker === 0xd9 || at+2 > bytes.length) break;
      const length = view.getUint16(at);
      if (length < 2 || at+length > bytes.length) break;
      if ([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(marker) && length >= 7) {
        return [view.getUint16(at+5),view.getUint16(at+3)];
      }
      at += length;
    }
  }
  if (bytes.length >= 30 && ascii(0,4) === "RIFF" && ascii(8,4) === "WEBP") {
    const tag = ascii(12,4);
    if (tag === "VP8X") {
      if (bytes[20] & 2) throw Error("Animated WebP is unsupported. Select a still image.");
      const u24 = i => bytes[i]+256*bytes[i+1]+65536*bytes[i+2];
      return [u24(24)+1,u24(27)+1];
    }
    if (tag === "VP8 " && bytes[23] === 0x9d && bytes[24] === 1 && bytes[25] === 0x2a) {
      return [view.getUint16(26,true)&16383,view.getUint16(28,true)&16383];
    }
    if (tag === "VP8L" && bytes[20] === 0x2f) {
      const packed = view.getUint32(21,true);
      return [(packed&16383)+1,((packed>>>14)&16383)+1];
    }
  }
  throw Error("Invalid or unsupported image. Select PNG, JPEG or WebP.");
}
function cleanPhoto(marks,width,height,noise,minimum) {
  const around = (i,diagonal) => {
    const y = Math.floor(i/width), x = i%width;
    const result = [];
    for (let dy=-1;dy<=1;dy++) for (let dx=-1;dx<=1;dx++) {
      if ((!dx && !dy) || (!diagonal && dx && dy)) continue;
      if (x+dx>=0 && x+dx<width && y+dy>=0 && y+dy<height) result.push((y+dy)*width+x+dx);
    }
    return result;
  };
  if (noise) marks = marks.map((value,i) => {
    const neighbors = around(i,true);
    const disagree = neighbors.filter(next=>marks[next]!==value).length;
    return disagree >= neighbors.length - (noise-1) ? 1-value : value;
  });
  if (minimum <= 1) return marks;
  const visited = new Set();
  for (const [i,value] of marks.entries()) {
    if (!value || visited.has(i)) continue;
    const region = [i]; visited.add(i);
    for (let n=0;n<region.length;n++) {
      for (const next of around(region[n],false)) {
        if (marks[next] && !visited.has(next)) { visited.add(next); region.push(next); }
      }
    }
    if (region.length < minimum) for (const cell of region) marks[cell] = 0;
  }
  return marks;
}
const photoCanvas = $("photo-preview");
const photoContext = photoCanvas.getContext("2d",{willReadFrequently:true});
let photo, photoMarks, photoPuzzle, photoReport, photoSaved, photoRevision=0, photoLoad=0, photoFrame=0;
let photoSeedName = "";
function photoSize() {
  const width = exactInputInteger($("photo-width").value), height = exactInputInteger($("photo-height").value);
  if (![width,height].every(n=>Number.isInteger(n)&&n>=1&&n<=30)) {
    throw Error("Use a width and height from 1 to 30.");
  }
  return [width,height];
}
function savedPhotoWithPattern() {
  const entry = state.custom.find(item => item.id === photoSaved);
  return entry && photoPuzzle && entry.pattern === packMarks(photoMarks) &&
    entry.puzzle.cols.length === photoPuzzle.cols.length ? entry : null;
}
function savedPhotoMatches() {
  const entry = savedPhotoWithPattern();
  if (!entry) return false;
  const edited = photoEntry();
  return entry.name === edited.name && entry.description === edited.description &&
    (entry.category ?? "Custom") === edited.category && (entry.difficulty ?? "") === edited.difficulty;
}
for (const id of ["photo-name","photo-description","photo-category","photo-difficulty"]) {
  $(id).oninput = () => photoControls();
}
function photoControls(busy = false) {
  $("photo-verify").disabled = busy || !photoPuzzle;
  $("photo-save").disabled = busy || photoReport?.status !== "Unique" || savedPhotoMatches();
  $("photo-play").disabled = busy || photoReport?.status !== "Unique";
  $("photo-export").disabled = busy || !photoPuzzle;
  $("photo-export").textContent = photoReport?.status === "Unique" ? "Export puzzle JSON" : "Export candidate JSON";
  $("photo-editor").disabled = busy || !photoPuzzle;
}
function resetPhotoResult() {
  photoRevision++;
  photoPuzzle = photoReport = photoSaved = null;
  feedback("photo-status","");
  photoControls();
}
function photoBoard(width,height) {
  photoPuzzle = engine("derive_grid",width,height,photoMarks.join(""));
  if (photoPuzzle.error) throw Error(photoPuzzle.error);
  const view = grid($("photo-board"),width,height,photoPuzzle,(index)=>{
    photoMarks[index] = 1-photoMarks[index];
    resetPhotoResult();
    photoBoard(width,height);
    $("photo-board").querySelectorAll(".cell")[index]?.focus();
  });
  paintGrid(view,photoMarks);
  const filled = photoMarks.reduce((sum,value)=>sum+value,0);
  $("photo-density").textContent = Math.round(100*filled/photoMarks.length) +
    "% filled · " + filled + "/" + photoMarks.length + " cells";
  if ($("photo-edge").checked) {
    for (let i=0;i<photoMarks.length;i++) {
      if (photoMarks[i] && (i%width===0 || i%width===width-1 || i<width || i>=width*(height-1) ||
        [i-1,i+1,i-width,i+width].some(n=>!photoMarks[n]))) view.cells[i].classList.add("photo-edge");
    }
  }
  photoControls();
}
function processPhoto() {
  if (!photo) return;
  resetPhotoResult();
  try {
    const [width,height] = photoSize();
    const ratioMode = $("photo-ratio").value;
    const ratio = ratioMode === "square" ? 1 : ratioMode === "board" ? width/height :
      ratioMode === "custom" ? $("photo-ratio-x").valueAsNumber/$("photo-ratio-y").valueAsNumber :
      photo.naturalWidth/photo.naturalHeight;
    if (!Number.isFinite(ratio) || ratio < 0.05 || ratio > 20) throw Error("Choose a crop ratio between 1:20 and 20:1.");
    const scale = $("photo-zoom").valueAsNumber/100;
    const cw = Math.min(photo.naturalWidth,photo.naturalHeight*ratio)/scale;
    const ch = cw/ratio;
    const sx = Math.max(0,photo.naturalWidth-cw)*$("photo-x").valueAsNumber/100;
    const sy = Math.max(0,photo.naturalHeight-ch)*$("photo-y").valueAsNumber/100;
    photoCanvas.width = Math.max(1,Math.round(Math.min(420,420*ratio)));
    photoCanvas.height = Math.max(1,Math.round(photoCanvas.width/ratio));
    photoContext.fillStyle = "#fff";
    photoContext.fillRect(0,0,photoCanvas.width,photoCanvas.height);
    const average = $("photo-average").checked;
    photoContext.imageSmoothingEnabled = average;
    photoContext.drawImage(photo,sx,sy,cw,ch,0,0,photoCanvas.width,photoCanvas.height);
    const brightness = $("photo-bright").valueAsNumber;
    const contrast = $("photo-contrast").valueAsNumber/100;
    const grayscale = (data,i) => Math.max(0,Math.min(255,
      (0.2126*data[i]+0.7152*data[i+1]+0.0722*data[i+2]-128)*contrast+128+brightness));
    const pixels = photoContext.getImageData(0,0,photoCanvas.width,photoCanvas.height);
    for (let i=0;i<pixels.data.length;i+=4) {
      const gray = grayscale(pixels.data,i);
      pixels.data[i] = pixels.data[i+1] = pixels.data[i+2] = gray;
    }
    photoContext.putImageData(pixels,0,0);
    const values = Array.from({length:width*height},(_,i)=>{
      if (average) {
        const left=Math.floor((i%width)*photoCanvas.width/width);
        const top=Math.floor(Math.floor(i/width)*photoCanvas.height/height);
        const right=Math.max(left+1,Math.floor(((i%width)+1)*photoCanvas.width/width));
        const bottom=Math.max(top+1,Math.floor((Math.floor(i/width)+1)*photoCanvas.height/height));
        let sum=0;
        for (let y=top;y<bottom;y++) for (let x=left;x<right;x++) sum+=pixels.data[(y*photoCanvas.width+x)*4];
        return Math.round(sum/((right-left)*(bottom-top)));
      }
      const x = Math.min(photoCanvas.width-1,Math.floor(((i%width)+0.5)*photoCanvas.width/width));
      const y = Math.min(photoCanvas.height-1,Math.floor((Math.floor(i/width)+0.5)*photoCanvas.height/height));
      return pixels.data[(y*photoCanvas.width+x)*4];
    });
    const density = $("photo-target").valueAsNumber;
    const invert = $("photo-invert").checked;
    let marks;
    if (density > 0) {
      const order=values.map(value=>invert ? 255-value : value).sort((a,b)=>a-b);
      const requested=order.length*density/100;
      let chosen=0;
      for (let end=1;end<=order.length;end++) {
        if (end<order.length && order[end-1]===order[end]) continue;
        if (Math.abs(end-requested)<Math.abs(chosen-requested)) chosen=end;
      }
      const cutoff=order[chosen-1] ?? -1;
      marks=values.map(value=>Number((invert ? 255-value : value)<=cutoff));
    } else {
      const threshold = $("photo-threshold").valueAsNumber;
      marks = values.map(value => Number(invert ? value>=threshold : value<threshold));
    }
    const minimum = exactInputInteger($("photo-region").value);
    if (!(minimum >= 1 && minimum <= 12)) throw Error("Choose a whole minimum region size from 1 to 12.");
    photoMarks = cleanPhoto(marks,width,height,Number($("photo-noise").value),minimum);
    photoBoard(width,height);
    if (density) $("photo-density").textContent += " · target " + density + "%";
    $("photo-crop-info").textContent=Math.round(cw)+" × "+Math.round(ch)+" source pixels · "+
      (average ? "area averaging" : "nearest-neighbor sampling");
  } catch(error) {
    $("photo-board").replaceChildren();
    feedback("photo-status",error.message,"error");
  }
}
$("photo-file").onchange = async event => {
  const file = event.target.files[0]; event.target.value = "";
  if (!file) return;
  const token = ++photoLoad;
  feedback("photo-status","Reading the image locally…");
  let url, decoded;
  try {
    if (file.size > photoLimit) throw Error("Image exceeds 12 MiB.");
    const [width,height] = photoDimensions(new Uint8Array(await file.arrayBuffer()));
    if (!width || !height || width*height>photoPixels || Math.max(width,height)>8192) {
      throw Error("Image exceeds 16 megapixels or 8192 pixels on one side.");
    }
    decoded = new Image();
    url = URL.createObjectURL(file);
    decoded.src = url;
    await decoded.decode();
    if (decoded.naturalWidth*decoded.naturalHeight>photoPixels ||
        Math.max(decoded.naturalWidth,decoded.naturalHeight)>8192) throw Error("Decoded image is too large.");
    if (token !== photoLoad) { decoded.removeAttribute("src"); return; }
    photo?.removeAttribute("src");
    photo = decoded;
    photoSeedName = file.name.replace(/\.[^.]+$/,"").slice(0,80);
    $("photo-name").value = photoSeedName;
    processPhoto();
  } catch(error) {
    decoded?.removeAttribute("src");
    if (token === photoLoad) feedback("photo-status",error.message || "The image could not be decoded.","error");
  } finally {
    if (url) URL.revokeObjectURL(url);
  }
};
$("photo-clear").onclick = () => {
  photoLoad++;
  cancelAnimationFrame(photoFrame);
  photo?.removeAttribute("src"); photo = null; photoMarks = null;
  photoCanvas.width = photoCanvas.height = 1;
  $("photo-board").replaceChildren();
  $("photo-density").textContent = $("photo-crop-info").textContent = "";
  resetPhotoResult();
};
$("photo-preset").onchange = () => {
  const size = Number($("photo-preset").value);
  if (size) $("photo-width").value = $("photo-height").value = size;
  processPhoto();
};
for (const input of $("photo-adjustments").querySelectorAll("input, select")) {
  input.oninput = () => {
    const output = input.parentElement.querySelector("output");
    if (output) output.value = input.value;
    cancelAnimationFrame(photoFrame);
    resetPhotoResult();
    photoFrame = requestAnimationFrame(processPhoto);
  };
}
$("photo-edge").oninput = () => {
  if (photoPuzzle) photoBoard(photoPuzzle.cols.length,photoPuzzle.rows.length);
};
$("photo-verify").onclick = async () => {
  const revision = photoRevision;
  photoControls(true);
  feedback("photo-status","Checking uniqueness with MoonBit…");
  try {
    const report = await analyze(photoPuzzle);
    if (revision !== photoRevision) return;
    photoReport = report;
    const advice = report.status === "Multiple" ?
      ". Try a different size, threshold, density, cleanup setting, or edit individual cells." : "";
    feedback("photo-status",(statusText[report.status] ?? report.status)+advice,
      report.status==="Unique" ? "success" : "error");
  } catch(error) {
    if (revision===photoRevision) feedback("photo-status",error.message,"error");
  } finally {
    if (revision===photoRevision) photoControls();
  }
};
function photoEntry() {
  return {name:$("photo-name").value.trim() || photoSeedName || "Image puzzle",
    description:$("photo-description").value.trim(), category:$("photo-category").value,
    difficulty:$("photo-difficulty").value, source:"image", puzzle:photoPuzzle, pattern:packMarks(photoMarks)};
}
function savePhoto() {
  if (photoReport?.status !== "Unique") return null;
  if (photoSaved && savedPhotoMatches()) return photoSaved;
  const prior = savedPhotoWithPattern();
  if (!prior && state.custom.length >= puzzleLimit) {
    feedback("photo-status","The custom puzzle library is full.","error");
    return null;
  }
  const entry = {...prior,...photoEntry(),id:prior?.id ?? "custom-"+crypto.randomUUID()};
  const journey = structuredClone(state.journey);
  recordCreation(journey,entry.id,true);
  const custom = prior ? state.custom.map(item => item.id === prior.id ? entry : item) : [...state.custom,entry];
  const next = {...state,journey,custom};
  if (!store(next)) return null;
  state = next; photoSaved = entry.id;
  photoControls();
  feedback("photo-status","Unique image puzzle saved. The original image was not stored.","success");
  return entry.id;
}
$("photo-save").onclick = savePhoto;
$("photo-play").onclick = () => { const id=savePhoto(); if (id) go("play",id); };
$("photo-export").onclick = () => { if (photoPuzzle) exportPuzzle(photoEntry()); };
$("photo-editor").onclick = () => {
  if (!photoPuzzle) return;
  if (Object.keys(state.drafts).length>=draftLimit) {
    feedback("photo-status","Clear an old draft before opening this pattern in Create.","error");
    return;
  }
  const entry = photoEntry(), key = crypto.randomUUID();
  state.drafts[key] = {...entry,id:photoSaved ?? undefined, width:photoPuzzle.cols.length,
    height:photoPuzzle.rows.length,marks:entry.pattern, preview:true,undo:[],redo:[]};
  delete state.drafts[key].puzzle;
  delete state.drafts[key].pattern;
  store();
  go("create",photoSaved ?? undefined);
};
photoControls();
