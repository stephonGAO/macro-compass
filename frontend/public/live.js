const refresh=document.querySelector("#refresh-action");
const label=document.querySelector("#refresh-status");
const announcement=document.querySelector("#refresh-message");
const statusButton=label.closest("button");
const storageKey="macro-compass-chart";
let snapshot;
let scheduling=false;
let watching=false;

async function request(path,options={}) {
  const response=await fetch(path,{cache:"no-store",signal:AbortSignal.timeout(12000),...options});
  if (!response.ok) throw new Error("HTTP "+response.status);
  return response.json();
}

function message(text) {
  announcement.hidden=!text;
  announcement.textContent=text;
}

function setStatus(status) {
  window.latestCompassStatus=status;
  const last=status.last_run;
  const type=status.running ? "running" : last?.state ?? "seed";
  const captions={running:"刷新中",ok:"已检查",partial:"部分成功",failed:"刷新失败",seed:"初始快照"};
  label.textContent=captions[type];
  statusButton.dataset.state=type;
  refresh.disabled=Boolean(status.running);
  refresh.textContent=status.running ? "刷新中…" : "刷新数据";
  const date=status.updated_at?.slice(0,10) ?? "2026-12-10";
  const stamp=document.querySelector("#snapshot-date");
  stamp.dateTime=date;
  stamp.textContent=date.replaceAll("-",".");
  document.querySelector("#footer-data-status").textContent=status.updated_at ?
    "最近一次有效检查 "+status.updated_at.replace("T"," ").slice(0,19)+" · 北京时间" : "初始数据快照 · 2026-12-10";
}

function reloadPreservingView() {
  try {
    sessionStorage.setItem(storageKey,JSON.stringify(window.readCompassView?.() ?? {}));
  } catch {}
  location.reload();
}

async function checkStatus() {
  if (watching || !snapshot) return;
  watching=true;
  try {
    const status=await request("/api/status");
    setStatus(status);
    if (!status.running && (status.revision ?? 0)!==(snapshot.status.revision ?? 0)) {
      reloadPreservingView();
      return;
    }
    if (!status.running && status.last_run?.state==="failed" && scheduling)
      message("刷新失败，已保留上一版数据。点击「数据状态」查看详情。");
    if (!status.running) scheduling=false;
  } catch {
    message("暂时无法读取后端刷新状态。");
  } finally {
    watching=false;
  }
}

refresh.addEventListener("click",async()=>{
  if (!snapshot) { location.reload(); return; }
  refresh.disabled=true;
  try {
    const {started}=await request("/api/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"});
    scheduling=true;
    message(started ? "正在按来源刷新，数据就绪后自动重新加载。" : "已有刷新在运行，完成后自动重新加载。");
    await checkStatus();
  } catch {
    message("未能启动刷新，请检查本地后端连接。");
    refresh.disabled=false;
  }
});

try {
  try {
    window.compassView=JSON.parse(sessionStorage.getItem(storageKey) || "{}");
    sessionStorage.removeItem(storageKey);
  } catch { window.compassView={}; }
  snapshot=await request("/api/dashboard");
  window.compassSnapshot=snapshot;
  await import("./dashboard.js");
  setStatus(snapshot.status);
  const run=snapshot.status.last_run;
  if (run?.state==="partial") message("部分来源未成功。点击「部分成功」查看各序列的最新观测。");
  if (run?.state==="ok" && run.new_observations===0 && run.revised_observations===0 && !run.metadata_changed)
    message("本次检查没有新增观测。各指标按自己的发布周期更新。");
  if (snapshot.status.last_run?.state==="failed") message("本次刷新失败，已显示已保存的数据。");
  setInterval(checkStatus,4000);
} catch (error) {
  console.error(error);
  label.textContent="连接异常";
  message("无法加载看板数据，请确认本地后端服务已启动，再点击「刷新数据」。");
}
