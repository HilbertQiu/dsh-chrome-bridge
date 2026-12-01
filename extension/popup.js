async function check() {
  const b = document.getElementById('bridge');
  document.getElementById('ver').textContent = chrome.runtime.getManifest().version;
  try {
    const res = await fetch('http://127.0.0.1:8787/health', { cache: 'no-store' });
    const j = await res.json();
    b.textContent = '在线 · ' + j.uptime_s + 's';
    b.className = 'v';
    document.getElementById('cmds').textContent = String(j.commands);
  } catch (e) {
    b.textContent = '离线';
    b.className = 'v bad';
    document.getElementById('cmds').textContent = '-';
  }
}
document.getElementById('recheck').addEventListener('click', check);
check();
