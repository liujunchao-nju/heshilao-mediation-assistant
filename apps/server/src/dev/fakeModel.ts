/**
 * 假模型（B2 专用）：确定性脚本，不联网、不调用任何真实模型。
 *
 * 行为约定：
 *  1. 首轮：陈述里没有金额且还有轮次 → 返回 clarify，问两个问题
 *  2. 拿到补答后：先请求一次 search_knowledge，再根据工具结果成文
 *  3. 陈述明显与纠纷无关（例如问天气）→ 返回 limited / out_of_scope
 *
 * 它的输出**不代表业务标准**：追问数量、追问条件、urgent 判定都要由法学院队友
 * 在正式规则里定（见需求基线第四节）。这里只保证状态机与字段形状可验收。
 */

import type { ModelPort, DecideInput, Material } from '../ports.js';
import type { ModelDecision, Question } from '../types/api.js';

const OUT_OF_SCOPE = ['天气', '股票', '写代码', '翻译', '笑话'];

function looksOutOfScope(narrative: string): boolean {
  return OUT_OF_SCOPE.some((k) => narrative.includes(k));
}

function hasAmount(narrative: string): boolean {
  return /[0-9０-９一二三四五六七八九十百千万]+\s*(元|块|万|千)/.test(narrative);
}

export function createFakeModel(): ModelPort {
  return {
    async decide(input: DecideInput): Promise<ModelDecision> {
      const { narrative, answers, round, maxQuestions, maxRounds, materials } = input;

      if (looksOutOfScope(narrative)) {
        return {
          action: 'finish',
          matchedRuleIds: [],
          status: 'limited',
          limitedReason: 'out_of_scope',
          report: {
            summary: '该陈述看起来不属于基层民间纠纷，无法提供调解参考。',
            issues: [],
            options: [],
            talkingPoints: [],
            agreementDraft: null,
            importantUnknowns: [],
            notices: [
              {
                level: 'important',
                text: '本系统只处理人民调解范围内的民间纠纷；其他事项请转介相应机构。',
                citationIds: [],
              },
            ],
            citations: [],
          },
        };
      }

      if (answers.length === 0 && round < maxRounds && maxQuestions > 0 && !hasAmount(narrative)) {
        const asked = Math.max(1, Math.min(maxQuestions, 2));
        const pool = [
          {
            id: 'q-amount',
            text: '争议金额大约是多少？',
            reason: '金额决定适用哪一档方案，也影响协议里怎么写履行期限。',
          },
          {
            id: 'q-time',
            text: '这件事大概是什么时候发生的？',
            reason: '时间影响是否已过时效，以及取证还来不来得及。',
          },
        ];
        const picked = pool.slice(0, asked) as [Question, ...Question[]];
        return {
          action: 'clarify',
          matchedRuleIds: [],
          caseSummary: '当事人陈述了一起相邻关系纠纷，暂未说明金额与发生时间。',
          questions: picked,
        };
      }

      if (materials.length === 0) {
        return {
          action: 'tools',
          matchedRuleIds: [],
          requests: [
            {
              name: 'search_knowledge',
              arguments: { query: '相邻关系 漏水 赔偿', kinds: ['law', 'case'] },
            },
          ],
        };
      }

      const citationIds = materials.slice(0, 3).map((m: Material) => m.id);
      return {
        action: 'finish',
        matchedRuleIds: [],
        status: 'completed',
        report: {
          summary: '当事人陈述了一起相邻关系纠纷，核心是渗漏责任与维修赔偿。',
          issues: [
            {
              title: '渗漏源头与责任归属',
              analysis: '需先查明渗漏成因，再判断由谁承担维修与赔偿责任。',
              citationIds: citationIds.slice(0, 1),
            },
          ],
          options: [
            {
              title: '快速和解',
              content: '由责任方限期完成维修并支付已发生的修复费用。',
              conditions: '责任清楚、金额不大、双方仍有协商意愿。',
              citationIds: citationIds.slice(0, 2),
            },
          ],
          talkingPoints: [
            '先把事实说清楚：什么时候发现、当时怎么处理的、有没有留证据。',
            '把责任和赔偿分开谈，先定责任再谈钱，避免一上来就抬价。',
          ],
          agreementDraft:
            '人民调解协议书（草案）\n甲方：【待填：姓名】\n乙方：【待填：姓名】\n一、甲方于【待填：日期】前完成【待填：维修事项】。\n二、甲方于【待填：日期】前支付乙方【待填：金额】元。\n三、本协议自双方签字之日起生效。',
          importantUnknowns: [
            { item: '渗漏成因', whyItMatters: '决定由谁承担维修责任', howToObtain: '现场勘验并由物业或第三方出具书面结论' },
            { item: '是否存在物业管理责任', whyItMatters: '决定是否追加物业为责任方', howToObtain: '调取物业服务合同与报修记录' },
          ],
          notices: [
            {
              level: 'info',
              text: '【开发模拟】本报告由假模型生成，仅用于打通接口，不构成任何法律意见。',
              citationIds: [],
            },
          ],
          citations: citationIds.map((id) => ({ id })),
        },
      };
    },
  };
}
