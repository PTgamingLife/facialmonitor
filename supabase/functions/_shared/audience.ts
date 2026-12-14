/**
 * 群發分眾 —— 唯一一份。
 *
 * 管理中心會在送出前顯示「預計送達幾人」,那個數字必須跟真正送出時用的
 * 名單同一套算法算出來,否則畫面上寫 17、實際送 12,而且沒人會發現。
 */

import { select } from "./db.ts";

export type Audience = "all" | "bound" | "active_30d";

export const AUDIENCE_LABEL: Record<Audience, string> = {
  all: "全部好友",
  bound: "已綁定會員",
  active_30d: "近 30 天活躍",
};

export function isAudience(v: unknown): v is Audience {
  return v === "all" || v === "bound" || v === "active_30d";
}

function query(audience: Audience): string {
  // 一律只算有帳號的人(sb_user_id 有值)。超過使用人數上限的人拿不到帳號,
  // 不提供任何服務,群發也不送。現在帳號是加好友當下就建好,
  // 所以「全部好友」跟「已綁定會員」在上限之內是同一群人。
  let q = "select=line_user_id&unfollowed_at=is.null&sb_user_id=not.is.null";
  if (audience === "active_30d") {
    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    q += `&last_active_at=gte.${since}`;
  }
  return `${q}&limit=10000`;
}

/**
 * 依分眾條件取名單。
 *
 * audience=all 平常回空陣列 = 走 broadcast API(送給 OA 全部好友,不需要名單)。
 * 但只要有「超過使用人數上限、沒有帳號」的好友存在,broadcast 會連他們一起送到,
 * 這時改回傳有帳號的名單,由呼叫端改用 multicast。
 */
export async function audienceList(audience: Audience): Promise<string[]> {
  if (audience === "all" && !(await hasUnservedFriends())) return [];
  const rows = await select<{ line_user_id: string }>("line_users", query(audience));
  return rows.map((r) => r.line_user_id);
}

/** 有沒有還在追蹤、卻沒有帳號的好友(= 超過使用人數上限的人) */
async function hasUnservedFriends(): Promise<boolean> {
  const rows = await select<{ line_user_id: string }>(
    "line_users", "select=line_user_id&unfollowed_at=is.null&sb_user_id=is.null&limit=1");
  return rows.length > 0;
}

/** 預計送達人數。all 也要算得出來,畫面上要顯示。 */
export async function audienceCount(audience: Audience): Promise<number> {
  const rows = await select<{ line_user_id: string }>("line_users", query(audience));
  return rows.length;
}
