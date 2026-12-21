const SPREADSHEET_ID = '1PzUMLzrN7Xx2NVHce908hWKaaPvAVE-dMZh_akEqx_c';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const MISSING = '今天的 SNS 日报还没写';
const UNAVAILABLE = '今天没读到 SNS 表';

function dateKey(now) {
  return new Intl.DateTimeFormat('sv-SE', {
    timeZone: 'Asia/Tokyo', year: 'numeric', month: '2-digit', day: '2-digit'
  }).format(now);
}

function rowDate(value) {
  const match = String(value ?? '').trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  return match ? `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}` : '';
}

// Both OAuth and the read share one deadline; an unavailable SNS source must
// never prevent the established daily email from being sent.
export async function loadSnsBrief(getToken, now = new Date(), { fetchImpl = fetch, timeoutMs = 8000 } = {}) {
  const date = dateKey(now);
  const controller = new AbortController();
  let timer;
  let failure = 'sns_auth_failed';
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        failure = 'sns_timeout';
        controller.abort();
        reject(new Error('sns_timeout'));
      }, timeoutMs);
    });
    return await Promise.race([deadline, (async () => {
      const token = await getToken(SHEETS_SCOPE, controller.signal);
      controller.signal.throwIfAborted();
      failure = 'sns_network_failed';
      const range = encodeURIComponent("'SNS日报'!A2:B");
      const url = `https://sheets.googleapis.com/v4/spreadsheets/${SPREADSHEET_ID}/values/${range}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;
      const response = await fetchImpl(url, {
        headers: { Authorization: `Bearer ${token}` }, signal: controller.signal
      });
      if (!response.ok) {
        failure = `sns_http_${response.status}`;
        const error = await response.json().catch(() => null);
        // Only a provider's fixed reason code reaches the protected report;
        // never include its message, credentials, or response body.
        const reason = error?.error?.details?.find(detail => detail?.['@type'] === 'type.googleapis.com/google.rpc.ErrorInfo')?.reason;
        if (/^[A-Z_]{1,60}$/.test(reason || '')) failure += `:${reason}`;
        throw new Error('sns_read_failed');
      }
      failure = 'sns_invalid_response';
      const data = await response.json();
      if (!data || (data.values !== undefined && !Array.isArray(data.values))) throw new Error('sns_invalid_rows');
      const rows = (data.values || []).filter(row => Array.isArray(row) && rowDate(row[0]) === date);
      if (rows.length > 1) throw new Error('sns_duplicate_date');
      const body = rows[0]?.[1];
      if (body !== undefined && typeof body !== 'string') throw new Error('sns_invalid_body');
      return body?.trim()
        ? { date, status: 'ready', text: body }
        : { date, status: 'missing', text: MISSING };
    })()]);
  } catch {
    // Do not expose Google errors, tokens or sheet content in logs/fallbacks.
    return { date, status: 'unavailable', text: UNAVAILABLE, error: failure };
  } finally {
    clearTimeout(timer);
  }
}

function escapeHtml(value) {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

export function appendSnsBrief(body, sns) {
  if (!sns) return body;
  const section = `<section><h2 style="font-size:18px;margin:20px 0 8px">SNS 日报</h2><div style="white-space:pre-wrap;overflow-wrap:anywhere">${escapeHtml(sns.text)}</div></section>`;
  return {
    ...body,
    text: `${body.text}\n\nSNS 日报\n${sns.text}`,
    html: body.html.replace('</main>', `${section}</main>`)
  };
}
