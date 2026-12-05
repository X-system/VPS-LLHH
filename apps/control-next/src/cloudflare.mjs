import {isIP} from 'node:net';
import {HttpError} from '../../../src/validation.mjs';

const base = 'https://api.cloudflare.com/client/v4/';
// Read only: this module never creates/overwrites DNS records or changes proxy status.
export function cloudflareDomains({token, fetch: request = globalThis.fetch}) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,256}$/.test(token)) throw new HttpError(400, 'CF 令牌格式不正确');
  async function all(path, params = {}) {
    const records = [];
    for (let page = 1; page <= 1000; page++) {
      const url = new URL(path, base);
      for (const [key, value] of Object.entries({...params, page, per_page: 50})) url.searchParams.set(key, value);
      let response;
      try { response = await request(url, {headers: {Authorization: 'Bearer ' + token}, signal: AbortSignal.timeout(15000), redirect: 'error'}); }
      catch { throw new HttpError(502, '读取域名超时或网络连接失败，请重试'); }
      if ([401, 403].includes(response.status)) throw new HttpError(403, 'CF 令牌无效或权限不足，请检查区域读取及 DNS 权限');
      if (response.status === 429) throw new HttpError(429, '域名读取次数较多，请稍后重试');
      let data;
      try { data = await response.json(); } catch { throw new HttpError(502, '域名服务返回格式异常'); }
      if (!response.ok || data.success !== true || !Array.isArray(data.result)) throw new HttpError(502, '读取域名失败，请检查令牌授权范围');
      records.push(...data.result);
      const pages = data.result_info?.total_pages;
      if (!Number.isSafeInteger(pages) || pages < 1 || page >= pages) return records;
    }
    throw new HttpError(502, '域名记录过多，请缩小令牌授权范围');
  }
  return {
    async matching(ipv4) {
      if (isIP(ipv4) !== 4) throw new HttpError(400, '服务器公网 IPv4 不正确');
      const zones = await all('zones');
      const result = [];
      for (const zone of zones) {
        if (!/^[a-f0-9]{32}$/.test(zone.id)) throw new HttpError(502, '域名区域信息不正确');
        // The API filter limits results, and the local check independently enforces it.
        const records = await all('zones/' + zone.id + '/dns_records', {type: 'A', content: ipv4});
        for (const record of records) {
          if (record.type !== 'A' || record.content !== ipv4 || typeof record.name !== 'string' || !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9-]{2,63}$/i.test(record.name)) continue;
          result.push({recordId: record.id, zoneId: zone.id, domain: record.name.toLowerCase(), ipv4, proxied: record.proxied === true});
        }
      }
      return result.sort((a, b) => a.domain.localeCompare(b.domain));
    }
  };
}
