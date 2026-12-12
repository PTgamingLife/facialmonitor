/* ── 工具函式 ── */

function formatDate(d = new Date()) {
  return `${d.getFullYear()}.${String(d.getMonth()+1).padStart(2,'0')}.${String(d.getDate()).padStart(2,'0')}`;
}

function relativeTime(isoStr) {
  const diff = Date.now() - new Date(isoStr).getTime();
  const m = Math.floor(diff/60000);
  if (m < 1)   return '剛剛';
  if (m < 60)  return `${m} 分鐘前`;
  const h = Math.floor(m/60);
  if (h < 24)  return `${h} 小時前`;
  return `${Math.floor(h/24)} 天前`;
}

function generateMemberCode() {
  return String(Math.floor(1000000 + Math.random() * 9000000));
}

function copyText(text) {
  navigator.clipboard.writeText(text).then(() => showToast('已複製！'));
}

function showToast(msg, duration = 2200) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  setTimeout(() => el.classList.remove('show'), duration);
}

/* ── WebView 偵測 ──
   LINE 不再列入:改用 LIFF 之後,LINE 內建瀏覽器是我們的主場,
   在裡面反而會自動登入。叫使用者「改用 Safari 開啟」是反效果。 */
function isRestrictedWebView() {
  const ua = navigator.userAgent.toLowerCase();
  return /fbav|instagram|micromessenger/.test(ua);
}

function checkWebView() {
  if (isRestrictedWebView()) {
    const banner = document.getElementById('webview-banner');
    if (banner) banner.style.display = 'flex';
  }
}

/* ── 圖片 → base64 ── */
function fileToBase64(file) {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload  = () => res(r.result);
    r.onerror = rej;
    r.readAsDataURL(file);
  });
}

/* ── 下載報告為圖片 ── */
async function downloadReport() {
  const el = document.getElementById('report-content');
  if (!el || typeof html2canvas === 'undefined') {
    showToast('下載功能需要較新的瀏覽器');
    return;
  }
  showToast('正在產生報告圖片…');
  try {
    const canvas = await html2canvas(el, { backgroundColor: '#F7F2EA', scale: 2 });
    const dataUrl = canvas.toDataURL('image/png');
    // LINE 內建瀏覽器與手機 App 內網頁會忽略 <a download>:點了沒反應、檔案也沒存,
    // 卻照樣跳「已下載」。這些環境改成放大顯示圖片,讓使用者長按儲存。
    if (isInAppOrMobile()) { showReportImage(dataUrl); return; }
    const link = document.createElement('a');
    link.download = `健康報告_${formatDate()}.png`;
    link.href = dataUrl;
    link.click();
    showToast('報告已下載！');
  } catch(e) {
    showToast('下載失敗，請截圖儲存');
  }
}

function isInAppOrMobile() {
  if (window.liff?.isInClient?.()) return true;
  return /Line\/|FBAN|FBAV|Instagram|iPhone|iPad|Android/i.test(navigator.userAgent);
}

/* 全螢幕顯示報告圖片,長按即可存到相簿;點背景或「關閉」離開 */
function showReportImage(dataUrl) {
  document.getElementById('report-image-overlay')?.remove();
  const ov = document.createElement('div');
  ov.id = 'report-image-overlay';
  ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.85);' +
    'display:flex;flex-direction:column;align-items:center;padding:16px;overflow-y:auto;';
  const tip = document.createElement('div');
  tip.textContent = '長按圖片 →「儲存影像」即可存到相簿';
  tip.style.cssText = 'color:#fff;font-size:15px;margin:8px 0 12px;text-align:center;';
  const img = document.createElement('img');
  img.src = dataUrl;
  img.alt = '健康報告';
  img.style.cssText = 'max-width:100%;height:auto;border-radius:8px;' +
    '-webkit-touch-callout:default;user-select:auto;';
  const close = document.createElement('button');
  close.textContent = '關閉';
  close.style.cssText = 'margin:14px 0 8px;padding:10px 28px;border:0;border-radius:20px;' +
    'background:#fff;color:#333;font-size:15px;';
  close.onclick = () => ov.remove();
  ov.onclick = (e) => { if (e.target === ov) ov.remove(); };
  ov.append(tip, img, close);
  document.body.appendChild(ov);
}

/* ── 幣數格線位置（10 顆/排，由左上往右下，100枚全部裝進 220×220） ── */
function coinPosition(index) {
  const col = index % 10;
  const row = Math.floor(index / 10);
  const x   = 5 + col * 21;   // 10列 × 21px = 210px ≤ 220
  const y   = 5 + row * 21;   // 10排 × 21px = 210px ≤ 220
  return { x, y };
}
