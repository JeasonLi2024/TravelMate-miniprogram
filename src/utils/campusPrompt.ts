// ============================================
// 校园场景 AI 提示词构建（端侧 AI 与 H5 Mock 共享纯函数）
// ============================================

/** 校园上下文（端侧 AI prompt 与 H5 Mock 共用） */
export interface CampusPromptProfile {
  hasStudentId?: boolean;
  dormCurfew?: string;
  companion?: string;
  campusCity?: string;
}

export interface CampusPromptFlags {
  isStudentFriendly: boolean;
  curfew: string;
  isCampusGroup: boolean;
  companion?: string;
}

/** 统一解析校园提示词生效标志（端侧 LLM 与 H5 Mock 同口径） */
export function resolveCampusPromptFlags(
  budget: string,
  campusProfile?: CampusPromptProfile
): CampusPromptFlags {
  const isStudentFriendly =
    campusProfile?.hasStudentId === true ||
    budget === '极限特种兵' ||
    budget === '学生穷游';
  const curfew =
    campusProfile?.dormCurfew && campusProfile.dormCurfew !== 'none'
      ? String(campusProfile.dormCurfew).trim()
      : '';
  const companion = campusProfile?.companion;
  const isCampusGroup = companion === 'roommates' || companion === 'club';
  return { isStudentFriendly, curfew, isCampusGroup, companion };
}

/** 构造校园场景约束文本（学生证半价/青旅、宿舍门禁、室友/社团同行） */
export function buildCampusPromptNote(
  budget: string,
  campusProfile?: CampusPromptProfile
): string {
  const { isStudentFriendly, curfew, companion } = resolveCampusPromptFlags(budget, campusProfile);
  const notes: string[] = [];
  if (isStudentFriendly) {
    notes.push(
      '学生友好要求：景点优先标注学生证半价或免票政策，住宿优先青旅床位或高校周边平价民宿，餐食侧重高性价比本地小吃。'
    );
  }
  if (curfew) {
    notes.push(
      `宿舍门禁要求：晚间行程与返程需控制在 ${curfew} 门禁前结束，避免深夜远途折返。`
    );
  }
  if (companion === 'roommates') {
    notes.push('同行构成：室友/宿舍结伴（适合 AA 平摊与聚餐夜聊）。');
  } else if (companion === 'club') {
    notes.push('同行构成：社团/班级团建（适合破冰互动、团队合影与交通集中）。');
  }
  return notes.join('\n');
}
