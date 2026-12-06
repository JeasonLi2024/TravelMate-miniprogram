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

/** 我的未揭晓盲盒记录（ai.myBlindboxes 列表项） */
export interface BlindboxRecord {
  _id: string;
  constraints: BlindboxConstraints;
  candidateCount: number;
  createdAt: string;
}
