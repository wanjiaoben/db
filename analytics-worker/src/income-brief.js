// HB-778: read-only summaries omit identity; HB-779 explicitly opts into private export details.
const CHANNELS = ['PayPal', 'Square', 'Stripe'];
const SITES = ['bjt（含 KISO）', 'Progress', 'Plus'];
const paidStatuses = new Set(['paid', 'captured', 'completed']);
const refundStatuses = new Set(['refunded', 'partially_refunded', 'partially-refunded']);
const lower = value => String(value ?? '').trim().toLowerCase();
const millis = value => Date.parse(value || '');
const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const isRefunded = row => refundStatuses.has(lower(row.status)) || Boolean(row.refunded_at) || Number(row.refunded_amount || 0) > 0;

export function incomeDayRange(now = new Date()) {
  const date = new Date(now.getTime() + 9 * 3600000).toISOString().slice(0, 10);
  return { date, start: new Date(date + 'T00:00:00+09:00').toISOString(), end: now.toISOString() };
}

function testOrder(row, key = '') {
  const email = lower(row.email);
  return Boolean(row.probe_id) || /^(cctest|cc-test|regtest|probe|synthetic)([+._-]|@)/.test(email) ||
    /\.(invalid|test)$/.test(email) ||
    [key, row.order_id, row.source, row.status, row.plan, row.product_type, row.service, row.paypal_env]
      .some(value => /(^|[:+._/\s-])(cctest|cc-test|regtest|internal|demo|probe|synthetic|sandbox)($|[:+._/\s-])/.test(lower(value)));
}

function dedupeBjt(pairs) {
  const orders = new Map();
  for (const { key, value: row } of pairs) {
    if (testOrder(row, key)) continue;
    // Match the existing audit collector's legacy identity fallback.
    const id = row.order_id || [lower(row.email), row.currency, row.amount, String(row.captured_at || row.created_at || row.updated_at || '').slice(0, 16)].join(':');
    const previous = orders.get(id);
    const rank = value => (isRefunded(value) ? 2 : paidStatuses.has(lower(value.status)) ? 1 : 0) * 1e15 + (millis(value.updated_at || value.captured_at || value.created_at) || 0);
    if (!previous || rank(row) > rank(previous)) orders.set(id, row);
  }
  return [...orders.values()];
}

function normalize(row, site, provider, includeDetails = false) {
  const status = lower(row.status);
  const refunded = isRefunded(row);
  const paid = paidStatuses.has(status) && !refunded;
  if (!paid && !refunded) return null;
  const channel = CHANNELS.find(name => lower(name) === lower(provider));
  const paidAt = row.captured_at || row.paid_at;
  // Progress has no dedicated refund date; updated_at is its status-change time.
  const refundAt = refunded ? row.refunded_at || row.updated_at : null;
  if (!channel || !Number.isFinite(millis(paidAt)) || (refunded && !Number.isFinite(millis(refundAt)))) throw Error('income_invalid_order');
  const amount = Number(row.amount);
  if (row.amount === null || row.amount === undefined || row.amount === '' || !Number.isFinite(amount) || amount < 0) throw Error('income_invalid_amount');
  const currency = String(row.currency || '').toUpperCase();
  if (!currency || (currency === 'JPY' && !Number.isSafeInteger(amount))) throw Error('income_invalid_currency_amount');
  const normalized = { site, channel, amount, currency, paid_at: paidAt, refunded_at: refundAt, refunded };
  if (includeDetails) {
    const products = Array.isArray(row.products) ? row.products.map(p => typeof p === 'string' ? p : p?.name || p?.title || p?.product_type || p?.sku || '').filter(Boolean).join('、') : '';
    const planLabel = { '10d': '10天（10d）', '1m': '1个月（1m）', '3m': '3个月（3m）' }[row.plan] || row.plan;
    const country = String(row.ip_country || row.paypal_payer_country || '').toUpperCase();
    normalized.details = {
      product: products ? `单品：${products}` : row.service ? `服务：${row.service}` : planLabel ? `套餐：${planLabel}` : row.product_type || row.product_kind || '',
      email: row.email || '',
      location: row.ip || (country ? `${country === 'JP' ? '日本' : '海外'}（${country}）` : row.buyer_location_label || '')
    };
  }
  return normalized;
}

// Same normalized records can be used by the separately authorized monthly task.
export async function loadIncomeOrders({ readBjtOrders, progress }, { includeDetails = false } = {}) {
  const bjt = async () => {
    try {
      const rows = dedupeBjt(await readBjtOrders());
      return { site: SITES[0], ok: true, orders: rows.map(row => normalize(row, SITES[0], 'PayPal', includeDetails)).filter(Boolean) };
    } catch { return { site: SITES[0], ok: false, reason: '读取失败', orders: [] }; }
  };
  const progressOrders = async () => {
    try {
      if (!progress) throw Error('missing_progress');
      const result = await progress.prepare(`SELECT order_id,email,plan,amount,currency,status,paypal_env,payment_provider,paid_at,updated_at
        FROM orders WHERE LOWER(status) IN ('paid','refunded','partially_refunded','partially-refunded')
        AND (LOWER(paypal_env)='live' OR LOWER(paypal_env)='stripe-live')`).all();
      if (result.success === false || !Array.isArray(result.results)) throw Error('income_query_failed');
      return { site: SITES[1], ok: true, orders: result.results.filter(row => !testOrder(row)).map(row => normalize(row, SITES[1], row.payment_provider || 'paypal', includeDetails)).filter(Boolean) };
    } catch { return { site: SITES[1], ok: false, reason: '读取失败', orders: [] }; }
  };
  return [...await Promise.all([bjt(), progressOrders()]), { site: SITES[2], ok: false, reason: '暂未接入', orders: [] }];
}

export function summarizeIncome(sources, range) {
  const start = millis(range.start), end = millis(range.end);
  if (!Number.isFinite(start) || !Number.isFinite(end) || start > end) throw Error('income_invalid_range');
  const within = value => millis(value) >= start && millis(value) < end;
  const empty = () => ({ count: 0, amount: 0 });
  const channels = Object.fromEntries(CHANNELS.map(name => [name, empty()]));
  let refunds = 0, excludedCurrency = 0;
  const sites = sources.map(source => {
    const total = empty();
    if (source.ok) for (const row of source.orders) {
      if (row.refunded) { if (within(row.refunded_at)) refunds++; continue; }
      if (!within(row.paid_at)) continue;
      if (row.currency !== 'JPY') { excludedCurrency++; continue; }
      if (!Number.isSafeInteger(row.amount)) throw Error('income_non_integer_jpy');
      total.count++; total.amount += row.amount;
      channels[row.channel].count++; channels[row.channel].amount += row.amount;
    }
    return { site: source.site, ok: source.ok, reason: source.reason || '', ...total };
  });
  const total = sites.reduce((sum, site) => ({ count: sum.count + site.count, amount: sum.amount + site.amount }), empty());
  return { range, channels, sites, total, refunds, excludedCurrency, partial: sites.some(site => !site.ok) || excludedCurrency > 0 };
}

export async function loadIncomeBrief(deps, now = new Date()) {
  return summarizeIncome(await loadIncomeOrders(deps), incomeDayRange(now));
}

export function renderIncomeBrief(report) {
  const money = amount => amount.toLocaleString('en-US');
  const lines = [
    `日期：${report.range.date}（日本时间，00:00 至本次邮件生成时）`,
    ...CHANNELS.map(name => `${name}：${report.channels[name].count} 笔，${money(report.channels[name].amount)} 日元`),
    ...report.sites.map(site => site.ok ? `${site.site}：${site.count} 笔，${money(site.amount)} 日元` : `${site.site} ${site.reason}`),
    `${report.partial ? '已接入来源合计' : '合计'}：${report.total.count} 笔，${money(report.total.amount)} 日元`,
    `退款：${report.refunds} 笔（单独统计，不计收入）`,
    ...(!report.total.count && report.sites.some(site => site.ok) ? [report.partial ? '今天没有新收入（仅已接入且读取成功的来源）' : '今天没有新收入'] : []),
    ...(report.excludedCurrency ? [`另有 ${report.excludedCurrency} 笔非日元付款，未计入日元合计`] : []),
    ...(report.partial ? ['渠道金额和退款笔数仅含已接入且读取成功的来源；未接入或读取失败不代表零收入。'] : [])
  ];
  return { text: ['今天的收入', ...lines].join('\n'), html: `<section lang="zh-Hans" dir="ltr"><h2 style="font-size:18px;margin:0 0 8px">今天的收入</h2>${lines.map(line => `<p style="margin:4px 0;overflow-wrap:anywhere">${escape(line)}</p>`).join('')}</section>` };
}

export function prependIncomeBrief(body, income) {
  if (!income) return body;
  const section = renderIncomeBrief(income);
  return { ...body, text: section.text + '\n\n' + body.text, html: body.html.replace(/<main\b[^>]*>/, opening => opening + section.html) };
}
