// 事業者をまたぐ構成（D-52）: 許した組だけ選べる・アカウントの工数・請求が 2 つに分かれる・保存の再生。
import { describe, expect, it } from 'vitest';
import {
  accountAllowanceOf,
  accountUpkeepOf,
  addedAccounts,
  otherAccounts,
  applyAction,
  fixedImageFormat,
  checkAction,
  componentConflict,
  deliveredImageKB,
  settingNote,
  validSetupChoices,
  effortAvailable,
  componentEffortLabel,
  EFFORT,
  newGame,
  newSave,
  pageWeightOf,
  IMAGE_FORMAT_KB,
  playMonth,
  replaySave,
  setupSlots,
  STACKS,
  withTurn,
  ARTICLE_COMMUNITY,
  DEFAULT_START_DATE,
  type GameState,
} from './index.ts';

const CF_PAID = 1;
const VERCEL_PRO = 3;
const VPS = 4;
const AWS = STACKS.findIndex((s) => s.provider === 'aws');
const swap = (option: string) =>
  ({ type: 'component', slot: 'images', option }) as const;
const last = (s: GameState) => s.history[s.history.length - 1]!;
const costOf = (s: GameState, provider: string) =>
  last(s)
    .lines.filter((l) => l.provider === provider)
    .reduce((a, l) => a + l.amount, 0);
/** 「事業者 メーター」で明細を引く（行の名前は表示名なので、ID で引く。D-75）。 */
const line = (s: GameState, id: string) =>
  last(s).lines.find((l) => `${l.provider} ${l.meterId ?? ''}` === id)
    ?.amount ?? 0;

describe('許した組だけ選べる', () => {
  it('始める画面: Vercel の画像のスロットにだけ Cloudflare の部品が出る', () => {
    const images = (stack: number, fw: 'nextjs' | 'vite-spa' = 'nextjs') =>
      setupSlots(ARTICLE_COMMUNITY, stack, fw)
        .find((x) => x.slot === 'images')!
        .options.map((o) => `${o.platform}:${o.id}`);
    for (const fw of ['nextjs', 'vite-spa'] as const)
      expect(images(AWS, fw)).toEqual(
        expect.arrayContaining([
          'cloudflare:cf-images',
          'cloudflare:cf-resize',
        ]),
      );
    for (const fw of ['nextjs', 'vite-spa'] as const)
      expect(images(VERCEL_PRO, fw)).toEqual(
        expect.arrayContaining([
          'cloudflare:cf-images',
          'cloudflare:cf-resize',
        ]),
      );
    expect(images(CF_PAID).some((x) => x.includes('cf-'))).toBe(false);
    expect(images(VPS).some((x) => !x.startsWith('sakura:'))).toBe(false);
  });

  it('ゲーム中: Cloudflare の構成では選べない', () => {
    const s = playMonth(newGame(CF_PAID));
    expect(checkAction(s, swap('cf-images'))).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('アカウントの工数', () => {
  it('どの構成も既定の部品ではアカウントが増えない（Vercel の Supabase は構成の既定）', () => {
    for (const s of STACKS) {
      expect(addedAccounts(s.index)).toEqual([]);
      // 既定の部品の工数は月の工数に足す分と同じ（既定のままなら機能開発は基礎のまま。D-123）
      expect(accountUpkeepOf(s.index)).toBe(accountAllowanceOf(s.index));
    }
  });

  it('主のアカウント以外を 1 つにつき毎月 0.5 で数え、構成の既定の分を月の工数に足す（D-123）', () => {
    // 構成ごとの既定の部品での、主のアカウント以外と月の工数に足す分（フレームワークでは変わらない）
    const table = Object.fromEntries(
      STACKS.map((s) => [
        s.id,
        `${otherAccounts(s.index).join(',')}:${accountAllowanceOf(s.index)}`,
      ]),
    );
    expect(table).toEqual({
      'cloudflare-vinext-free': 'aws:0.5',
      'cloudflare-vinext-paid': ':0',
      'vercel-supabase-hobby': 'supabase,aws:1',
      'vercel-supabase-pro': 'supabase,aws:1',
      'sakura-vps-2gb': 'aws:0.5',
      'sakura-vps-4gb': 'aws:0.5',
      'aws-amplify': ':0',
      'aws-opennext': ':0',
      'netlify-supabase-free': 'supabase,aws:1',
      'netlify-supabase-personal': 'supabase,aws:1',
      'netlify-supabase-pro': 'supabase,aws:1',
      'gcp-cloud-run': 'aws:0.5',
      'aws-lambda-web': ':0',
      'amplify-gen3-basic': ':0',
      'amplify-gen3-pro': ':0',
      'amplify-gen3-pro-plus': ':0',
    });
    for (const s of STACKS)
      for (const f of ['vite-spa', 'astro', 'nextjs-export'] as const)
        expect(accountAllowanceOf(s.index, f)).toBe(
          accountAllowanceOf(s.index),
        );
    expect(addedAccounts(VERCEL_PRO, { images: 'cf-images' })).toEqual([
      'cloudflare',
    ]);
    expect(accountUpkeepOf(VERCEL_PRO, { images: 'cf-resize' })).toBe(
      3 * EFFORT.accountUpkeep,
    );
    // メールを SES → Resend に替えると AWS が要らなくなり、差し引き 0（D-52 では Resend の分だけ増えていた）
    expect(otherAccounts(VERCEL_PRO, { email: 'resend-free' })).toEqual([
      'supabase',
      'resend',
    ]);
    expect(accountUpkeepOf(VERCEL_PRO, { email: 'resend-free' })).toBe(
      accountAllowanceOf(VERCEL_PRO),
    );
    expect(addedAccounts(CF_PAID, { db: 'hyperdrive' })).toEqual(['supabase']);
    expect(addedAccounts(VPS, { frontCdn: 'static' })).toEqual(['cloudflare']);
    expect(addedAccounts(AWS, { images: 'cf-images' })).toEqual(['cloudflare']);
  });

  it('差すときは部品の工数に一度きりの 1 が足され、翌月から維持 0.5 が引かれる', () => {
    const s = playMonth(newGame(VERCEL_PRO));
    expect(checkAction(s, swap('cf-images'))).toEqual({
      ok: true,
      cost: EFFORT.component.images + EFFORT.accountSetup,
    });
    // 同じ事業者の部品は今までどおり
    expect(checkAction(s, swap('resize'))).toEqual({
      ok: true,
      cost: EFFORT.component.images,
    });
    expect(componentEffortLabel('images', s, 'cf-images')).toEqual([
      `工数 ${EFFORT.component.images + EFFORT.accountSetup}（他の事業者の設定 ${EFFORT.accountSetup} を含む）`,
      '来月から',
      `Cloudflare のアカウントが増える（毎月の維持 ${EFFORT.accountUpkeep}）`,
    ]);
    const swapped = playMonth(applyAction(s, swap('cf-images')));
    expect(last(swapped).effort.actions).toBe(
      EFFORT.component.images + EFFORT.accountSetup,
    );
    const next = playMonth(swapped);
    // Vercel Pro の既定の Supabase・AWS（1.0。月の工数に足してある。D-123）+ Cloudflare
    expect(last(next).effort.accounts).toBe(3 * EFFORT.accountUpkeep);
    expect(last(next).effort.total).toBe(
      ARTICLE_COMMUNITY.effort.perMonth + 2 * EFFORT.accountUpkeep,
    );
    expect(last(next).effort.feature).toBe(
      ARTICLE_COMMUNITY.effort.perMonth - EFFORT.accountUpkeep,
    );
    expect(last(playMonth(s)).effort.accounts).toBe(2 * EFFORT.accountUpkeep);
    expect(last(playMonth(s)).effort.feature).toBe(
      ARTICLE_COMMUNITY.effort.perMonth,
    );
  });

  it('プラン変更で既定の分が減るときも、変更後の余力で選べるかを確かめる（D-123・OCL-15C8F3A2）', () => {
    // Cloudflare Free + Resend: 管理 0.5 は Paid でも同じ、既定の分だけ 0.5 → 0 に減る
    const s = playMonth(
      newGame(0, 1, ARTICLE_COMMUNITY, DEFAULT_START_DATE, 'nextjs', {
        email: 'resend-free',
      }),
    );
    expect(accountAllowanceOf(0)).toBe(EFFORT.accountUpkeep);
    expect(accountAllowanceOf(CF_PAID)).toBe(0);
    const full = { ...s, plannedEffort: s.plannedEffort + effortAvailable(s) };
    expect(effortAvailable(full)).toBe(0);
    expect(
      checkAction(full, { type: 'plan', stackIndex: CF_PAID }),
    ).toMatchObject({ ok: false, reason: 'effort' });
    // 余力が 0.5 残っていれば選べる
    const room = { ...full, plannedEffort: full.plannedEffort - 0.5 };
    expect(checkAction(room, { type: 'plan', stackIndex: CF_PAID }).ok).toBe(
      true,
    );
  });

  it('メールを SES → Resend に替えると AWS が要らなくなり、機能開発は基礎のまま（D-123）', () => {
    const s = playMonth(newGame(VERCEL_PRO));
    expect(componentEffortLabel('email', s, 'resend-free')).toContain(
      `AWS のアカウントが要らなくなる（毎月の維持 −${EFFORT.accountUpkeep}）`,
    );
    const next = playMonth(
      playMonth(
        applyAction(s, {
          type: 'component',
          slot: 'email',
          option: 'resend-free',
        }),
      ),
    );
    expect(last(next).effort.accounts).toBe(2 * EFFORT.accountUpkeep);
    expect(last(next).effort.feature).toBe(ARTICLE_COMMUNITY.effort.perMonth);
  });

  it('始める画面で選んでも、毎月の維持は同じく引かれる', () => {
    const s = playMonth(
      newGame(VERCEL_PRO, 1, ARTICLE_COMMUNITY, DEFAULT_START_DATE, 'nextjs', {
        images: 'cf-resize',
      }),
    );
    expect(last(s).effort.accounts).toBe(3 * EFFORT.accountUpkeep);
    expect(last(s).effort.feature).toBe(
      ARTICLE_COMMUNITY.effort.perMonth - EFFORT.accountUpkeep,
    );
  });
});

describe('課金が 2 つの事業者に分かれる', () => {
  it('Cloudflare の請求が加わり、Vercel の Fast Data Transfer・画像の最適化・Blob が減る', () => {
    // 転送の明細を見るので CDN の料金は従量（既定の Flat Rate CDN では段に込み。D-120）
    const s = playMonth(
      newGame(VERCEL_PRO, 42, ARTICLE_COMMUNITY, DEFAULT_START_DATE, 'nextjs', {
        cdnPlan: 'on-demand',
      }),
    );
    const plain = playMonth(playMonth(s));
    const cf = playMonth(playMonth(applyAction(s, swap('cf-images'))));
    expect(costOf(plain, 'cloudflare')).toBe(0);
    expect(costOf(cf, 'cloudflare')).toBeGreaterThan(0);
    expect(line(cf, 'cloudflare transformations')).toBeGreaterThan(0);
    expect(line(cf, 'vercel fast-data-transfer')).toBeLessThan(
      line(plain, 'vercel fast-data-transfer') / 2,
    );
    expect(line(cf, 'vercel image-transformations')).toBe(0);
    expect(line(cf, 'vercel blob-storage')).toBe(0);
    // R2 の転送は無料
    expect(line(cf, 'cloudflare egress')).toBe(0);
  });

  it('一律で縮めて R2 に置くなら、変換の請求は無く、配る画像は Vercel の一律で縮めると同じ大きさ', () => {
    const s = playMonth(newGame(VERCEL_PRO));
    const cf = playMonth(playMonth(applyAction(s, swap('cf-resize'))));
    const v = playMonth(playMonth(applyAction(s, swap('resize'))));
    expect(line(cf, 'cloudflare transformations')).toBe(0);
    expect(pageWeightOf(cf)).toBe(pageWeightOf(v));
    expect(last(cf).satisfaction.stages).toEqual(last(v).satisfaction.stages);
    expect(last(cf).stock.imagesGB).toBeCloseTo(last(v).stock.imagesGB, 9);
  });
});

describe('保存の再生', () => {
  it('始める画面の Cloudflare の部品と、ゲーム中の差し替えを含む保存から同じ状態に戻る', () => {
    const turns = [[swap('cf-images')], [], [swap('cf-resize')]];
    let s = playMonth(
      newGame(
        VERCEL_PRO,
        5,
        ARTICLE_COMMUNITY,
        DEFAULT_START_DATE,
        'vite-spa',
        {
          images: 'cf-resize',
        },
      ),
    );
    let save = newSave({
      scenarioId: ARTICLE_COMMUNITY.id,
      stackIndex: VERCEL_PRO,
      seed: 5,
      startDate: DEFAULT_START_DATE,
      framework: 'vite-spa',
      components: { images: 'cf-resize' },
    });
    for (const t of turns) {
      for (const a of t) s = applyAction(s, a);
      s = playMonth(s);
      save = withTurn(save, t);
    }
    const back = replaySave(JSON.parse(JSON.stringify(save)));
    expect(back).toEqual(s);
    expect(back.components.images).toBe('cf-resize');
  });
});

describe('AWS + 画像だけ Cloudflare', () => {
  it('SPA: Cloudflare の請求が加わり、Lambda から R2 への書き込みを AWS の転送で数える（月 100 GB までは無料）', () => {
    const s = playMonth(
      newGame(AWS, 1, ARTICLE_COMMUNITY, DEFAULT_START_DATE, 'vite-spa'),
    );
    expect(checkAction(s, swap('cf-images'))).toEqual({
      ok: true,
      cost: EFFORT.component.images + EFFORT.accountSetup,
    });
    const cf = playMonth(playMonth(applyAction(s, swap('cf-images'))));
    expect(costOf(cf, 'cloudflare')).toBeGreaterThan(0);
    const out = last(cf).snapshots.find(
      (p) => p.id === 'pool:aws:data-transfer-out:internet-free-transfer',
    );
    expect(out?.ratio).toBeGreaterThan(0);
    expect(out!.ratio).toBeLessThan(1);
    // Amplify の既定は AWS だけ（月の工数に足す分は 0。D-123）
    expect(last(cf).effort.accounts).toBe(EFFORT.accountUpkeep);
    expect(last(cf).effort.accountAllowance).toBe(0);
  });
});

describe('画像の形式（D-58）との整合', () => {
  const after = (option: string, kb?: number) => {
    let s = playMonth(newGame(VERCEL_PRO, 1));
    s = applyAction(s, swap(option));
    if (kb !== undefined)
      s = applyAction(s, { type: 'set', key: 'format', value: kb });
    return playMonth(playMonth(s));
  };

  it('Cloudflare: R2 + Images は形式を替えても変換の数が増えない', () => {
    const jpeg = after('cf-images');
    const avif = after('cf-images', IMAGE_FORMAT_KB.avif);
    expect(line(avif, 'cloudflare transformations')).toBeCloseTo(
      line(jpeg, 'cloudflare transformations'),
      1,
    );
  });

  it('Cloudflare: R2 に一律で縮めるは、WebP にすると JPEG のフォールバックも置く（Vercel の一律で縮めると同じ）', () => {
    const webp = after('cf-resize', IMAGE_FORMAT_KB.webp);
    expect(webp.stock.imagesGB).toBeGreaterThan(
      after('cf-resize').stock.imagesGB,
    );
    expect(webp.stock.imagesGB).toBeCloseTo(
      after('resize', IMAGE_FORMAT_KB.webp).stock.imagesGB,
      // 他の事業者の管理の工数で機能開発が少し減り、PV がわずかに違う
      1,
    );
  });
});

describe('DB の差し替えでアカウントが増えるとき（OCL-B6A107A3）', () => {
  it('Hyperdrive（Supabase）へ差し替えると、設定の一度きりの工数を今月の行動に使い、移行の工数と合わせて余力を確かめる', () => {
    const s = playMonth(newGame(CF_PAID));
    const hd = { type: 'component', slot: 'db', option: 'hyperdrive' } as const;
    expect(checkAction(s, hd)).toEqual({ ok: true, cost: EFFORT.accountSetup });
    const after = applyAction(s, hd);
    expect(after.componentSwap?.option).toBe('hyperdrive');
    expect(after.plannedEffort).toBe(s.plannedEffort + EFFORT.accountSetup);
    // 移行の工数 + 設定の工数を超える余力が無ければ選べない
    const busy = {
      ...s,
      plannedEffort: s.effortPerMonth - EFFORT.dbSwap.perMonth,
    };
    expect(checkAction(busy, hd)).toMatchObject({
      ok: false,
      reason: 'effort',
    });
    expect(applyAction(busy, hd)).toBe(busy);
  });
});

describe('差し替えで増える維持の工数の余力（OCL-73780314）', () => {
  it('部品の工数 + 設定の工数はちょうど足りても、増える維持 0.5 が足りなければ選べない', () => {
    const s = playMonth(newGame(VERCEL_PRO));
    const cost = EFFORT.component.images + EFFORT.accountSetup;
    // 残りをちょうど部品と設定の工数にする
    const tight = {
      ...s,
      plannedEffort: s.plannedEffort + effortAvailable(s) - cost,
    };
    expect(effortAvailable(tight)).toBe(cost);
    expect(checkAction(tight, swap('cf-images'))).toMatchObject({
      ok: false,
      reason: 'effort',
    });
    expect(applyAction(tight, swap('cf-images'))).toBe(tight);
    // アカウントが増えない部品は今までどおり選べる
    expect(checkAction(tight, swap('resize')).ok).toBe(true);
    // 0.5 の余裕があれば選べ、適用後の余力は 0
    const ok = { ...tight, plannedEffort: tight.plannedEffort - 0.5 };
    expect(checkAction(ok, swap('cf-images')).ok).toBe(true);
    expect(effortAvailable(applyAction(ok, swap('cf-images')))).toBe(0);
  });
});

describe('閲覧のときに変換するサービスの形式（D-62・D-58 の補足）', () => {
  it('Cloudflare の構成の Images（バインディング）は Worker のコードが選ぶので設定どおり。URL の format=auto（cf-images）は AVIF に固定', () => {
    expect(fixedImageFormat('cloudflare', 'nextjs', 'images')).toBeUndefined();
    expect(
      fixedImageFormat('cloudflare', 'vite-spa', 'images'),
    ).toBeUndefined();
    // Astro の <Image /> は既定で WebP を頼む
    expect(fixedImageFormat('cloudflare', 'astro', 'images')?.format).toBe(
      'webp',
    );
    expect(fixedImageFormat('vercel', 'vite-spa', 'cf-images')?.format).toBe(
      'avif',
    );
    expect(fixedImageFormat('aws', 'nextjs', 'cf-images')?.format).toBe('avif');
    expect(fixedImageFormat('vercel', 'nextjs', 'default')?.format).toBe(
      'webp',
    );
    // 投稿のときに作る・縮める・原本は設定の形式のまま
    for (const id of ['r2-variants', 'resize', 'none'])
      expect(fixedImageFormat('cloudflare', 'nextjs', id)).toBeUndefined();
    expect(fixedImageFormat('vercel', 'nextjs', 'cf-resize')).toBeUndefined();
    expect(
      deliveredImageKB(
        ARTICLE_COMMUNITY,
        newGame(CF_PAID).settings,
        'images',
        fixedImageFormat('cloudflare', 'nextjs', 'images')?.format,
      ),
    ).toBe(IMAGE_FORMAT_KB.jpeg);
  });

  it('設定の注記: Cloudflare の構成の Images は Worker のコードが形式を決め、選んだ形式で配る', () => {
    const s = playMonth(newGame(CF_PAID));
    expect(settingNote(s, 'format')).toContain('Worker のコード');
    expect(settingNote(s, 'format')).not.toContain('WebP とみなす');
  });
});

describe('前段の無い Amplify で画像を R2 に出すと CDN の料金のプランは効かない（B-11・D-62）', () => {
  it('定額のプランは選べず理由を出す。前段の CloudFront があれば選べる。SPA は CloudFront が残る', () => {
    const why = componentConflict('aws', 'cdnPlan', 'flat-pro', {
      images: 'cf-images',
    });
    expect(why).toContain('CloudFront がありません');
    expect(
      componentConflict('aws', 'cdnPlan', 'payg', { images: 'cf-images' }),
    ).toBeNull();
    expect(
      componentConflict('aws', 'cdnPlan', 'flat-pro', {
        images: 'cf-images',
        frontCdn: 'static',
      }),
    ).toBeNull();
    expect(
      componentConflict(
        'aws',
        'cdnPlan',
        'flat-pro',
        { images: 'cf-images' },
        'vite-spa',
      ),
    ).toBeNull();
  });

  it('定額のプランの間は、CloudFront が無くなる選択（画像を R2 に出す）も選べない', () => {
    expect(
      componentConflict('aws', 'images', 'cf-resize', { cdnPlan: 'flat-pro' }),
    ).toContain('従量に戻します');
    expect(
      componentConflict('aws', 'images', 'cf-resize', { cdnPlan: 'payg' }),
    ).toBeNull();
  });

  it('始める画面・ゲーム中で同じ規則', () => {
    expect(
      validSetupChoices(ARTICLE_COMMUNITY, AWS, 'nextjs', {
        images: 'cf-images',
        cdnPlan: 'flat-pro',
      }),
    ).not.toHaveProperty('cdnPlan');
    const s = playMonth(
      newGame(AWS, 1, ARTICLE_COMMUNITY, DEFAULT_START_DATE, 'nextjs', {
        images: 'cf-images',
      }),
    );
    expect(
      checkAction(s, {
        type: 'component',
        slot: 'cdnPlan',
        option: 'flat-pro',
      }),
    ).toMatchObject({ ok: false, reason: 'unavailable' });
  });
});
