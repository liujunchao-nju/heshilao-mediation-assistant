/**
 * B6：正式发布包的运行时载入。
 *
 * 这是代码里**唯一**把 ReleaseBundle.reviewed 置为 true 的入口，
 * 且必须同时满足：current.json 指向的版本存在、release.json 内容指纹与
 * manifest 一致、受控审核记录（含人工确认短语）的指纹与 manifest 一致、
 * 文档通过 release.schema.json 结构校验、缺项清单指纹一致。
 * 任一环节失败即抛错，由调用方按 503 处理。
 *
 * 审核记录只含审核人代号、日期、指纹与计数，不含案情、正文或密钥。
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { loadReleaseDocument, type ReleaseBundle } from './release.js';
import {
  CONFIRM_PHRASE, SCHEMA_VERSION, fingerprintOf, gapListHash,
  type ApprovalRecord, type Manifest, type SignedGapList,
} from './releaseTools.js';

export class ReleaseIntegrityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ReleaseIntegrityError';
  }
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

export interface ApprovedReleaseInfo {
  releaseId: string;
  fingerprint: string;
  reviewer: string;
  reviewedOn: string;
  gaps: number;
}

export function loadApprovedRelease(releasesDir: string): { bundle: ReleaseBundle; info: ApprovedReleaseInfo } {
  const currentFile = path.join(releasesDir, 'current.json');
  if (!existsSync(currentFile)) {
    throw new ReleaseIntegrityError('未配置正式发布包：缺少 current.json');
  }
  const current = readJson<{ schemaVersion?: string; releaseId?: string }>(currentFile);
  if (current.schemaVersion !== SCHEMA_VERSION || !current.releaseId) {
    throw new ReleaseIntegrityError('current.json 版本或 releaseId 不合法');
  }
  const releaseId = current.releaseId;
  const dir = path.join(releasesDir, releaseId);
  const manifestFile = path.join(dir, 'manifest.json');
  const releaseFile = path.join(dir, 'release.json');
  const approvalFile = path.join(dir, 'approval.json');
  if (![manifestFile, releaseFile, approvalFile].every(existsSync)) {
    throw new ReleaseIntegrityError(`发布包 ${releaseId} 缺少 manifest / release / approval 文件`);
  }

  const manifest = readJson<Manifest>(manifestFile);
  const doc = readJson<{ schemaVersion: string; releaseId: string; knowledge: unknown[]; rules: unknown[] }>(releaseFile);
  const approval = readJson<ApprovalRecord>(approvalFile);

  if (manifest.schemaVersion !== SCHEMA_VERSION || manifest.releaseId !== releaseId) {
    throw new ReleaseIntegrityError('manifest 版本或 releaseId 与 current 不一致');
  }
  if (doc.releaseId !== releaseId) {
    throw new ReleaseIntegrityError('release.json 的 releaseId 与 current 不一致');
  }
  const actual = fingerprintOf(doc);
  if (actual !== manifest.fingerprint) {
    throw new ReleaseIntegrityError('release.json 内容指纹与 manifest 不一致，可能已被改动');
  }
  if (approval.releaseId !== releaseId || approval.fingerprint !== manifest.fingerprint) {
    throw new ReleaseIntegrityError('受控审核记录与发布包指纹不一致');
  }
  if (approval.confirmedPhrase !== CONFIRM_PHRASE || !approval.reviewer?.trim()) {
    throw new ReleaseIntegrityError('受控审核记录缺少人工确认短语或审核人');
  }

  const gapFile = path.join(dir, 'gaps.json');
  let gapCount = 0;
  if (existsSync(gapFile)) {
    const gapList = readJson<SignedGapList>(gapFile);
    if (manifest.gapListHash !== gapListHash(gapList) || approval.gapListHash !== manifest.gapListHash) {
      throw new ReleaseIntegrityError('缺项清单指纹与 manifest／审核记录不一致');
    }
    gapCount = gapList.entries?.length ?? 0;
  } else if (manifest.gapListHash || approval.gapListHash) {
    throw new ReleaseIntegrityError('审核记录声明了缺项清单，但发布包中缺少 gaps.json');
  }

  // 结构校验：通过后才有条件把 reviewed 置为 true
  const base = loadReleaseDocument(doc);
  const bundle: ReleaseBundle = {
    ...base,
    reviewed: true,
    developmentOnly: false,
    readiness: [
      `受控审核记录：${approval.reviewer} / ${approval.reviewedOn}`,
      `内容指纹：${actual}`,
      `发布时跳过缺项条目 ${gapCount} 条（人工签署清单）`,
      '正式发布包：资料与规则均来自已审核维护表，不含开发模拟条目',
    ],
  };
  return {
    bundle,
    info: {
      releaseId,
      fingerprint: actual,
      reviewer: approval.reviewer,
      reviewedOn: approval.reviewedOn,
      gaps: gapCount,
    },
  };
}
