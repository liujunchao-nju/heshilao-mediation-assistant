/**
 * 本文件由 apps/server/scripts/gen-types.mjs 从 contracts/v1/api.schema.json 生成。
 * 不要手改：改字段请改 Schema，然后运行 npm run gen:types。
 */

/**
 * 同步返回的成功响应。按 status 分四种形态，前端据此决定展示哪种界面。
 */
export type Response =
  | {
      /**
       * 契约版本，当前固定为 "1.0"。前端据此判断是否兼容。
       */
      schemaVersion: '1.0';
      /**
       * 本次分析的临时任务编号，同时是免登录访问凭据。只放内存，不要写进 URL 或日志。
       */
      taskId: string;
      /**
       * 任务过期时间。过期或服务重启后返回 410，前端应清除当前任务并让用户重新开始。
       */
      expiresAt: string;
      /**
       * 系统对案情的概括，用于让用户确认理解是否准确。
       */
      caseSummary: string;
      /**
       * 四种业务状态之一，决定前端展示哪种界面：needs_clarification / completed / risk_priority / limited。
       */
      status: 'needs_clarification';
      /**
       * 本轮要问的问题，至少一条。仅 status=needs_clarification 出现。
       *
       * @minItems 1
       */
      questions: [Question, ...Question[]];
      /**
       * 本次任务使用的资料与规则发布版本。任务开始后固定，中途不切版本。
       */
      releaseId: string;
      /**
       * 本轮补问标识，提交回答时原样带回。仅 status=needs_clarification 出现。
       */
      clarificationId: string;
      /**
       * development 表示使用模拟模型或模拟资料，页面必须持续显示开发提示；production 为正式服务。
       */
      mode: 'development' | 'production';
    }
  | {
      /**
       * 契约版本，当前固定为 "1.0"。前端据此判断是否兼容。
       */
      schemaVersion: '1.0';
      /**
       * 本次分析的临时任务编号，同时是免登录访问凭据。只放内存，不要写进 URL 或日志。
       */
      taskId: string;
      /**
       * 任务过期时间。过期或服务重启后返回 410，前端应清除当前任务并让用户重新开始。
       */
      expiresAt: string;
      /**
       * 系统对案情的概括，用于让用户确认理解是否准确。
       */
      caseSummary: string;
      /**
       * 四种业务状态之一，决定前端展示哪种界面：needs_clarification / completed / risk_priority / limited。
       */
      status: 'completed';
      report: Report;
      /**
       * 本次任务使用的资料与规则发布版本。任务开始后固定，中途不切版本。
       */
      releaseId: string;
      /**
       * development 表示使用模拟模型或模拟资料，页面必须持续显示开发提示；production 为正式服务。
       */
      mode: 'development' | 'production';
    }
  | {
      /**
       * 契约版本，当前固定为 "1.0"。前端据此判断是否兼容。
       */
      schemaVersion: '1.0';
      /**
       * 本次分析的临时任务编号，同时是免登录访问凭据。只放内存，不要写进 URL 或日志。
       */
      taskId: string;
      /**
       * 任务过期时间。过期或服务重启后返回 410，前端应清除当前任务并让用户重新开始。
       */
      expiresAt: string;
      /**
       * 系统对案情的概括，用于让用户确认理解是否准确。
       */
      caseSummary: string;
      /**
       * 四种业务状态之一，决定前端展示哪种界面：needs_clarification / completed / risk_priority / limited。
       */
      status: 'risk_priority';
      /**
       * 结构化报告。completed / risk_priority / limited 时出现；数组字段不保证都有内容。
       */
      report: Report1 & {
        options?: {
          [k: string]: unknown | undefined;
        };
        agreementDraft?: null;
        notices?: {
          [k: string]: unknown | undefined;
        };
      };
      /**
       * 本次任务使用的资料与规则发布版本。任务开始后固定，中途不切版本。
       */
      releaseId: string;
      /**
       * development 表示使用模拟模型或模拟资料，页面必须持续显示开发提示；production 为正式服务。
       */
      mode: 'development' | 'production';
    }
  | {
      /**
       * 契约版本，当前固定为 "1.0"。前端据此判断是否兼容。
       */
      schemaVersion: '1.0';
      /**
       * 本次分析的临时任务编号，同时是免登录访问凭据。只放内存，不要写进 URL 或日志。
       */
      taskId: string;
      /**
       * 任务过期时间。过期或服务重启后返回 410，前端应清除当前任务并让用户重新开始。
       */
      expiresAt: string;
      /**
       * 系统对案情的概括，用于让用户确认理解是否准确。
       */
      caseSummary: string;
      /**
       * 四种业务状态之一，决定前端展示哪种界面：needs_clarification / completed / risk_priority / limited。
       */
      status: 'limited';
      report: Report2;
      /**
       * 本次任务使用的资料与规则发布版本。任务开始后固定，中途不切版本。
       */
      releaseId: string;
      /**
       * 受限原因：insufficient_information 事实不足 / insufficient_sources 依据不足 / out_of_scope 超出范围 / stopped_by_rule 被规则停止。
       */
      limitedReason: 'insufficient_information' | 'insufficient_sources' | 'out_of_scope' | 'stopped_by_rule';
      /**
       * development 表示使用模拟模型或模拟资料，页面必须持续显示开发提示；production 为正式服务。
       */
      mode: 'development' | 'production';
    };
/**
 * 一条依据。由后端从本任务实际取得的材料补齐，模型只提供编号。
 */
export type Citation = {
  /**
   * 引用编号。报告正文通过 citationIds 指向它。
   */
  id: string;
  /**
   * 依据类型：law 法条 / case 案例 / guidance 调解指引 / template 文书模板 / web 网页（仅 B5 启用后出现）。
   */
  kind: 'law' | 'case' | 'guidance' | 'template' | 'web';
  /**
   * 依据标题，如「民法典 第二百八十八条」或案例名称。
   */
  title: string;
  /**
   * 定位串：法条为条号，案例为案号或入库编号，网页为小节标题。
   */
  locator: string;
  /**
   * 网页依据的原始地址。仅 kind=web 出现，必须是实际取得并核对过的页面。
   */
  url?: string;
  /**
   * 报告里展示的短引用片段，可裁剪。
   */
  excerpt: string;
  /**
   * 完整可展示正文，供「查看原文」展开；不得被摘要覆盖，也不得丢尾句。
   */
  sourceText?: string;
  /**
   * 该依据的附加信息。字段见下，前端按需展示，不要求全部出现。
   */
  metadata?: {
    /**
     * 法条效力状态：current 现行有效 / not_yet_effective 尚未生效 / repealed 已废止 / unknown 未核实。
     */
    effectStatus?: 'current' | 'not_yet_effective' | 'repealed' | 'unknown';
    /**
     * 施行日期。
     */
    effectiveFrom?: string;
    /**
     * 失效日期。现行有效的条文不填。
     */
    effectiveUntil?: string;
    /**
     * 适用地域，如「全国」或具体省份。
     */
    jurisdiction?: string;
    /**
     * 发布或入库日期。
     */
    publishedOn?: string;
    /**
     * 来源类型：official 官方发布（法院或政府网站原文）/ team_compiled 团队整理（自行采集或迁移的资料）。此处填类型，不填库名。
     */
    origin?: 'official' | 'team_compiled';
    /**
     * 原始案号。与内部编号分开保存；缺失就留空，不编造。
     */
    originalCaseNo?: string;
    /**
     * 原发布编号，如案例库入库编号。
     */
    originalRecordId?: string;
    /**
     * 网页依据的取得时间。仅 kind=web 时出现。
     */
    retrievedAt?: string;
    /**
     * 案例性质：judgment 裁判文书／typical 典型案例／guiding 指导性案例／mediation 调解案例。缺失时省略，不推测。
     */
    caseKind?: 'judgment' | 'typical' | 'guiding' | 'mediation';
    /**
     * 适用前提说明。说明该资料在什么条件下可参考，不拼进来源正文。
     */
    applicabilityNote?: string;
    /**
     * 该指引或模板适用的纠纷范围。仅 guidance／template 使用。
     */
    appliesTo?: string;
    /**
     * 关联资料的内部 ID 列表。只是关联，后台须实际取到并登记为本任务材料后才可引用。
     */
    basisIds?: string[];
    /**
     * 模板填写限制与留白说明，提醒调解员据实填写，不预先替当事人作意思表示。
     */
    fillNotes?: string;
  };
};
/**
 * 模型每一步的决策。后端校验后执行，不直接透传给前端。
 */
export type ModelDecision =
  | {
      /**
       * 模型的下一步动作：clarify 需要补问 / tools 先查资料 / finish 可以成文。
       */
      action: 'clarify';
      /**
       * 模型认为命中的业务规则编号。后端按当前发布包解析，不信任模型自报已审核；未知编号拒绝。
       */
      matchedRuleIds: string[];
      /**
       * 模型对案情的概括。
       */
      caseSummary: string;
      /**
       * 需要向用户补问的问题。仅 action=clarify 时出现。
       *
       * @minItems 1
       */
      questions: [Question, ...Question[]];
    }
  | {
      /**
       * 模型的下一步动作：clarify 需要补问 / tools 先查资料 / finish 可以成文。
       */
      action: 'tools';
      /**
       * 模型认为命中的业务规则编号。后端按当前发布包解析，不信任模型自报已审核；未知编号拒绝。
       */
      matchedRuleIds: string[];
      /**
       * 要调用的工具及参数。仅 action=tools 时出现，且只能从白名单里选。
       *
       * @minItems 1
       */
      requests: [
        (
          | {
              name: 'search_knowledge';
              arguments: KnowledgeQuery;
            }
          | {
              name: 'search_official_sources';
              arguments: WebQuery;
            }
        ),
        ...(
          | {
              name: 'search_knowledge';
              arguments: KnowledgeQuery;
            }
          | {
              name: 'search_official_sources';
              arguments: WebQuery;
            }
        )[]
      ];
    }
  | {
      /**
       * 模型的下一步动作：clarify 需要补问 / tools 先查资料 / finish 可以成文。
       */
      action: 'finish';
      /**
       * 模型认为命中的业务规则编号。后端按当前发布包解析，不信任模型自报已审核；未知编号拒绝。
       */
      matchedRuleIds: string[];
      /**
       * 拟返回的业务状态。仅 action=finish 时出现。
       */
      status: 'completed' | 'risk_priority' | 'limited';
      report: ModelReport;
      /**
       * 受限原因。status=limited 时必填。
       */
      limitedReason?: 'insufficient_information' | 'insufficient_sources' | 'out_of_scope' | 'stopped_by_rule';
    };
export type TalkingPoint =
  | string
  | {
      text: string;
      citationIds?: string[];
    };

export interface ApiV1 {
  CreateRequest?: CreateRequest;
  AnswerRequest?: AnswerRequest;
  Response?: Response;
  Error?: Error;
  ModelDecision?: ModelDecision;
  Report?: Report1;
  Question?: Question;
  Citation?: Citation;
  ModelReport?: ModelReport1;
  TalkingPoint?: TalkingPoint;
  AgreementDraftObj?: AgreementDraftObj;
}
/**
 * 创建一次分析任务的请求体。只传当事人陈述，不要传轮次、预算或审核状态，那些由服务端保存。
 */
export interface CreateRequest {
  /**
   * 当事人陈述，用口语描述纠纷经过。不需要法言法语；trim 后为空视为无效请求（400）。
   */
  narrative: string;
}
/**
 * 提交某一轮补问回答的请求体。
 */
export interface AnswerRequest {
  /**
   * 按问题 ID 提交的回答数组。answers=[] 表示跳过本轮全部问题；本轮未填写的问题一律记为未知。
   *
   * @maxItems 20
   */
  answers:
    | []
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ]
    | [
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        },
        {
          /**
           * 要回答的问题 ID，必须属于当前任务的当前轮。未知、重复或跨轮 ID 返回 400。
           */
          questionId: string;
          /**
           * 回答内容，最多 4000 字。null 表示当事人不知道；空白字符串按未知处理。不得替当事人填写事实。
           */
          answer: string | null;
        }
      ];
  /**
   * 当前这轮补问的标识，由服务端在上一次响应中给出。每轮新建、全任务不复用；换了轮次仍用旧值返回 409。
   */
  clarificationId: string;
}
/**
 * 一条补问。
 */
export interface Question {
  /**
   * 问题编号，本轮内唯一。前端提交回答时用它对应。
   */
  id: string;
  /**
   * 问题正文，用当事人听得懂的话提问，不用法条术语。
   */
  text: string;
  /**
   * 为什么要问这一句，即这个信息会影响哪个结论。前端要和问题一起显示。
   */
  reason: string;
}
/**
 * 结构化报告。completed / risk_priority / limited 时出现；数组字段不保证都有内容。
 */
export interface Report {
  /**
   * 一句话案情摘要，给用户确认系统理解得对不对。
   */
  summary: string;
  /**
   * 争议焦点列表，每项含标题、分析和引用的依据。
   */
  issues: {
    /**
     * 争点标题，一句话。
     */
    title: string;
    /**
     * 对该争点的分析：适用哪条依据、结论是什么。
     */
    analysis: string;
    /**
     * 本争点引用的依据编号，指向 report.citations。
     */
    citationIds: string[];
  }[];
  /**
   * 调解方案列表，通常一到三档；不强行凑满三档。
   */
  options: {
    /**
     * 方案名称，如「快速和解」「折中履行」「转介」。
     */
    title: string;
    /**
     * 方案的具体做法与履行安排。
     */
    content: string;
    /**
     * 适用该方案的前提。不满足就不该推荐这一档。
     */
    conditions: string;
    /**
     * 本方案引用的依据编号。
     */
    citationIds: string[];
  }[];
  /**
   * 可以直接照着说的话术，逐条一句。
   */
  talkingPoints: string[];
  /**
   * 调解协议草案纯文本。未确认的要素写成【待填：事项】，不猜测；风险优先或规则停止时为 null。
   */
  agreementDraft: string | null;
  /**
   * 仍然缺、且会影响结论的信息，提醒调解员先核实。
   */
  importantUnknowns: string[];
  /**
   * 提示与风险，按 level 区分严重程度。
   */
  notices: {
    /**
     * 提示级别：info 一般提示 / important 需注意 / urgent 必须处理。
     */
    level: 'info' | 'important' | 'urgent';
    /**
     * 提示正文。urgent 用于人身暴力、遗弃虐待、未成年人受侵害、自伤、群体性等情形。
     */
    text: string;
    /**
     * 该提示的依据编号。urgent 可能为空，但必须给出转介要求。
     */
    citationIds: string[];
  }[];
  /**
   * 本报告用到的全部依据。正文通过 citationIds 指向这里。
   */
  citations: Citation[];
}
/**
 * 结构化报告。前端只负责排版，不在浏览器重新检索或补充法律意见。
 */
export interface Report1 {
  /**
   * 一句话案情摘要，给用户确认系统理解得对不对。
   */
  summary: string;
  /**
   * 争议焦点列表，每项含标题、分析和引用的依据。
   */
  issues: {
    /**
     * 争点标题，一句话。
     */
    title: string;
    /**
     * 对该争点的分析：适用哪条依据、结论是什么。
     */
    analysis: string;
    /**
     * 本争点引用的依据编号，指向 report.citations。
     */
    citationIds: string[];
  }[];
  /**
   * 调解方案列表，通常一到三档；不强行凑满三档。
   */
  options: {
    /**
     * 方案名称，如「快速和解」「折中履行」「转介」。
     */
    title: string;
    /**
     * 方案的具体做法与履行安排。
     */
    content: string;
    /**
     * 适用该方案的前提。不满足就不该推荐这一档。
     */
    conditions: string;
    /**
     * 本方案引用的依据编号。
     */
    citationIds: string[];
  }[];
  /**
   * 可以直接照着说的话术，逐条一句。
   */
  talkingPoints: string[];
  /**
   * 调解协议草案纯文本。未确认的要素写成【待填：事项】，不猜测；风险优先或规则停止时为 null。
   */
  agreementDraft: string | null;
  /**
   * 仍然缺、且会影响结论的信息，提醒调解员先核实。
   */
  importantUnknowns: string[];
  /**
   * 提示与风险，按 level 区分严重程度。
   */
  notices: {
    /**
     * 提示级别：info 一般提示 / important 需注意 / urgent 必须处理。
     */
    level: 'info' | 'important' | 'urgent';
    /**
     * 提示正文。urgent 用于人身暴力、遗弃虐待、未成年人受侵害、自伤、群体性等情形。
     */
    text: string;
    /**
     * 该提示的依据编号。urgent 可能为空，但必须给出转介要求。
     */
    citationIds: string[];
  }[];
  /**
   * 本报告用到的全部依据。正文通过 citationIds 指向这里。
   */
  citations: Citation[];
}
/**
 * 结构化报告。前端只负责排版，不在浏览器重新检索或补充法律意见。
 */
export interface Report2 {
  /**
   * 一句话案情摘要，给用户确认系统理解得对不对。
   */
  summary: string;
  /**
   * 争议焦点列表，每项含标题、分析和引用的依据。
   */
  issues: {
    /**
     * 争点标题，一句话。
     */
    title: string;
    /**
     * 对该争点的分析：适用哪条依据、结论是什么。
     */
    analysis: string;
    /**
     * 本争点引用的依据编号，指向 report.citations。
     */
    citationIds: string[];
  }[];
  /**
   * 调解方案列表，通常一到三档；不强行凑满三档。
   */
  options: {
    /**
     * 方案名称，如「快速和解」「折中履行」「转介」。
     */
    title: string;
    /**
     * 方案的具体做法与履行安排。
     */
    content: string;
    /**
     * 适用该方案的前提。不满足就不该推荐这一档。
     */
    conditions: string;
    /**
     * 本方案引用的依据编号。
     */
    citationIds: string[];
  }[];
  /**
   * 可以直接照着说的话术，逐条一句。
   */
  talkingPoints: string[];
  /**
   * 调解协议草案纯文本。未确认的要素写成【待填：事项】，不猜测；风险优先或规则停止时为 null。
   */
  agreementDraft: string | null;
  /**
   * 仍然缺、且会影响结论的信息，提醒调解员先核实。
   */
  importantUnknowns: string[];
  /**
   * 提示与风险，按 level 区分严重程度。
   */
  notices: {
    /**
     * 提示级别：info 一般提示 / important 需注意 / urgent 必须处理。
     */
    level: 'info' | 'important' | 'urgent';
    /**
     * 提示正文。urgent 用于人身暴力、遗弃虐待、未成年人受侵害、自伤、群体性等情形。
     */
    text: string;
    /**
     * 该提示的依据编号。urgent 可能为空，但必须给出转介要求。
     */
    citationIds: string[];
  }[];
  /**
   * 本报告用到的全部依据。正文通过 citationIds 指向这里。
   */
  citations: Citation[];
}
/**
 * 失败响应。直接返回本对象，不再套一层 error 外壳。
 */
export interface Error {
  /**
   * 机器可读的错误码，与 http.json 里的 HTTP 状态一一对应。
   */
  code:
    | 'INVALID_REQUEST'
    | 'TASK_EXPIRED'
    | 'MODEL_UNAVAILABLE'
    | 'RATE_LIMITED'
    | 'SERVICE_UNAVAILABLE'
    | 'TASK_CONFLICT'
    | 'REQUEST_TOO_LARGE';
  /**
   * 给用户看的中文提示。必须脱敏，不含堆栈、上游原始响应或密钥。
   */
  message: string;
  /**
   * 是否可重试。为 true 时前端仍须等用户主动点击重试，不自动重发。
   */
  retryable: boolean;
}
export interface KnowledgeQuery {
  query: string;
  /**
   * @minItems 1
   */
  kinds: ['law' | 'case' | 'guidance' | 'template', ...('law' | 'case' | 'guidance' | 'template')[]];
}
export interface WebQuery {
  query: string;
}
/**
 * 拟生成的报告。仅 action=finish 时出现。模型只给引用 ID，出处由后端补齐。
 */
export interface ModelReport {
  summary: string;
  issues: {
    title: string;
    analysis: string;
    citationIds: string[];
  }[];
  options: {
    title: string;
    content: string;
    conditions: string;
    citationIds: string[];
  }[];
  talkingPoints: TalkingPoint[];
  agreementDraft: string | null | AgreementDraftObj;
  importantUnknowns: string[];
  notices: {
    level: 'info' | 'important' | 'urgent';
    text: string;
    citationIds: string[];
  }[];
  citations: {
    id: string;
  }[];
}
export interface AgreementDraftObj {
  text: string;
  citationIds?: string[];
}
/**
 * 模型产出的报告草稿。与 Report 同名同结构，但 citations 只含编号，出处由后端补齐。
 */
export interface ModelReport1 {
  summary: string;
  issues: {
    title: string;
    analysis: string;
    citationIds: string[];
  }[];
  options: {
    title: string;
    content: string;
    conditions: string;
    citationIds: string[];
  }[];
  talkingPoints: TalkingPoint[];
  agreementDraft: string | null | AgreementDraftObj;
  importantUnknowns: string[];
  notices: {
    level: 'info' | 'important' | 'urgent';
    text: string;
    citationIds: string[];
  }[];
  citations: {
    id: string;
  }[];
}
