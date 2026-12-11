// Toplu Arama — "Ulaşılamayanı Tekrar Arama" kutusu: seçimler değişince kural cümlesi
// danışmanın diliyle yeniden yazılır; "1 kez" seçilince bekleme/tavan pasifleşir;
// yüklenen taslağın ayarları F5 sonrası forma geri gelir. Başlat'a basılmaz.

import { test, expect } from '@playwright/test';
import { cleanupE2EDrafts, CLEAR_FOCUS_INIT, deleteCampaign } from '../helpers/apiHelpers';
import { openApp, switchTab, trackPageErrors, waitAppReady, waitCampaignLoaded } from '../helpers/ui';

const kisi = { name: 'E2E UI Kural', phone: '+905551234801', region: '', notes: '', reference: '' };

test.describe('Tekrar arama kuralı — arayüz', () => {
  test('kural cümlesi seçimle birlikte değişir, "1 kez" seçimi diğer alanları pasifleştirir', async ({ page, request }) => {
    await cleanupE2EDrafts(request);
    await page.addInitScript(CLEAR_FOCUS_INIT);
    const errors = trackPageErrors(page);
    // Ekran "en son kampanya"yı gösterir; ayarı verilmemiş taze bir taslak yükle ki
    // form sunucu VARSAYILANIYLA dolsun (önceki kampanyaların seçimine bağlı kalmasın).
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E UI Kural Varsayılan ' + Date.now() },
    })).json()).data;
    await openApp(page);
    await switchTab(page, 'campaign');
    await waitCampaignLoaded(page);
    await expect(page.locator('#campaignTableBody')).toContainText('E2E UI Kural', { timeout: 15_000 });

    const help = page.locator('#campaignRetryHelp');
    // Varsayılan: 3 deneme, cevapsız 2 saat, meşgul 30 dk, günde 2
    await expect(help).toContainText('Cevapsız çıkan kişi 2 saat');
    await expect(help).toContainText('meşgul çıkan 30 dakika');
    await expect(help).toContainText('toplam en fazla 3 deneme');
    await expect(help).toContainText('bir günde en fazla 2 kez');

    await page.selectOption('#campaignRetryDelay', '240');
    await page.selectOption('#campaignRetryBusyDelay', '60');
    await page.selectOption('#campaignRetryAttempts', '5');
    await page.selectOption('#campaignRetryDailyCap', '3');
    await expect(help).toContainText('Cevapsız çıkan kişi 4 saat');
    await expect(help).toContainText('meşgul çıkan 1 saat');
    await expect(help).toContainText('4 kez daha, toplam en fazla 5 deneme');
    await expect(help).toContainText('bir günde en fazla 3 kez');

    // Günlük tavan toplamdan küçük değilse o cümle yazılmaz (2 deneme, günde 2)
    await page.selectOption('#campaignRetryAttempts', '2');
    await page.selectOption('#campaignRetryDailyCap', '2');
    await expect(help).not.toContainText('bir günde en fazla');

    await page.selectOption('#campaignRetryAttempts', '1');
    await expect(help).toContainText('yalnızca 1 kez aranır');
    await expect(page.locator('#campaignRetryDelay')).toBeDisabled();
    await expect(page.locator('#campaignRetryBusyDelay')).toBeDisabled();
    await expect(page.locator('#campaignRetryDailyCap')).toBeDisabled();

    await page.selectOption('#campaignRetryAttempts', '3');
    await expect(page.locator('#campaignRetryDelay')).toBeEnabled();

    // Saf fonksiyon: cümle üretimi ve toplam deneme sayacı (app.js global)
    const sentence = await page.evaluate(() => (window as any).retryRuleSentence(3, 120, 30, 2));
    expect(sentence).toContain('2 kez daha, toplam en fazla 3 deneme');
    const totals = await page.evaluate(() => [
      (window as any).totalAttempts({}),
      (window as any).totalAttempts({ attemptCount: 2 }),
      (window as any).totalAttempts({ attemptCount: 1, priorAttempts: 3 }),
    ]);
    expect(totals).toEqual([1, 2, 4]);

    expect(errors, errors.join('\n')).toEqual([]);
    await deleteCampaign(request, d.campaignId);
  });

  test('yüklenen taslağın ayarları F5 sonrası forma geri gelir', async ({ page, request }) => {
    await cleanupE2EDrafts(request);
    await page.addInitScript(CLEAR_FOCUS_INIT);
    const d = (await (await request.post('/api/campaign/load', {
      data: { contacts: [kisi], maxConcurrent: 1, name: 'E2E UI Kural Kalıcı ' + Date.now(), retryMaxAttempts: 4, retryDelayMinutes: 60, retryBusyDelayMinutes: 15, retryDailyCap: 1 },
    })).json()).data;
    try {
      await openApp(page);
      await switchTab(page, 'campaign');
      await waitCampaignLoaded(page);
      await expect(page.locator('#campaignTableBody')).toContainText('E2E UI Kural', { timeout: 15_000 });
      await expect(page.locator('#campaignRetryAttempts')).toHaveValue('4');
      await expect(page.locator('#campaignRetryDelay')).toHaveValue('60');
      await expect(page.locator('#campaignRetryBusyDelay')).toHaveValue('15');
      await expect(page.locator('#campaignRetryDailyCap')).toHaveValue('1');
      await expect(page.locator('#campaignRetryHelp')).toContainText('bir günde en fazla 1 kez');
      await page.reload();
      await waitAppReady(page);
      await switchTab(page, 'campaign');
      await expect(page.locator('#campaignRetryAttempts')).toHaveValue('4', { timeout: 15_000 });
    } finally {
      await deleteCampaign(request, d.campaignId);
    }
  });
});
