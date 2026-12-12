// DB の負荷の仮定。VPS に同居する DB と、負荷で伸びる DB（Aurora Serverless v2。D-260）で同じ値を使う。

/** 問い合わせ 1 件の DB の CPU（ms。ゲーム上の仮定。主キーや索引で引く軽い問い合わせ）。 */
export const DB_CPU_MS_PER_QUERY = 0.3;
