// Senaryo bazlı ses ince ayarı (voiceTuning): varsayılanlar sunucudan gelir, kayıt
// doğrulanır (aralık dışı → 400), null gönderince kaldırılır. Arama yapılmaz.

import { test, expect } from '@playwright/test';

test.describe('Senaryo ses ince ayarı', () => {
  test('varsayılanlar, kayıt, doğrulama ve kaldırma', async ({ request }) => {
    const def = await (await request.get('/api/scenarios/voice-tuning-defaults')).json();
    expect(def.success).toBe(true);
    expect(def.data.defaults).toEqual({ stability: 0.35, similarityBoost: 0.75, style: 0.5, speed: 0.95 });
    expect(def.data.limits.speed).toEqual({ min: 0.7, max: 1.2 });

    const name = 'E2E Ses Ayarı ' + Date.now();
    const created = await (await request.post('/api/scenarios', {
      data: { name, systemPrompt: '[Identity]\nTest.', voiceTuning: { stability: 0.2, style: 0.8, speed: 1.1 } },
    })).json();
    expect(created.success).toBe(true);
    const id = created.data.id as string;
    try {
      // eksik alan (similarityBoost) varsayılanla dolar, değerler 2 ondalığa yuvarlanır
      expect(created.data.voiceTuning).toEqual({ stability: 0.2, similarityBoost: 0.75, style: 0.8, speed: 1.1 });

      // listede de görünür
      const list = (await (await request.get('/api/scenarios')).json()).data as Array<{ id: string; voiceTuning?: unknown }>;
      expect(list.find(s => s.id === id)?.voiceTuning).toEqual({ stability: 0.2, similarityBoost: 0.75, style: 0.8, speed: 1.1 });

      // aralık dışı → 400, kayıt değişmez
      const bad = await request.put('/api/scenarios/' + id, { data: { name, systemPrompt: '[Identity]\nTest.', voiceTuning: { speed: 2 } } });
      expect(bad.status()).toBe(400);
      expect((await bad.json()).error).toContain('ses ince ayarı');

      // alan gönderilmezse dokunulmaz
      const keep = await (await request.put('/api/scenarios/' + id, { data: { name, systemPrompt: '[Identity]\nTest 2.' } })).json();
      expect(keep.data.voiceTuning).toEqual({ stability: 0.2, similarityBoost: 0.75, style: 0.8, speed: 1.1 });

      // null → kaldırılır (asistan varsayılanı)
      const cleared = await (await request.put('/api/scenarios/' + id, { data: { name, systemPrompt: '[Identity]\nTest 2.', voiceTuning: null } })).json();
      expect(cleared.success).toBe(true);
      expect(cleared.data.voiceTuning).toBeUndefined();
    } finally {
      await request.delete('/api/scenarios/' + id);
    }
  });
});
