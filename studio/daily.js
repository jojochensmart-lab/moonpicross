"use strict";

const utcDay = 86400000;
const dailyEpoch = "2026-01-01";
const dateFromTime = time => new Date(time).toISOString().slice(0,10);
const dailyToday = () => dateFromTime(Date.now());
function dailyDate(date) {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || date<dailyEpoch) return null;
  const time=Date.parse(date+"T00:00:00Z");
  return Number.isFinite(time) && dateFromTime(time)===date ? time : null;
}
function dailyEntry(date) {
  const time=dailyDate(date);
  if (time===null) return null;
  const seed=(Math.floor((time-Date.parse(dailyEpoch))/utcDay)*17+11)>>>0;
  const [name,rows,cols]=dailyPool[seed%dailyPool.length];
  return {id:date,name:"Daily "+date+" · "+name,puzzle:{version:1,rows,cols},daily:true,seed};
}
function freshDaily() { return {progress:{},records:{}}; }
function recordDaily(score,date) {
  const previous=state.daily.records[date];
  state.daily.records[date]={
    attempts:addTally(previous?.attempts ?? 0),
    clean:addTally(previous?.clean ?? 0,Number(score.errors===0)),
    hints:addTally(previous?.hints ?? 0,score.hints,Number.MAX_SAFE_INTEGER),
    best:isBetterScore(score,previous?.best) ? score : previous.best,
    first:previous?.first ?? score
  };
  delete state.daily.progress[date];
  const saved=store();
  renderGame();
  $("finish-summary").textContent=scoreSummary(score)+" · Daily challenge";
  feedback("status",saved ? "Puzzle completed in "+formatTime(score.elapsed)+"!" :
    "Daily challenge completed in this session. The score could not be saved. Download a backup.",saved ? "success" : "error");
  $("open-result").onclick=()=>go("daily-records",date);
}
function renderDaily(date) {
  const today=dailyToday();
  if (!dailyDate(date) || date>today) date=today;
  const entry=dailyEntry(date);
  const picker=$("daily-date");
  picker.min=dailyEpoch; picker.max=today; picker.value=date;
  picker.onchange=()=>{
    if (!dailyDate(picker.value) || picker.value>today) {
      feedback("daily-status","Choose a valid UTC date up to today.","error");
      return;
    }
    go("daily",picker.value);
  };
  $("daily-name").textContent=entry?.name ?? "Daily challenges start on "+dailyEpoch+".";
  $("daily-size").textContent=entry ? dimensions(entry.puzzle)+" · UTC schedule" : "";
  const record=state.daily.records[date];
  $("daily-score").textContent=record ? "Best: "+scoreSummary(record.best) : "No completed attempt.";
  $("daily-start").disabled=!entry;
  $("daily-start").textContent=state.daily.progress[date] ? "Continue challenge" : record ? "Play again" : "Start challenge";
  $("daily-start").onclick=()=>go("play",date+"/daily");
}
function renderDailyRecords(selected) {
  const entries=Object.entries(state.daily.records).sort(([a],[b])=>b.localeCompare(a));
  const today=dailyToday(), dates=new Set(entries.map(([date])=>date));
  let time=dailyDate(today) ?? 0;
  if (!dates.has(today)) time-=utcDay;
  let current=0, longest=0, chain=0, previous=null;
  while (dates.has(dateFromTime(time))) { current++; time-=utcDay; }
  for (const [date] of entries) {
    const day=dailyDate(date);
    chain=previous!==null && previous-day===utcDay ? chain+1 : 1;
    longest=Math.max(longest,chain); previous=day;
  }
  const times=entries.map(([,entry])=>entry.best.elapsed);
  const count = key => entries.reduce((sum,[,entry])=>sum+entry[key],0);
  $("daily-stats").replaceChildren(...Object.entries({
    "Dates completed":entries.length, "Completed attempts":count("attempts"),
    "Current streak":current+" days", "Longest streak":longest+" days",
    "Fastest time":times.length ? formatTime(Math.min(...times)) : "—",
    "Error-free attempts":count("clean"), "Hints used":count("hints")
  }).flatMap(([name,value])=>[element("dt",name),element("dd",String(value))]));
  $("daily-history").replaceChildren(...entries.map(([date,record])=>{
    const article=element("article","","surface");
    if (date===selected) article.classList.add("daily-selected");
    article.append(element("h3",date+" UTC"),element("p",record.attempts+" attempts · "+
      record.clean+" error-free · "+record.hints+" hints"),element("p","Best: "+scoreSummary(record.best)),
      button("View challenge",()=>go("daily",date)));
    return article;
  }));
  if (!entries.length) $("daily-history").append(element("p","No finished daily challenges yet."));
}
