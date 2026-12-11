// Tekrar arama (reattempt) kuralı — sektör standardı varsayılanı (bkz. src/campaigns.ts
// RETRY_DEFAULTS): toplam 3 deneme; cevapsız → 2 saat, meşgul → 30 dk sonra; aynı
// kişiye günde en fazla 2 deneme. Bu spec varsayılanın, açık seçimin ve sınırların
// sunucuda korunduğunu doğrular. Gerçek arama BAŞLATILMAZ — yalnızca
// /api/campaign/load (draft). Motorun davranışı tests/engine/retry-engine.test.js'te.

import { test, expect } from '@playwright/test';
import { deleteCampaign } from '../helpers/apiHelpers';

const kisi = { name: 'E2E Reattempt', phone: '+905551234601', region: '', notes: '', reference: '' };

test.describe('Tekrar arama kuralı', () => {
  test('hiç ayar verilmezse sektör varsayılanı: 3 deneme, cevapsız 2 saat, meşgul 30 dk, günde 2', async ({ request }) => {
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E Reattempt Varsayılan ' + Date.now() },
    })).json()).data;
    expect(d.retryMaxAttempts, 'toplam deneme').toBe(3);
    expect(d.retryDelayMinutes, 'cevapsız bekleme (dk)').toBe(120);
    expect(d.retryBusyDelayMinutes, 'meşgul bekleme (dk)').toBe(30);
    expect(d.retryDailyCap, 'günlük tavan').toBe(2);
    await deleteCampaign(request, d.campaignId);
  });

  test('"tekrar arama yok" seçimi (1) korunur, varsayılana ezilmez', async ({ request }) => {
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E Reattempt Yok ' + Date.now(), retryMaxAttempts: 1, retryDelayMinutes: 30, retryBusyDelayMinutes: 15, retryDailyCap: 1 },
    })).json()).data;
    expect(d.retryMaxAttempts).toBe(1);
    expect(d.retryDelayMinutes).toBe(30);
    expect(d.retryBusyDelayMinutes).toBe(15);
    expect(d.retryDailyCap).toBe(1);
    await deleteCampaign(request, d.campaignId);
  });

  test('sınır dışı değerler güvenli aralığa sıkıştırılır (en az 15 dk ara, en çok 5 deneme, günde en çok 3)', async ({ request }) => {
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E Reattempt Clamp ' + Date.now(), retryMaxAttempts: 99, retryDelayMinutes: 999999, retryBusyDelayMinutes: 1, retryDailyCap: 50 },
    })).json()).data;
    expect(d.retryMaxAttempts).toBe(5);
    expect(d.retryDelayMinutes).toBe(1440);
    expect(d.retryBusyDelayMinutes, 'denemeler arası en az 15 dk').toBe(15);
    expect(d.retryDailyCap).toBe(3);
    await deleteCampaign(request, d.campaignId);
  });

  test('F5 sonrası ayarlar sunucudan aynen gelir (GET /api/campaign)', async ({ request }) => {
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E Reattempt Kalıcı ' + Date.now(), retryMaxAttempts: 4, retryDelayMinutes: 240, retryBusyDelayMinutes: 60, retryDailyCap: 3 },
    })).json()).data;
    const s = (await (await request.get('/api/campaign?campaignId=' + d.campaignId)).json()).data;
    expect([s.retryMaxAttempts, s.retryDelayMinutes, s.retryBusyDelayMinutes, s.retryDailyCap]).toEqual([4, 240, 60, 3]);
    await deleteCampaign(request, d.campaignId);
  });
});
