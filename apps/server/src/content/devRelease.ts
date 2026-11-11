/**
 * 开发用资料包（mode=development）。
 *
 * 硬约束：这里的条文、案例、规则**全部是占位样本**，标题与正文都带「开发模拟」字样。
 * 它们用于打通接口与状态机，不是任何真实法律依据。生产模式必须换成正式发布包，
 * 没有发布包就返回 503，绝不允许生产偷偷使用本文件。
 */

export interface LawEntry {
  id: string;
  name: string;
  article: string;
  sourceText: string;
  effectStatus: 'current' | 'not_yet_effective' | 'repealed' | 'unknown';
}

export interface CaseEntry {
  id: string;
  title: string;
  locator: string;
  sourceText: string;
  excerpt: string;
}

export interface Release {
  releaseId: string;
  /** 是否已由法学院队友审核。开发包恒为 false。 */
  reviewed: boolean;
  laws: LawEntry[];
  cases: CaseEntry[];
}

export const DEV_RELEASE_ID = 'dev-release-b2-001';

export const DEV_RELEASE: Release = {
  releaseId: DEV_RELEASE_ID,
  reviewed: false,
  laws: [
    {
      id: 'DEV-LAW-1',
      name: '【开发模拟·非法条】示例法条',
      article: '第一条',
      sourceText: '这是 B2 用于打通接口的占位条文，不是任何真实法律文本，不得作为依据引用。',
      effectStatus: 'unknown',
    },
  ],
  cases: [
    {
      id: 'DEV-CASE-001',
      title: '【开发模拟·非真实案例】示例相邻关系纠纷',
      locator: 'DEV-CASE-001',
      sourceText: '这是 B2 用于打通接口的占位案例正文，不是来自任何案例库，不得作为类案引用。',
      excerpt: '占位案例：楼上漏水致楼下受损，双方就维修与赔偿达成和解。',
    },
  ],
};
