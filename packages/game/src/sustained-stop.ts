// 込みを超えた月が続くと止まる前提（料金データの stopBeyond。Amplify Gen 3 の配信。D-256）の、月をまたぐ判定。
import type { PlatformPremise } from 'estimator';
import type { GameState } from './state.ts';

type History = readonly {
  premises: readonly Pick<PlatformPremise, 'id' | 'hit'>[];
}[];

/** 今月を入れて、その前提に当たった月が何か月続いているか。 */
export function hitStreak(history: History, id: string): number {
  let n = 1;
  for (let i = history.length - 1; i >= 0; i--, n++)
    if (!history[i]!.premises.some((q) => q.id === id && q.hit)) break;
  return n;
}

/** 当たった月が stopsAfterMonths か月続いた前提を、止まる前提（block）にする。それ以外はそのまま。 */
export function withSustainedStops<T extends { premises: PlatformPremise[] }>(
  state: Pick<GameState, 'history'>,
  r: T,
): T {
  const stops = (p: PlatformPremise) =>
    p.hit &&
    p.stopsAfterMonths !== undefined &&
    hitStreak(state.history, p.id) >= p.stopsAfterMonths;
  if (!r.premises.some(stops)) return r;
  return {
    ...r,
    premises: r.premises.map((p) =>
      stops(p) ? { ...p, effect: 'block' as const } : p,
    ),
  };
}

/** 続くと止まる前提に当たっているときの、月の報告の知らせ（何か月目か・止まるまで）。 */
export function sustainedNotes(
  state: Pick<GameState, 'history'>,
  premises: readonly PlatformPremise[],
): string[] {
  return premises.flatMap((p) => {
    if (!p.hit || p.stopsAfterMonths === undefined || p.effect === 'block')
      return [];
    const streak = hitStreak(state.history, p.id);
    return [
      `${p.stopLabel ?? '使用量'}がプランの枠を超えました（${streak} / ${p.stopsAfterMonths} か月目）。${p.stopsAfterMonths} か月続くと配信が止まります`,
    ];
  });
}
