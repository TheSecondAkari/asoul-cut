/** 原生字幕默认选择适配；只投影身份，不提交签名 URL。 */
import { call } from '../../platform/tauri/ipc';
import type { BilibiliSubtitle } from '../bilibili/bilibili';
import type { SubtitleLanguagePref } from '../settings/settings';
export type CompanionSubtitleCandidate = Pick<BilibiliSubtitle, 'id' | 'language' | 'label' | 'sourceKind'>;
export async function pickCompanionSubtitle<T extends CompanionSubtitleCandidate>(
  subtitles: T[], pref: SubtitleLanguagePref
): Promise<T | undefined> {
  const id = await call<string | null>('pick_companion_subtitle', {
    subtitles: subtitles.map(({ id, language, sourceKind }) => ({ id, language, sourceKind })),
    preference: pref,
  });
  return subtitles.find((s) => s.id === id);
}
export function findSubtitleById<T extends { id: string }>(subtitles: T[], id: string): T | undefined {
  return subtitles.find((s) => s.id === id.trim());
}
