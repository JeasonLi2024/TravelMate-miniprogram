// ============================================
// 盲盒补全（R5-M2 §5.1）：记录续开与约束回填
// ============================================

/** 盲盒约束（reveal 返回体回填，揭晓页不依赖路由参数） */
export interface BlindboxConstraints {
  budget: string;
  days: number;
  season: string;
  departure?: string;
  excludes: string[];
}

/** 已揭晓盲盒结果摘要（仅 revealed=true 时下发，保持未开启盒子严格密封） */
export interface BlindboxChosenSummary {
  city: string;
  teaser: string;
  highlights: string[];
}

/** 我的盲盒记录（ai.myBlindboxes 列表项：待开启密封无 chosen，已揭晓含 chosen） */
export interface BlindboxRecord {
  _id: string;
  constraints: BlindboxConstraints;
  candidateCount: number;
  revealed: boolean;
  chosen?: BlindboxChosenSummary;
  createdAt: string;
}

/** ai.myBlindboxes 返回体（含今日剩余次数，区分「发现 → 抽新盲盒」与「我的 → 档案续开」） */
export interface MyBlindboxesResult {
  list: BlindboxRecord[];
  todayUsed: number;
  todayLimit: number;
  todayRemaining: number;
}
