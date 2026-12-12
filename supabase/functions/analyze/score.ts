// 健康分數計算 — v5
//
// v5 改動:總分與各診小計改用換算曲線(toScore),不再是「平均 × 10」。
//   v4 上線後實測 5 次、75 個單項:分布 4–8,AI 一次都沒給過 9、10,
//   總分卡在 63–69。prompt 已明寫「描述正常就給 9」仍然不給,再改 prompt 效果不可預期。
//   所以單項分數照舊,只改「單項平均 → 0-100」的換算,目標是一般人落在 75 左右:
//     平均 ≤5 → 跟以前一樣 ×10(有明顯狀況的人不加分)
//     5→7 拉開(5=50、7=80),7→8 = 80→87,8→10 = 87→100
//   v4 那 5 筆套新曲線:63/67/68/68/69 → 70/76/77/77/78,平均 67 → 75.6。
//   ⚠️ 換算變了等於換尺,SCORE_VERSION 跳 5,migration 同步改 current_score_version()。
//
// 設計原則:
//   AI 只負責「看圖給每一項 1-10 分」,總分一律由這裡算。
//   (v1 是讓 AI 自己算平均再乘 10,同一份分項每次跑出來的 total 會漂,
//    而 total 會進 sb_analysis_records、月結 rpc_settle_score 也吃它,不能漂。)
//
// 三診加權:舌診 35% / 面診 35% / 眼診 30%
//   v4 以前是舌 40 / 面 35 / 眼 25,舌診權重最高 ——
//   理由是長庚舌診研究有實證的陽性預測值(舌淡→氣血虛 80.24%)。
//   實測下來這個理由站不住:舌象是三診裡最容易被判成失調的一項,
//   權重又最重,結果面診、眼診再好都被舌診拖回 6 字頭。
//   (2026-11-10 的 v3 實例:面 69、眼 68,舌 54 → 總分 63。)
//   舌診降到 35%,讓出的 5% 給眼診 ——
//   眼診在 v1 完全沒進分數、v2 才補進來,一直是被低估的一項;
//   給面診的話面診會變成權重最高,而面診沒有舌診那種實證基礎。
//   某一診整組缺漏時(舊報告、AI 漏欄位),權重按剩下的診重新正規化,不當 0 分算。
//
// v4 改動(兩件事,同一個版本號):
//   (a) prompt.ts 的評分梯度從 5 個區間拆成 10 個獨立定義 —— 細節見該檔檔頭。
//   (b) 三診權重從 舌40/面35/眼25 改成 舌35/面35/眼30。
//   ⚠️ 只改 BLOCK_WEIGHTS 裡的 tongue 是不夠的 ——
//      下面 computeScores 會把權重正規化(w / wsum),
//      只把 tongue 改成 0.35、其他不動的話三者加總是 0.95,
//      正規化後舌診會被推回 0.368,等於沒改到。三個數字必須自己加總為 1。
//
// v3 改動:計算方式一行都沒變,只有 SCORE_VERSION 從 2 跳到 3。
//   變的是 prompt.ts 的評分梯度 —— v2 的梯度把「基本健康」放在 7-9、
//   而 10 分要求「完全正常」,結果實測 525 個子分數裡
//   0/1/2/8/9/10 一次都沒出現過,94% 擠在 5、6、7。
//   刻度只用了中間一小段,再乘 10 就變成總分永遠落在 48-66。
//
//   ⚠️ 版本號一定要跳,改權重也算改尺。rpc_settle_score 只拿同版本的分數相減
//      (它的註解寫得很清楚:「不然是拿兩把尺相減」)。
//      不跳號的話,舊基準會對上新分數,有人憑空「進步」,獎勵誤發。

export const SCORE_VERSION = 5;

/** 單項平均(1-10)→ 分數(0-100)的換算節點,中間線性內插。見檔頭 v5。 */
const CURVE: Array<[number, number]> = [[1, 10], [5, 50], [7, 80], [8, 87], [10, 100]];

export function toScore(avg: number): number {
  const x = Math.min(10, Math.max(1, avg));
  for (let i = 1; i < CURVE.length; i++) {
    const [a, fa] = CURVE[i - 1];
    const [b, fb] = CURVE[i];
    if (x <= b) return Math.round(fa + (fb - fa) * (x - a) / (b - a));
  }
  return 100;
}

/** 分項定義:順序就是 AI 輸出陣列的順序,改動要同步改 prompt.ts */
export const FACE_ZONES = ["額頭", "鼻部", "左頰", "右頰", "眼周", "下巴"] as const;
export const TONGUE_ITEMS = ["舌色", "苔色", "苔厚薄", "舌形", "濕潤度"] as const;
export const EYE_ITEMS = ["白睛", "黑睛", "眼瞼眼周", "乾潤度"] as const;

/** 區內權重(各自加總為 1) */
const FACE_WEIGHTS = [0.15, 0.20, 0.20, 0.15, 0.15, 0.15]; // 鼻(脾胃)、左頰(肝膽)為主要臟腑指標
const TONGUE_WEIGHTS = [0.25, 0.20, 0.20, 0.20, 0.15]; // 舌色最具實證權重
const EYE_WEIGHTS = [0.30, 0.30, 0.20, 0.20]; // 白睛(肝膽濕熱)、黑睛(腎精)為主

/** 三診之間的權重 */
const BLOCK_WEIGHTS = { tongue: 0.35, face: 0.35, eye: 0.30 }; // 必須加總為 1,見檔頭 v4

export type Scores = {
  version: number;
  faceZone: Array<number | null>;
  tongue: Array<number | null>;
  eye: Array<number | null>;
  /** 各診小計,0-100,方便前端畫雷達圖 / 追蹤單項進步 */
  breakdown: { face: number | null; tongue: number | null; eye: number | null };
  /** 三診實際採用的權重(缺漏正規化後的結果) */
  weights: { face: number; tongue: number; eye: number };
  total: number;
  /** AI 自己算的總分,只留著比對用,不參與任何計算 */
  aiTotal?: number;
};

/**
 * 把 AI 給的一項分數收斂到 1-10;不是有效數字就回 null(視為缺漏)。
 * null / undefined / 空字串走 Number() 會變成 0 或 NaN,必須先擋掉 ——
 * 不然「AI 漏填」會被當成 1 分,平白扣掉使用者的分數。
 */
function clampItem(v: unknown): number | null {
  if (v === null || v === undefined || typeof v === "boolean") return null;
  if (typeof v === "string" && v.trim() === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(10, Math.max(1, n));
}

/**
 * 一個診的加權平均(1-10)。
 * 只有部分項目缺漏時,用有分數的項目重新正規化;整組缺漏回 null。
 * items 保留原本的長度與位置(缺的填 null),不然分項會對不上項目名稱。
 */
function blockAverage(
  raw: unknown,
  weights: number[],
): { avg: number | null; items: Array<number | null> } {
  const arr = Array.isArray(raw) ? raw : [];
  const items: Array<number | null> = [];
  let sum = 0;
  let wsum = 0;

  for (let i = 0; i < weights.length; i++) {
    const v = clampItem(arr[i]);
    items.push(v);
    if (v === null) continue;
    sum += v * weights[i];
    wsum += weights[i];
  }

  if (wsum === 0) return { avg: null, items: [] };
  return { avg: sum / wsum, items };
}

/**
 * 從 AI 報告算出健康分數,並把結果寫回 report.scores。
 * 三診全缺(不該發生)時回 null,交給呼叫端決定是否當成解析失敗。
 */
export function computeScores(report: Record<string, unknown>): Scores | null {
  const rawScores = (report?.scores ?? {}) as Record<string, unknown>;

  const face = blockAverage(rawScores.faceZone, FACE_WEIGHTS);
  const tongue = blockAverage(rawScores.tongue, TONGUE_WEIGHTS);
  const eye = blockAverage(rawScores.eye, EYE_WEIGHTS);

  // 缺漏的診不計權重,其餘按比例補回,避免「漏一診 = 直接扣分」
  const present: Array<[keyof typeof BLOCK_WEIGHTS, number]> = [];
  if (tongue.avg !== null) present.push(["tongue", BLOCK_WEIGHTS.tongue]);
  if (face.avg !== null) present.push(["face", BLOCK_WEIGHTS.face]);
  if (eye.avg !== null) present.push(["eye", BLOCK_WEIGHTS.eye]);
  if (present.length === 0) return null;

  const wsum = present.reduce((s, [, w]) => s + w, 0);
  const weights = { face: 0, tongue: 0, eye: 0 };
  let weighted = 0;
  for (const [key, w] of present) {
    const norm = w / wsum;
    weights[key] = Math.round(norm * 1000) / 1000;
    const avg = key === "tongue" ? tongue.avg! : key === "face" ? face.avg! : eye.avg!;
    weighted += avg * norm;
  }

  const to100 = (v: number | null) => (v === null ? null : toScore(v));
  const aiTotal = clampTotal(rawScores.total);

  return {
    version: SCORE_VERSION,
    faceZone: face.items,
    tongue: tongue.items,
    eye: eye.items,
    breakdown: { face: to100(face.avg), tongue: to100(tongue.avg), eye: to100(eye.avg) },
    weights,
    total: toScore(weighted),
    ...(aiTotal === null ? {} : { aiTotal }),
  };
}

function clampTotal(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(100, Math.max(0, Math.round(n)));
}
