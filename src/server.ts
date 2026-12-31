// Küresel fetch zaman aşımı — çağıran signal vermediyse 30 sn. Vapi/ElevenLabs/
// Anthropic/Fonzip'e giden bir istek askıda kalınca webhook/kampanya akışı sonsuza
// dek bekliyordu. import'lar CommonJS'te sırayla require edildiği için bu sarmalayıcı
// diğer modüller yüklenmeden ÖNCE kurulur (fonksiyonlar fetch'i çağrı anında çözer).
{
  const origFetch = globalThis.fetch;
  globalThis.fetch = ((input: any, init?: any) =>
    origFetch(input, init?.signal ? init : { ...(init || {}), signal: AbortSignal.timeout(30_000) })) as typeof fetch;
}

import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import crypto from 'crypto';
import dotenv from 'dotenv';

dotenv.config();

import { initDb } from './db';
import pool from './db';
import { generateCallSummary } from './ai';
import { isPhoneBlocked, addToDoNotCallList, listDoNotCallEntries, removeFromDoNotCallList, normalizePhone, detectDncRequest } from './dncList';
import { getPracticeScenario, personaPromptFor } from './practice/scenarios';
import { withSpeechRules } from './practice/speech';
import practiceRouter, { setPracticeBroadcaster, evaluatePracticeCall } from './practice/routes';
import {
  createVapiCall, endVapiCall, getVapiCredit, getAssistantSystemPrompt, updateAssistantSystemPrompt,
  getSignedRecordingUrl, verifyVapiApiKey, getAssistantConfig, updateAssistantConfig, updateAssistantServer,
  listAssistants, listPhoneNumbers, importAssistant, createDefaultAssistant, AssistantConfigPatch,
  buildRoleplayAssistantOverrides, getAssistantMaxDurationSeconds,
} from './vapi';
import { setShuttingDown } from './lifecycle';
import { getElevenLabsCredit, listElevenLabsVoices, estimateTtsCost, generateVoicePreview } from './elevenlabs';
import { getAllAppointments, saveAppointment, deleteAppointment, setAppointmentOutcome } from './appointments';
import {
  getAllLeads, getLead, createLead, updateLead, setLeadStage, deleteLead,
  getLeadActivities, addLeadActivity, upsertLeadFromCallOutcome,
  previewImportConflicts, commitImportResolutions, leadsToCampaignContacts,
  querySegment, ImportRow, ImportResolution, SegmentRule, DealFieldsInput, getLeadTimeline,
} from './leads';
import { startMetaSyncJob, syncUserMetaLeadsNow } from './metaLeads';
import {
  listSmartPlans, createSmartPlan, updateSmartPlanStatus, deleteSmartPlan,
  startSmartPlanScheduler, CreateSmartPlanInput,
} from './smartPlans';
import {
  getAllTemplates, getTemplate, createTemplate, updateTemplate, deleteTemplate,
  submitTemplate, startTemplateSyncJob,
} from './whatsappTemplates';
import {
  getMessagesForLead, sendSingleMessage, recordInboundMessage, getInbox,
  getAllCampaigns, previewCampaignRecipients, createCampaign, sendCampaign,
  updateMessageDeliveryStatus,
} from './whatsappCampaigns';
import {
  connectPersonalWhatsapp, getPersonalStatus, disconnectPersonalWhatsapp, reconnectAllPersonalSessions,
} from './whatsappPersonal';
import { getAllScenarios, getScenario, createScenario, updateScenario, deleteScenario, seedDefaultScenario } from './scenarios';
import { findEndCallPhrasesInPrompt, describeEndCallPhraseHits } from './endCallPhrases';
import { findUnsupportedVariables } from './templateVariables';
import { parseOpeningVariants, pickOpeningVariant, buildCallPrompt, nameVariableValues, resolveWaitForGreeting, computeOpeningStats, GOLDEN_OPENING_TEXT, customerSpokenName } from './opening';
import {
  getAllCalls, readCall, readCallForUser, createCall, updateCall, updateCallForUser,
  appendTranscript, stripAudioTags, updateCosts, saveCallSummary, getCallOwnerUserId, getCallCountsByPhone,
  endedReasonToStatus, getStats, exportCSV, getCampaignStats, reconcileStaleCalls, getAdminUserComparison, getDataHealth,
  getCallsForScenario, assertDateParam,
  GLOBAL_DIALED_COOLDOWN_DAYS,
} from './calls';
import { getOverlapReport } from './overlap';
import { VapiCallRequest, VapiWebhookPayload, VapiCostItem, CallFilters, CallRecord, CallCosts, LEAD_STAGES, LOST_REASONS, normalizeLeadStage, isKnownLeadStage, Lead, CustomerInfo, ScenarioVoiceModel, SCENARIO_VOICE_MODELS, ScenarioVoiceTuning, VOICE_TUNING_LIMITS, DEFAULT_VOICE_TUNING } from './types';
import {
  initCampaignRunner, loadAllActiveCampaigns, getCampaignState, getCampaignStateOrLoad,
  campaignLoad, campaignStart, campaignResume, campaignPause, campaignTogglePause, campaignStop, campaignClear,
  campaignRetryFailed, campaignDismissLimitNotice, onCampaignCallEnded, onCampaignSummaryReady,
  resyncCampaignSummaries, campaignDiscardDraft, campaignRerun, RERUN_SCOPES, RerunScope,
  getLiveAccountStats,
} from './campaign';
import { listVapiAccountsForAdmin, updateVapiAccount } from './vapiAccounts';
import { getTodayDigest, listTasks, createTask, completeTask, snoozeTask, updateTask, deleteTask, istanbulAt, TaskScope, TaskKind } from './tasks';
import { listCampaigns, getCampaign, deleteCampaignRecord, RETRY_DEFAULTS, RETRY_LIMITS } from './campaigns';

// Tekrar arama alanlarını tek yerden sıkıştırır (load/start/resume aynı kuralı kullanır).
// undefined = "gönderilmedi": start/resume'da ayarı değiştirme; load'da varsayılanı al.
function clampRetryField(
  key: 'maxAttempts' | 'delayMinutes' | 'busyDelayMinutes' | 'dailyCap', v: unknown, fillDefault: boolean,
): number | undefined {
  if (v === undefined && !fillDefault) return undefined;
  return clampCampaignNumber(v, RETRY_LIMITS[key].min, RETRY_LIMITS[key].max, RETRY_DEFAULTS[key]);
}
import { translateDialError, toClientError } from './campaignErrors';
import {
  ensureBootstrapAdmin, backfillOwnerlessRows, getSettingsForUser, getAuthRecord,
  listUsers, createUser, setUserActive, setUserPassword, setUserMaxConcurrent, setUserCallingHours, setUserDuplicateCallProtection,
  setUserElevenLabsRate, setUserVapiCredentials, setUserElevenLabsKey, setUserAnthropicKey,
  getUserVapiCredentials, getUserWebhookVerification, getUserElevenLabsKey, getUserAnthropicKey, resolveVapiCreds, getUserById,
  getUserVapiApiKey, resolveVapiCredsForAssistant,
  getUserBalance, adjustUserBalance, chargeForCall, listCreditTransactions, CALL_MINUTE_RATE_TRY, maxAffordableSeconds,
  setUserAssistantName, setUserName, setUserRole, setUserMorningSummaryPhone, createPendingFonzipTopup, creditFonzipTopup,
  setUserMetaConfig, clearUserMetaConfig, getUserMetaConfig, getUserIdByMetaPageId,
  setUserWhatsappConfig, clearUserWhatsappConfig, getUserWhatsappConfig,
  recordTermsAcceptance, getUserByEmail, recordSsoLogin,
} from './users';
import { createSupabaseVerifier, resolveSsoUser, sanitizeNextPath, SsoError, SsoDeps } from './sso';
import {
  isFonzipConfigured, resolveFonzipUserId, createTopupDebt, generateTopupLink,
  getDebtAmount, getDebtDetails, verifyWebhookAuthToken, ensureWebhookRegistered,
  findPendingTopup, cleanupStalePendingTopups, healPaidPendingTopups,
} from './fonzip';
import { hashPassword, verifyPassword, login, logout, getSessionUser, requireUserAuth, requireAdmin, requireManager, CURRENT_TERMS_VERSION, cleanupExpiredSessions, getSessionIdFromRequest, createSessionForUser, registerBearerResolver } from './auth';
import krbRouter, { setKrbBroadcaster, renderSharedReport } from './krb/routes';
import { canSeeCosts, stripCostFields } from './costVisibility';
import { getFunnelReport, getTeamOverview, buildMorningSummaryText, runMorningSummaries } from './reports';
import rateLimit from 'express-rate-limit';
import { generateVapiPrompt, PromptGenInput } from './promptgen';
import { getScriptRules, setScriptRules, lintGeneratedPrompt, rulesToSystemPromptAddendum } from './scriptRules';
import { simulateScenario } from './scenariotest';

const app  = express();
const PORT = process.env.PORT || 5000;
const HOST = '0.0.0.0';
let httpServer: ReturnType<typeof app.listen> | undefined;

// Yakalanmamış hata = süreç çökmesi = o anda devam eden tüm aramaların webhook'ları
// kayıp. Sadece logla, çıkma — Railway zaten sağlık kontrolüyle gerçekten bozulmuş
// bir süreci yeniden başlatır (bkz. railway.json).
process.on('unhandledRejection', (r) => console.error('[Unhandled rejection]', r));
process.on('uncaughtException', (e) => console.error('[Uncaught exception]', e));

// try/catch'i olmayan async handler'lar için: reddedilen promise Express'in hata
// middleware'ine düşer (Express 4 bunu kendiliğinden yapmaz — istek askıda kalırdı).
type AsyncHandler = (req: Request, res: Response, next: NextFunction) => Promise<unknown>;
const wrap = (fn: AsyncHandler) => (req: Request, res: Response, next: NextFunction) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// Telefon numarasını loglarda maskele — son 4 hane kalır (KVKK: loglar kişisel veri taşımasın).
function maskPhone(phone: string | undefined | null): string {
  const p = String(phone || '');
  return p.length <= 4 ? p : `***${p.slice(-4)}`;
}

// Railway trafiği kendi edge proxy'sinden geçiriyor — bu olmadan req.ip her zaman
// Railway'in iç proxy adresini gösterir, gerçek istemci IP'sini asla göremeyiz.
// IP bazlı rate limiting (aşağıdaki login limiter gibi) bunsuz işe yaramaz — ya
// herkesi tek IP sanıp topluca kilitler ya da hiç ayırt edemez.
app.set('trust proxy', 1);

app.use(cors());
app.use(cookieParser());
// Gövde sınırı: varsayılan 256kb. Sadece büyük listelerin geldiği uçlar (aday içe
// aktarma, kampanya yükleme) 10mb alır. Meta webhook'u ham gövdeyi de saklar —
// X-Hub-Signature-256 doğrulaması parse edilmemiş baytlar üzerinde yapılır.
const jsonSmall = express.json({ limit: '256kb' });
const jsonLarge = express.json({ limit: '10mb' });
const jsonMeta  = express.json({ limit: '256kb', verify: (req, _res, buf) => { (req as any).rawBody = buf; } });
const LARGE_BODY_PATHS = new Set(['/api/leads/import/preview', '/api/leads/import/commit', '/api/campaign/load']);
app.use((req: Request, res: Response, next: NextFunction) => {
  if (LARGE_BODY_PATHS.has(req.path)) return jsonLarge(req, res, next);
  if (req.path === '/webhook/meta') return jsonMeta(req, res, next);
  return jsonSmall(req, res, next);
});
// Twilio webhook'ları (WhatsApp inbound) application/x-www-form-urlencoded gönderir —
// express.json() bunu parse etmez, req.body boş kalır webhook.ts sessizce hiçbir şey yapmaz.
app.use(express.urlencoded({ extended: false }));
// setHeaders yoksa Express sadece ETag/Last-Modified gönderir, Cache-Control göndermez —
// tarayıcılar bu durumda "heuristic freshness" ile dosyayı sunucuya HİÇ SORMADAN önbellekten
// kullanabilir (RFC 7234 §4.2.2). Sonuç: bir deploy'dan sonra danışman sert yenileme
// (Ctrl+Shift+R) yapmadan eski index.html/app.js/tour.js'i görmeye devam edebiliyordu.
// no-cache her istekte sunucuya sorup (304 ile hızlı) her zaman güncel içeriği garantiler.
app.use(express.static(path.join(__dirname, '..', 'public'), {
  setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
}));

// KRB (Karşılaştırmalı Rayiç Bedel) değerleme modülü — kendi router'ında (src/krb/routes.ts).
app.use('/api/krb', krbRouter);
// KRB raporu paylaşım linki: oturum gerekmez, token 90 gün geçerli, görüntülenme sayılır.
app.get('/krb/r/:token', async (req: Request, res: Response) => {
  try {
    const html = await renderSharedReport(String(req.params.token));
    if (!html) return res.status(404).send('<h1>Rapor bulunamadı ya da süresi dolmuş</h1>');
    res.set('Cache-Control', 'no-store'); return res.type('html').send(html);
  } catch (err) { return res.status(500).send('Rapor görüntülenemedi'); }
});

// ─── DANIŞMAN AUTH (e-posta + şifre) ─────────────────────────────────────────

// Önceden hiç rate limit yoktu — scrypt hash'i her denemeyi biraz yavaşlatsa da (doğal
// bir fren) gerçek bir brute-force/credential-stuffing koruması değil. Çok kiracılı,
// internete açık bir sisteme onlarca gerçek hesapla çıkmadan önce olmazsa olmaz bir
// güvenlik açığıydı. IP başına 15 dakikada 10 deneme — gerçek bir kullanıcının normal
// şifre unutma senaryosunu engellemeyecek kadar gevşek, otomatik saldırıyı engelleyecek
// kadar sıkı.
//
// KRİTİK — Railway'in X-Forwarded-For'u req.ip ile UYUMSUZ: canlıda ölçüldü, header
// "gerçekMüşteriIP, railwayEdgeIP" şeklinde geliyor (soldaki sabit/gerçek, sağdaki HER
// İSTEKTE değişen Railway edge node IP'si) — ama Express'in trust-proxy sayısal hop
// mantığı (`trust proxy: 1`) burada rightmost'u seçiyor, yani DEĞİŞEN edge IP'sini "istemci"
// sanıyor. Bunun sonucu: sayaç asla tutarlı artmıyordu, limiter fiilen işe yaramıyordu
// (her istek "yeni" bir IP'den geliyormuş gibi görünüyordu).
//
// EN SOLDAKİ değer de güvenilmez: istemci kendi X-Forwarded-For header'ını gönderirse
// Railway onu silmez, önüne ekler — saldırgan her istekte farklı sahte IP yazıp
// limiti tamamen atlatabilirdi. Güvenilir olan, Railway edge'in kendi EKLEDİĞİ
// değerin hemen solundaki giriş: yani sağdan İKİNCİ. İki girişten azsa header'a
// hiç güvenme, soket adresine düş.
function realClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  const raw = Array.isArray(xff) ? xff.join(',') : xff;
  const parts = (raw || '').split(',').map(s => s.trim()).filter(Boolean);
  if (parts.length >= 2) return parts[parts.length - 2];
  return req.socket.remoteAddress || 'unknown';
}

const loginLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: realClientIp,
  // BAŞARILI girişler sayaca yazılmaz. Sayaç IP bazlı olduğu için, aynı ofisten
  // (tek dış IP) çalışan bir ekipte normal günlük girişler on denemeyi doldurup
  // herkesi 15 dakika dışarıda bırakıyordu — gerçek olay: iki hesap aynı anda
  // kilitlendi. Kaba kuvvet koruması yalnızca başarısız denemeleri saymalı.
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Çok fazla başarısız giriş denemesi — 15 dakika sonra tekrar deneyin.' },
});

// İkinci katman: hesap (e-posta) bazlı. IP limiti dağıtık saldırıda (her denemede
// farklı IP) işe yaramaz; aynı hesaba 15 dakikada 10'dan fazla başarısız deneme
// hangi IP'den gelirse gelsin kilitlenir.
const loginEmailLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => {
    const email = (req.body as { email?: unknown })?.email;
    return typeof email === 'string' && email.trim() ? `email:${email.trim().toLowerCase()}` : `ip:${realClientIp(req)}`;
  },
  skipSuccessfulRequests: true,
  message: { success: false, error: 'Bu hesap için çok fazla başarısız giriş denemesi — 15 dakika sonra tekrar deneyin.' },
});

// Kullanıcı başına dakikada 10 — Anthropic/ElevenLabs'e para harcayan uçlar
// (prompt üretimi/simülasyonu, özet, ses önizleme) döngüye sokulamasın.
const perUserAiLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req: Request) => String(req.userId || realClientIp(req)),
  message: { success: false, error: 'Çok sık istek — lütfen bir dakika bekleyip tekrar deneyin.' },
});

app.post('/api/auth/login',  loginLimiter, loginEmailLimiter, login);
app.post('/api/auth/logout', logout);
app.get('/api/auth/session', getSessionUser);

// ─── SSO (Karat üst uygulaması → Supabase access token → PropCall oturumu) ──
// Saf doğrulama/çözümleme mantığı src/sso.ts'te; burada yalnızca Express bağlama.
// SUPABASE_URL tanımlı değilse özellik kapalıdır (404). Ayrıntı: docs/SSO.md
const SSO_SUPABASE_URL = process.env.SUPABASE_URL?.trim() || '';
const SSO_ENABLED      = !!SSO_SUPABASE_URL;
const SSO_ALLOWED_ORIGINS = (process.env.SSO_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean);
// Global app.use(cors()) credentials taşımaz; bu rota için yalnızca allowlist'teki
// origin'lere credentials:true verilir (çerezin fetch ile yazılabilmesi için şart).
const ssoCors = cors({
  origin: (origin, cb) => cb(null, !!origin && SSO_ALLOWED_ORIGINS.includes(origin)),
  credentials: true,
  methods: ['POST', 'OPTIONS'],
});
const ssoDeps: SsoDeps | null = SSO_ENABLED ? {
  verifyToken: createSupabaseVerifier(SSO_SUPABASE_URL, process.env.SUPABASE_JWT_SECRET),
  getUserByEmail, getUserById, createUser, hashPassword, setUserRole, recordSsoLogin,
  provisionNewUserDefaults: (userId, name) => provisionNewUserDefaults(userId, name),
  autoProvision:  (process.env.SSO_AUTO_PROVISION ?? '1') !== '0',
  trustRoleClaim: process.env.SSO_TRUST_ROLE_CLAIM === '1',
} : null;
if (SSO_ENABLED) {
  console.log(`[SSO] Açık — issuer ${SSO_SUPABASE_URL}/auth/v1, origins: ${SSO_ALLOWED_ORIGINS.join(', ') || '(yok)'}, autoProvision=${ssoDeps!.autoProvision}, trustRoleClaim=${ssoDeps!.trustRoleClaim}`);
  // Karat'ın yerli ekranları: çerez yerine "Authorization: Bearer <Supabase JWT>" ile
  // tüm requireUserAuth uçları kullanılabilir (bkz. auth.ts resolveBearer). Geçersiz
  // jeton sessizce "oturum yok" (401) sayılır; SsoError ayrıntısı loglanmaz (gürültü).
  registerBearerResolver(async (token) => {
    try {
      const { user } = await resolveSsoUser(token, ssoDeps!);
      return user;
    } catch (err) {
      if (!(err instanceof SsoError)) console.error('[SSO] Bearer çözümleme hatası:', err);
      return null;
    }
  });
}

app.options('/api/auth/sso', ssoCors);
app.post('/api/auth/sso', ssoCors, loginLimiter, async (req: Request, res: Response) => {
  if (!ssoDeps) return res.status(404).json({ success: false, error: 'sso_disabled' });
  try {
    const { accessToken } = (req.body ?? {}) as { accessToken?: unknown };
    const { user, created } = await resolveSsoUser(accessToken, ssoDeps);
    await createSessionForUser(user.id, res);
    return res.status(created ? 201 : 200).json({ success: true, data: { user, created } });
  } catch (err) {
    if (err instanceof SsoError) return res.status(err.status).json({ success: false, error: err.code, message: err.message });
    console.error('[SSO] Giriş hatası:', err);
    return res.status(500).json({ success: false, error: 'Sunucu hatası' });
  }
});

// Tarayıcı yönlendirmesi: Karat kullanıcıyı https://propcall.../sso?token=...&next=/ adresine
// gönderir; çerez set edilip next'e 302 yapılır. next yalnızca göreli yol olabilir.
// Hata durumunda /login'e sso_error koduyla yönlendirilir. Terms kapısı (CURRENT_TERMS_VERSION)
// normal girişteki gibi çalışır — index.html ilk /api/* çağrısında 403 terms_not_accepted alır
// ve onay modalını açar.
app.get('/sso', loginLimiter, async (req: Request, res: Response) => {
  if (!ssoDeps) return res.status(404).type('text').send('SSO kapalı');
  const next = sanitizeNextPath(req.query.next);
  res.set('Cache-Control', 'no-store');
  try {
    const { user } = await resolveSsoUser(req.query.token, ssoDeps);
    await createSessionForUser(user.id, res);
    return res.redirect(302, next);
  } catch (err) {
    const code = err instanceof SsoError ? err.code : 'server_error';
    if (!(err instanceof SsoError)) console.error('[SSO] Yönlendirme hatası:', err);
    return res.redirect(302, `/login?sso_error=${encodeURIComponent(code)}&next=${encodeURIComponent(next)}`);
  }
});

// Danışman, aradığı/mesaj attığı numaraların İYS/KVKK uygunluğundan kendisinin
// sorumlu olduğunu kabul eder — requireUserAuth bu onay CURRENT_TERMS_VERSION'la
// eşleşmeden diğer tüm /api/* uçları 403 ile keser (bkz. auth.ts).
app.post('/api/terms/accept', requireUserAuth, async (req: Request, res: Response) => {
  try {
    await recordTermsAcceptance(req.userId!, CURRENT_TERMS_VERSION, realClientIp(req));
    return res.json({ success: true, data: await getUserById(req.userId!) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Danışman kendi şifresini değiştirir — önceden bu hiç yoktu, sadece admin'in
// "Şifre Sıfırla" ile başka birinin şifresini ELLE değiştirmesi mümkündü. Gerçek
// kullanıcılara açılmadan önce olmazsa olmaz bir eksiklik: her şifre değişikliği
// için admin'e bağımlı olmak 100 danışmanlık ölçekte sürdürülemez.
app.post('/api/auth/change-password', requireUserAuth, loginLimiter, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body as { currentPassword?: string; newPassword?: string };
    if (!currentPassword || !newPassword?.trim()) {
      return res.status(400).json({ success: false, error: 'Mevcut ve yeni şifre zorunlu' });
    }
    if (newPassword.trim().length < 8) {
      return res.status(400).json({ success: false, error: 'Yeni şifre en az 8 karakter olmalı' });
    }
    const record = await getAuthRecord(req.user!.email);
    if (!record || !(await verifyPassword(currentPassword, record.passwordHash))) {
      return res.status(401).json({ success: false, error: 'Mevcut şifre yanlış' });
    }
    // Diğer tüm oturumlar düşer; bu tarayıcınınki (varsa) korunur.
    const keepSid = getSessionIdFromRequest(req);
    await setUserPassword(req.userId!, await hashPassword(newPassword), keepSid);
    return res.json({
      success: true,
      message: keepSid
        ? 'Şifreniz güncellendi — diğer cihazlardaki oturumlarınız kapatıldı.'
        : 'Şifreniz güncellendi — lütfen tekrar giriş yapın.',
    });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/login', (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'login.html'));
});

// ─── AYARLARIM — her danışman kendi Vapi/ElevenLabs/Anthropic bilgilerini yönetir ──

app.get('/api/settings', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const data = await getSettingsForUser(req.userId!);
    res.json({ success: true, data });
  } catch (err) {
    res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Vapi bilgileri (apiKey + assistantId) tamamlanır tamamlanmaz webhook secret'ı
// üretip Vapi'nin assistant.server alanına yazar — böylece /webhook/:userId
// isteklerini doğrulayabiliriz (bkz. Faz 5 spoof kontrolü). Kaydetme akışını
// bloklamasın diye çağıran yer bunu fire-and-forget kullanır.
async function provisionWebhookIfReady(userId: string): Promise<void> {
  // KASITLI olarak getUserVapiCredentials (apiKey+phoneNumberId+assistantId) DEĞİL,
  // resolveVapiCredsForAssistant (sadece apiKey+assistantId) kullanılıyor — Roleplay
  // Pratik (bkz. src/personas.ts) telefon numarası çevirmediği için phoneNumberId'si
  // hiç olmayan bir kullanıcı için de webhook (transkript/özet/ücretlendirme) kurulmalı.
  // Gerçek soğuk arama zaten ayrıca phoneNumberId'yi /api/call seviyesinde zorunlu tutuyor.
  let creds: { apiKey: string; assistantId: string };
  try {
    creds = await resolveVapiCredsForAssistant(userId);
  } catch {
    return; // apiKey/assistantId henüz tam değil
  }
  const appUrl = process.env.APP_URL;
  if (!appUrl) { console.warn('[Webhook] APP_URL tanımlı değil — otomatik webhook kurulumu atlandı'); return; }

  // Önce Vapi'ye yaz, BAŞARILIYSA DB'ye kaydet. Ters sırada Vapi çağrısı patlarsa
  // DB'de yeni, Vapi'de eski secret kalıyor ve o kullanıcının TÜM webhook'ları
  // "SPOOF ATTEMPT" diye düşüyordu (ücretlendirme/özet/transkript sessizce durur).
  const secret = crypto.randomBytes(24).toString('base64url');
  try {
    await updateAssistantServer(creds.apiKey, creds.assistantId, {
      url: `${appUrl}/webhook/${userId}`,
      secret,
    });
  } catch (err) {
    console.warn(`[Webhook] Vapi assistant.server güncellenemedi (userId=${userId}) — eski secret korundu:`, err);
    throw err;
  }
  await setUserVapiCredentials(userId, { serverSecret: secret });
  console.log(`[Webhook] Otomatik kuruldu: userId=${userId} → ${appUrl}/webhook/${userId}`);
}

// Paylaşımlı Vapi hesabı (DEFAULT_VAPI_API_KEY ile herkes aynı hesapta) — bir
// danışman başkasının asistan/numara ID'sini seçerse o kişinin aramaları/webhook'ları
// karışır. Aynı ID iki kullanıcıda olamaz.
const VAPI_ID_COLUMNS: Record<string, string> = {
  vapiAssistantId: 'vapi_assistant_id',
  vapiPhoneNumberId: 'vapi_phone_number_id',
};
async function isVapiIdClaimedByOther(key: 'vapiAssistantId' | 'vapiPhoneNumberId', value: string, userId: string): Promise<boolean> {
  const { rows } = await pool.query(`SELECT id FROM users WHERE ${VAPI_ID_COLUMNS[key]} = $1 AND id <> $2 LIMIT 1`, [value, userId]);
  return rows.length > 0;
}
async function idsClaimedByOthers(key: 'vapiAssistantId' | 'vapiPhoneNumberId', userId: string): Promise<Set<string>> {
  const col = VAPI_ID_COLUMNS[key];
  const { rows } = await pool.query(`SELECT ${col} AS v FROM users WHERE ${col} IS NOT NULL AND ${col} <> '' AND id <> $1`, [userId]);
  return new Set(rows.map(r => String(r.v)));
}

app.put('/api/settings', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { key, value } = req.body as { key: string; value: string };
    // morningSummaryPhone boş bırakılabilir (= sabah özetini kapat); diğerleri zorunlu.
    if (typeof value !== 'string' || (!value.trim() && key !== 'morningSummaryPhone')) {
      return res.status(400).json({ success: false, error: 'Değer boş olamaz' });
    }
    const v = value.trim();
    if ((key === 'vapiAssistantId' || key === 'vapiPhoneNumberId') && v && await isVapiIdClaimedByOther(key, v, req.userId!)) {
      return res.status(409).json({ success: false, error: 'Bu asistan/numara başka bir kullanıcıya bağlı' });
    }
    switch (key) {
      case 'morningSummaryPhone': await setUserMorningSummaryPhone(req.userId!, v); break;
      case 'vapiApiKey':          await setUserVapiCredentials(req.userId!, { apiKey: v }); break;
      case 'vapiPublicKey':       await setUserVapiCredentials(req.userId!, { publicKey: v }); break;
      case 'vapiPhoneNumberId':   await setUserVapiCredentials(req.userId!, { phoneNumberId: v }); break;
      case 'vapiAssistantId':     await setUserVapiCredentials(req.userId!, { assistantId: v }); break;
      case 'elevenlabsApiKey':    await setUserElevenLabsKey(req.userId!, v); break;
      case 'anthropicApiKey':     await setUserAnthropicKey(req.userId!, v); break;
      case 'assistantName':       await setUserAssistantName(req.userId!, v); break;
      case 'name':                await setUserName(req.userId!, v); break;
      default: return res.status(400).json({ success: false, error: 'Geçersiz anahtar' });
    }
    if (key === 'vapiApiKey' || key === 'vapiPhoneNumberId' || key === 'vapiAssistantId') {
      provisionWebhookIfReady(req.userId!).catch(err => console.warn('[Webhook] Otomatik kurulum hatası:', err));
    }
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Kaydetmeden önce Vapi key'ini hızlıca doğrula
app.post('/api/settings/verify-vapi', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { value } = req.body as { value: string };
    if (!value?.trim()) return res.status(400).json({ success: false, error: 'Değer boş olamaz' });
    const result = await verifyVapiApiKey(value.trim());
    return res.json({ success: result.ok, error: result.error });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Kullanıcı yeni bir key yazdıysa onu, yazmadıysa (input boşsa) zaten kayıtlı
// key'ini kullanır — böylece hem ilk kurulumda ("Kaydet"e basmadan önce) hem de
// daha sonra ("key zaten kayıtlı, sadece asistanı değiştirmek istiyorum") çalışır.
async function resolveApiKeyForListing(req: Request): Promise<string> {
  const bodyKey = (req.body as { apiKey?: string })?.apiKey?.trim();
  if (bodyKey) return bodyKey;
  const apiKey = await getUserVapiApiKey(req.userId!);
  if (!apiKey) throw new Error('Vapi API Key girilmemiş');
  return apiKey;
}

app.post('/api/settings/vapi-assistants', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const apiKey = await resolveApiKeyForListing(req);
    const [assistants, claimed] = await Promise.all([listAssistants(apiKey), idsClaimedByOthers('vapiAssistantId', req.userId!)]);
    // Başka bir danışmana bağlı asistanlar listede hiç görünmesin.
    return res.json({ success: true, data: (assistants as Array<{ id: string }>).filter(a => !claimed.has(String(a.id))) });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.post('/api/settings/vapi-phone-numbers', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const apiKey = await resolveApiKeyForListing(req);
    const [numbers, claimed] = await Promise.all([listPhoneNumbers(apiKey), idsClaimedByOthers('vapiPhoneNumberId', req.userId!)]);
    return res.json({ success: true, data: (numbers as Array<{ id: string }>).filter(n => !claimed.has(String(n.id))) });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Başka bir Vapi hesabındaki (kaynak) bir asistanın tam konfigürasyonunu, kendi
// (hedef) hesabında yepyeni bir asistan olarak oluşturur — model/ses/prompt/davranış
// hepsi kopyalanır, sadece webhook hedefin kendi hesabına göre ayrıca kurulur.
app.post('/api/settings/import-assistant', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { sourceApiKey, sourceAssistantId, newName } = req.body as {
      sourceApiKey: string; sourceAssistantId: string; newName?: string;
    };
    if (!sourceApiKey?.trim() || !sourceAssistantId?.trim()) {
      return res.status(400).json({ success: false, error: 'Kaynak Vapi API Key ve Assistant ID zorunlu' });
    }
    const targetCreds = await getUserVapiCredentials(req.userId!);
    if (!targetCreds) {
      return res.status(400).json({ success: false, error: 'Önce kendi Vapi API Key, Telefon Numarası ID bilgilerinizi kaydedin' });
    }

    const created = await importAssistant(sourceApiKey.trim(), sourceAssistantId.trim(), targetCreds.apiKey, newName);
    await setUserVapiCredentials(req.userId!, { assistantId: created.id });
    provisionWebhookIfReady(req.userId!).catch(err => console.warn('[Webhook] İçe aktarma sonrası otomatik kurulum hatası:', err));

    return res.json({ success: true, data: created });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── AYARLARIM — Arama saatleri + kişi başı eşzamanlı arama tavanı ──────────

app.get('/api/settings/calling-limits', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const user = await getUserById(req.userId!);
    if (!user) return res.status(404).json({ success: false, error: 'Kullanıcı bulunamadı' });
    return res.json({
      success: true,
      data: {
        maxConcurrentCalls: user.maxConcurrentCalls,
        callingHoursStart: user.callingHoursStart,
        callingHoursEnd: user.callingHoursEnd,
        duplicateCallProtectionDays: user.duplicateCallProtectionDays,
      },
    });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.put('/api/settings/calling-limits', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { callingHoursStart, callingHoursEnd, duplicateCallProtectionDays } = req.body as {
      callingHoursStart?: number | null; callingHoursEnd?: number | null; duplicateCallProtectionDays?: number;
    };
    const bothNull = callingHoursStart == null && callingHoursEnd == null;
    const bothSet  = callingHoursStart != null && callingHoursEnd != null
      && Number.isInteger(callingHoursStart) && Number.isInteger(callingHoursEnd)
      && callingHoursStart >= 0 && callingHoursStart <= 23 && callingHoursEnd >= 0 && callingHoursEnd <= 23;
    if (!bothNull && !bothSet) {
      return res.status(400).json({ success: false, error: 'Başlangıç ve bitiş saati ikisi birden 0-23 arası olmalı, ya da ikisi de boş bırakılmalı' });
    }
    await setUserCallingHours(req.userId!, callingHoursStart ?? null, callingHoursEnd ?? null);
    if (duplicateCallProtectionDays != null) {
      if (!Number.isInteger(duplicateCallProtectionDays) || duplicateCallProtectionDays < 1 || duplicateCallProtectionDays > 90) {
        return res.status(400).json({ success: false, error: 'Koruma süresi 1-90 gün arası olmalı' });
      }
      await setUserDuplicateCallProtection(req.userId!, duplicateCallProtectionDays);
    }
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── AYARLARIM — Maliyet takibi (ElevenLabs karakter başı ücret) ────────────
// Vapi'nin cost webhook'u BYO ElevenLabs'ta tts kalemini raporlamaz — kullanıcının
// kendi ElevenLabs planındaki gerçek $/1000-karakter oranını burada saklıyoruz,
// arama başına tahmini maliyet buna göre hesaplanıyor (bkz. generateSummaryForCall).

app.get('/api/settings/cost-config', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const user = await getUserById(req.userId!);
    if (!user) return res.status(404).json({ success: false, error: 'Kullanıcı bulunamadı' });
    return res.json({ success: true, data: { elevenLabsCostPer1k: user.elevenLabsCostPer1k } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.put('/api/settings/cost-config', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!canSeeCosts(req.user!.role)) return res.status(403).json({ success: false, error: 'admin_only' });
    const { elevenLabsCostPer1k } = req.body as { elevenLabsCostPer1k?: number | null };
    if (elevenLabsCostPer1k != null && (typeof elevenLabsCostPer1k !== 'number' || elevenLabsCostPer1k < 0)) {
      return res.status(400).json({ success: false, error: 'Geçersiz oran' });
    }
    await setUserElevenLabsRate(req.userId!, elevenLabsCostPer1k ?? null);
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── AYARLARIM — Asistan Ayarları (model/ses/transkripsiyon/davranış) ────────

app.get('/api/settings/assistant-config', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const creds = await resolveVapiCredsForAssistant(req.userId!);
    const data = await getAssistantConfig(creds.apiKey, creds.assistantId);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.put('/api/settings/assistant-config', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const creds = await resolveVapiCredsForAssistant(req.userId!);
    const patch = req.body as AssistantConfigPatch;
    await updateAssistantConfig(creds.apiKey, creds.assistantId, patch);
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.get('/api/settings/elevenlabs-voices', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const key = await getUserElevenLabsKey(req.userId!);
    const data = await listElevenLabsVoices(key);
    return res.json({ success: true, data });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Danışmanın seçtiği sesi, KENDİ script metniyle seslendirip döner — API key
// sunucuda kalır, tarayıcı sadece ses baytlarını alır (audio/mpeg).
app.post('/api/settings/voice-preview', requireUserAuth, perUserAiLimiter, async (req: Request, res: Response) => {
  try {
    const { voiceId, text } = req.body as { voiceId?: string; text?: string };
    if (!voiceId?.trim() || !text?.trim()) {
      return res.status(400).json({ success: false, error: 'Ses ve metin zorunlu' });
    }
    const key = await getUserElevenLabsKey(req.userId!);
    const audio = await generateVoicePreview(key, voiceId.trim(), text);
    res.set('Content-Type', 'audio/mpeg');
    res.set('Content-Length', String(audio.length));
    return res.send(audio);
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.get('/settings', requireUserAuth, (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'settings.html'));
});

// ─── ADMİN — Danışman (kullanıcı) yönetimi ───────────────────────────────────

app.get('/api/admin/users', requireAdmin, async (_req: Request, res: Response) => {
  try {
    return res.json({ success: true, data: await listUsers() });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Danışmanlar arası (cross-tenant) karşılaştırma — sadece admin görebilir, tek bir
// danışmanın /api/stats'ından FARKLI: burada GROUP BY user_id, herkes bir arada.
// Veri tutarlilik kontrolleri — muhasebe/ozet mantigi sessizce bozulursa burada
// gorunur. Hepsi 0 donmeli; 0 degilse mantiksal olarak imkansiz bir kayit var.
app.get('/api/admin/health', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const checks = await getDataHealth();
    const sorunlu = checks.filter(c => c.sorunlu !== 0);
    return res.json({ success: true, data: { checks, saglikli: sorunlu.length === 0, sorunlu } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/admin/stats', requireAdmin, async (req: Request, res: Response) => {
  try {
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : undefined;
    const dateTo   = typeof req.query.dateTo   === 'string' ? req.query.dateTo   : undefined;
    try { assertDateParam(dateFrom, 'dateFrom'); assertDateParam(dateTo, 'dateTo'); }
    catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
    const [rows, users] = await Promise.all([getAdminUserComparison(dateFrom, dateTo), listUsers()]);
    const userMap = new Map(users.map(u => [u.id, u]));
    const data = rows.map(r => ({
      ...r,
      email: userMap.get(r.userId)?.email ?? '—',
      name: userMap.get(r.userId)?.name ?? null,
    }));
    return res.json({ success: true, data });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Liste çakışması (overlap) izleme — sistem geneli soğuma kurallarının admin paneli
// (bkz. src/overlap.ts). days: pencere (1–90), varsayılan çevrilme soğuması süresi.
app.get('/api/admin/overlap', requireAdmin, async (req: Request, res: Response) => {
  try {
    const raw = parseInt(String(req.query.days ?? ''), 10);
    const days = Number.isFinite(raw) ? Math.min(90, Math.max(1, raw)) : (GLOBAL_DIALED_COOLDOWN_DAYS || 7);
    return res.json({ success: true, data: await getOverlapReport(days) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Yeni danışman oluşturulduğunda mümkün olan her yeri firma varsayılanıyla doldurur —
// sadece telefon numarası danışmana özel kalır, o admin/danışman tarafından Ayarlarım'dan
// elle atanır. Hiçbir DEFAULT_* env değişkeni tanımlı değilse (henüz kurulmamışsa) sessizce
// atlanır — hesap oluşturmayı bloklamaz, alanlar mevcut akışta olduğu gibi boş kalır.
async function provisionNewUserDefaults(userId: string, name?: string): Promise<void> {
  try {
    const defVapiKey       = process.env.DEFAULT_VAPI_API_KEY?.trim();
    const defVapiPublicKey = process.env.DEFAULT_VAPI_PUBLIC_KEY?.trim();
    const defElevenKey     = process.env.DEFAULT_ELEVENLABS_API_KEY?.trim();
    const defAnthropicKey  = process.env.DEFAULT_ANTHROPIC_API_KEY?.trim();

    if (defVapiKey)       await setUserVapiCredentials(userId, { apiKey: defVapiKey });
    if (defVapiPublicKey) await setUserVapiCredentials(userId, { publicKey: defVapiPublicKey });
    if (defElevenKey)     await setUserElevenLabsKey(userId, defElevenKey);
    if (defAnthropicKey)  await setUserAnthropicKey(userId, defAnthropicKey);

    if (defVapiKey) {
      try {
        // Var olan bir template asistanı klonlamak yerine sıfırdan oluşturuyoruz (bkz.
        // vapi.ts createDefaultAssistant) — DEFAULT_VAPI_ASSISTANT_ID'ye bağımlılık yok.
        const assistantName = (name?.trim() || 'Danışman') + ' Asistanı';
        const created = await createDefaultAssistant(defVapiKey, assistantName);
        await setUserVapiCredentials(userId, { assistantId: created.id });
        // Normal akışta phoneNumberId henüz yok (danışman Ayarlarım'dan kendisi seçer,
        // o an zaten tetiklenir — bkz. PUT /api/settings) — bu no-op olur. Ama phoneNumberId
        // bu noktada bir şekilde zaten set edilmişse (örn. ileride admin doğrudan atarsa)
        // webhook kurulumunun sunucu restart'ına kadar unutulmaması için savunma amaçlı.
        provisionWebhookIfReady(userId).catch(err => console.warn(`[Onboarding] Webhook ön-kurulumu atlandı (userId=${userId}):`, err));
      } catch (err) {
        console.warn(`[Onboarding] Varsayılan asistan oluşturulamadı (userId=${userId}):`, err);
      }
    }
  } catch (err) {
    console.warn(`[Onboarding] Varsayılan kimlik bilgileri kopyalanamadı (userId=${userId}):`, err);
  }

  try {
    await seedDefaultScenario(userId);
  } catch (err) {
    console.warn(`[Onboarding] Varsayılan senaryo oluşturulamadı (userId=${userId}):`, err);
  }
}

app.post('/api/admin/users', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { email, name, password, role } = req.body as {
      email: string; name?: string; password: string; role?: 'agent' | 'admin';
    };
    if (!email?.trim() || !password?.trim()) {
      return res.status(400).json({ success: false, error: 'E-posta ve geçici şifre zorunlu' });
    }
    // Admin rolü buradan verilmez (bootstrap ile tek admin) — sadece danışman/yönetici.
    if (role !== undefined && role !== 'agent' && (role as string) !== 'manager') {
      return res.status(400).json({ success: false, error: 'Rol agent veya manager olmalı' });
    }
    const user = await createUser({ email, name, passwordHash: await hashPassword(password), role });
    await provisionNewUserDefaults(user.id, user.name || undefined);
    return res.status(201).json({ success: true, data: await getUserById(user.id) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/admin/users/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { isActive, password, maxConcurrentCalls, name, role } = req.body as {
      isActive?: boolean; password?: string; maxConcurrentCalls?: number; name?: string; role?: string;
    };
    if (isActive !== undefined) await setUserActive(req.params.id, isActive);
    if (role !== undefined) {
      // Admin rolü buradan verilmez/alınmaz (bootstrap ile tek admin); sadece danışman ↔ yönetici.
      if (role !== 'agent' && role !== 'manager') return res.status(400).json({ success: false, error: 'Rol agent veya manager olmalı' });
      if (req.params.id === req.userId) return res.status(400).json({ success: false, error: 'Kendi rolünüzü değiştiremezsiniz' });
      await setUserRole(req.params.id, role);
    }
    if (password?.trim())      await setUserPassword(req.params.id, await hashPassword(password));
    if (maxConcurrentCalls !== undefined) {
      // 0/negatif girilirse kampanya motoru hiç slot açamaz ve kampanya sessizce
      // hiç ilerlemez; aşırı büyük değer Vapi hesap limitine çarpıp istekleri
      // boşa reddettirir. Kabul edilebilir aralığa sıkıştır.
      const n = Number(maxConcurrentCalls);
      if (!Number.isFinite(n) || n < 1 || n > 10) {
        return res.status(400).json({ success: false, error: 'Eşzamanlı arama sayısı 1 ile 10 arasında olmalı' });
      }
      await setUserMaxConcurrent(req.params.id, Math.round(n));
    }
    if (name !== undefined) {
      if (!name.trim()) return res.status(400).json({ success: false, error: 'Ad Soyad boş olamaz' });
      await setUserName(req.params.id, name);
    }
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Jeton (TL bakiyesi) yükleme/düzeltme — amount negatif de olabilir (hatalı
// yüklemeyi geri almak için). 1 jeton = 1 TL, dakika ücreti CALL_MINUTE_RATE_TRY.
app.post('/api/admin/users/:id/balance', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { amount, note } = req.body as { amount: number; note?: string };
    if (typeof amount !== 'number' || amount === 0 || !Number.isFinite(amount)) {
      return res.status(400).json({ success: false, error: 'Geçerli bir tutar girin (TL, 0 olamaz)' });
    }
    // Üst sınır — elle girilen bir fazladan sıfırın ("100000" yerine "1000000")
    // sessizce geçip muhasebeyi bozmasını engeller.
    if (Math.abs(amount) > 1_000_000) {
      return res.status(400).json({ success: false, error: 'Tek seferde en fazla 1.000.000 TL işlem yapılabilir' });
    }
    const type = amount > 0 ? 'topup' : 'adjustment';
    const newBalance = await adjustUserBalance(req.params.id, amount, type, note);
    return res.json({ success: true, data: { balanceTry: newBalance } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/admin', requireAdmin, (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'admin.html'));
});

// KRB veri yönetimi — Fizbot bağlantısı ve emsal denemesi danışman başına (her danışman girer);
// Databank içe aktarımı kartı sayfa içinde yalnızca admin'e gösterilir, API'si zaten requireAdmin.
app.get('/krb-admin', requireUserAuth, (_req: Request, res: Response) => {
  res.sendFile(path.join(__dirname, '..', 'public', 'krb-admin.html'));
});

// ─── SSE — kullanıcı başına yayın (bir danışman başkasının canlı güncellemesini görmez) ──

const sseClients = new Map<string, Set<Response>>();
// Bağlanan kullanıcının rolü — admin olmayana maliyet alanları yayınlanmaz
// (bkz. costVisibility.ts; cost-update olayı ve arama kayıtlarındaki costs).
const sseUserRole = new Map<string, string>();

function broadcast(userId: string, event: string, data: unknown): void {
  const clients = sseClients.get(userId);
  if (!clients?.size) return;
  if (!canSeeCosts(sseUserRole.get(userId))) {
    if (event === 'cost-update') return;
    data = stripCostFields(data);
  }
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  clients.forEach(c => { try { c.write(msg); } catch { clients.delete(c); } });
}
setKrbBroadcaster(broadcast);
setPracticeBroadcaster(broadcast);

app.get('/api/events', requireUserAuth, (req: Request, res: Response) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
            Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('event: connected\ndata: {}\n\n');

  const userId = req.userId!;
  if (!sseClients.has(userId)) sseClients.set(userId, new Set());
  sseClients.get(userId)!.add(res);
  sseUserRole.set(userId, req.user!.role);

  const heartbeat = setInterval(() => {
    try { res.write(': ping\n\n'); } catch { clearInterval(heartbeat); sseClients.get(userId)?.delete(res); }
  }, 30000).unref();

  req.on('close', () => { clearInterval(heartbeat); sseClients.get(userId)?.delete(res); });
});

// ─── VAPI: Arama başlat ───────────────────────────────────────────────────────

app.post('/api/call', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { customer, scenarioId } = req.body as VapiCallRequest;
    if (!customer?.name || !customer?.phone)
      return res.status(400).json({ success: false, error: 'Ad ve telefon zorunlu' });

    // Vapi E.164 bekler. İstemci (public/app.js cleanPhone) zaten normalize ediyor
    // ama sunucu buna güvenemez — API doğrudan çağrılırsa "0555..." gibi bir numara
    // Vapi'ye gider ve anlamsız bir 400 ile döner. Burada tek noktada normalize et.
    const normalizedPhone = normalizePhone(customer.phone);
    const phoneDigits = normalizedPhone.replace(/\D/g, '');
    if (!normalizedPhone.startsWith('+') || phoneDigits.length < 10 || phoneDigits.length > 15) {
      return res.status(400).json({ success: false, error: 'Telefon numarası geçersiz — ülke koduyla birlikte girin (örn. 0555 123 45 67).' });
    }
    customer.phone = normalizedPhone;

    if (await isPhoneBlocked(customer.phone)) {
      return res.status(403).json({ success: false, error: 'Bu numara ret listesinde — daha önce "bir daha aramayın" talebinde bulunmuş, aranamaz.' });
    }

    // Sistem geneli soğuma kuralları (30 gün görüşülmüş / 7 gün aranmış) YALNIZ toplu
    // aramada uygulanır (campaign.ts fillQueueInner). Tekli arama danışmanın bilinçli
    // kararıdır (Mustafa, 2026-12-16): burada kontrol yok, yalnız ret listesi.

    const balance = await getUserBalance(req.userId!);
    if (balance < CALL_MINUTE_RATE_TRY) {
      return res.status(402).json({ success: false, error: `Jeton bakiyeniz yetersiz (kalan: ${balance.toFixed(2)} TL) — en az ${CALL_MINUTE_RATE_TRY} TL gerekli` });
    }

    const creds    = await resolveVapiCreds(req.userId!);
    const scenario = scenarioId ? await getScenario(req.userId!, scenarioId) : null;
    const user     = await getUserById(req.userId!);
    // Açılış A/B varyantı — kampanya akışıyla aynı mantık (bkz. campaign.ts callContact).
    const opening = pickOpeningVariant(scenario);
    const agentName = user?.assistantName || 'Asistan';
    // Bakiye tavanı: arama, bakiyenin karşılayamayacağı dakikaya giremez.
    const affordable = maxAffordableSeconds(balance);
    const configured = await getAssistantMaxDurationSeconds(creds.apiKey, creds.assistantId);
    const vapiCall = await createVapiCall(creds, customer, buildCallPrompt(scenario, opening), {
      agentName,
      voiceModel: scenario?.voiceModel,
      voiceTuning: scenario?.voiceTuning,
      waitForGreeting: resolveWaitForGreeting(scenario, opening),
      variableOverrides: nameVariableValues(scenario, customerSpokenName(customer), agentName),
      maxDurationSeconds: affordable < configured ? affordable : undefined,
    });
    const record   = await createCall(req.userId!, vapiCall.id, customer, scenario?.id, scenario?.name,
      undefined, undefined, undefined, undefined, { openingVariantId: opening?.id });

    console.log(`[Vapi] Arama başlatıldı: ${vapiCall.id} → ${maskPhone(customer.phone)}`);
    return res.json({ success: true, data: { callId: vapiCall.id, recordId: record.callId } });
  } catch (err) {
    console.error('[API] /call hatası:', err);
    // Ham String(err) danışmana Vapi'nin İngilizce/kod-benzeri hatasını (hatta stack'ini)
    // gösteriyordu. Toplu aramada zaten kullanılan çeviriciden geçir — aynı hata aynı
    // Türkçe cümleyle görünsün.
    return res.status(500).json({ success: false, error: translateDialError(err) });
  }
});

// ─── PRATİK YAP (kitapçık senaryoları) ───────────────────────────────────────
// Danışman tarayıcıdan mikrofonla, AI'ın canlandırdığı satıcıyla listeleme masası pratiği yapar —
// bkz. src/practice/scenarios.ts (18 senaryo) ve src/practice/eval.ts (hakem). Mustafa'nın kararı
// (2026-11-25): pratik görüşmeler ŞİMDİLİK ÜCRETSİZ — bakiye kontrolü ve dakika ücreti yok.
// ?start=itiraz (varsayılan) → müşteri görüşmeyi hazır itiraz cümlesiyle açar (firstMessage);
// ?start=giris → danışman konuşmayı açar, itiraz konu masaya gelince gelir (eski akış).
app.get('/api/roleplay/assistant-overrides/:personaId', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const sc = getPracticeScenario(req.params.personaId);
    if (!sc) return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    const wanted = req.query.start === 'giris' ? 'giris' : 'itiraz';
    const { prompt, start, firstMessage } = personaPromptFor(sc, wanted);
    const creds = await resolveVapiCredsForAssistant(req.userId!);
    const user  = await getUserById(req.userId!);
    const assistantOverrides = await buildRoleplayAssistantOverrides(creds, withSpeechRules(prompt, start), user?.assistantName || undefined, sc.gender, undefined);
    if (firstMessage) {
      assistantOverrides.firstMessageMode = 'assistant-speaks-first';
      assistantOverrides.firstMessage = firstMessage;
    }
    return res.json({ success: true, data: { assistantId: creds.assistantId, assistantOverrides, start, firstMessage } });
  } catch (err) {
    console.error('[Practice] assistant-overrides hatası:', err);
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.post('/api/roleplay/register-call', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { vapiCallId, personaId } = req.body as { vapiCallId?: string; personaId?: string };
    if (!vapiCallId || !personaId) return res.status(400).json({ success: false, error: 'vapiCallId ve personaId zorunlu' });
    const sc = getPracticeScenario(personaId);
    if (!sc) return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    const existingOwner = await getCallOwnerUserId(vapiCallId);
    if (existingOwner) return res.json({ success: true, data: { alreadyRegistered: true } });
    const placeholderCustomer: CustomerInfo = { name: `Pratik — ${sc.book_ref} ${sc.title}`, phone: 'roleplay', region: '', notes: '', reference: '' };
    await createCall(req.userId!, vapiCallId, placeholderCustomer, undefined, undefined, undefined, undefined, true, sc.id);
    console.log(`[Practice] Kayıt: ${vapiCallId} → user=${req.userId} senaryo=${sc.id}`);
    return res.json({ success: true });
  } catch (err) {
    console.error('[Practice] register-call hatası:', err);
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.use('/api/practice', practiceRouter);

app.delete('/api/call/:vapiCallId', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const owner = await getCallOwnerUserId(req.params.vapiCallId);
    if (owner !== req.userId) return res.status(404).json({ success: false, error: 'Arama bulunamadı' });
    const creds = await resolveVapiCreds(req.userId!);
    await endVapiCall(creds.apiKey, req.params.vapiCallId);
    await updateCall(req.params.vapiCallId, { status: 'completed', endTime: new Date().toISOString() });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Ses kaydı: DB'deki ham recordingUrl HIPAA bucket'ında imzasız erişilemiyor —
// her istekte Vapi'den taze imzalı URL alıp tarayıcıyı oraya yönlendiriyoruz.
app.get('/api/calls/:vapiCallId/recording', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const owner = await getCallOwnerUserId(req.params.vapiCallId);
    if (owner !== req.userId) return res.status(404).json({ success: false, error: 'Kayıt bulunamadı' });
    const creds = await resolveVapiCreds(req.userId!);
    const url = await getSignedRecordingUrl(creds.apiKey, req.params.vapiCallId);
    if (!url) return res.status(404).json({ success: false, error: 'Kayıt bulunamadı' });
    return res.redirect(302, url);
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── VAPI: Webhook ────────────────────────────────────────────────────────────
// NOT: Bu blok /webhook/:userId'den ONCE gelmeli. Express rotalari sirayla
// eslestirir; ":userId" once tanimlanirsa "/webhook/fonzip" istegi
// ":userId=fonzip" olarak ona duser, Vapi secret'i tutmadigi icin
// "SPOOF ATTEMPT" diye reddedilir ve odeme bildirimi HIC islenmez
// (kartla yuklenen jeton bakiyeye yansimaz). Gercek production hatasiydi.
// Fonzip ödeme bildirimi — kart ile jeton yükleme tamamlandığında gelir. Vapi
// webhook'undaki gibi hemen 200 dönülür (Fonzip'in retry etmemesi için) — hem
// başarı hem hata/sahtekarlık durumunda, bilgi sızdırmamak için.
app.post('/webhook/fonzip', async (req: Request, res: Response) => {
  res.sendStatus(200);
  try {
    const valid = await verifyWebhookAuthToken(req.header('X-FZ-Auth-Token'));
    if (!valid) {
      console.warn('[Fonzip Webhook] SPOOF ATTEMPT (auth token uyuşmuyor)');
      return;
    }

    const { id, operation, status } = req.body as { id?: number; operation?: number; status?: number };
    // operation 2 = Subscription (aidat/borç), status 3 = başarılı ödeme
    if (operation !== 2 || status !== 3 || !id) return;

    const amount = await getDebtAmount(id);
    if (amount == null) return;

    const result = await creditFonzipTopup(String(id), amount);
    if (result.credited && result.userId) {
      broadcast(result.userId, 'balance-update', { balanceTry: await getUserBalance(result.userId) });
      console.log(`[Fonzip] Jeton yüklendi: userId=${result.userId}, tutar=${amount} TL, debtId=${id}`);
      return;
    }
    // Bildirimdeki id bizim borcumuzla eşleşmedi: ya ATS'nin gerçek aidat ödemesi (bizi
    // ilgilendirmez) ya da Fonzip ödemeyi FARKLI bir kayıt id'siyle bildirdi (bkz.
    // healPaidPendingTopups). İkisini ayırt etmenin tek güvenilir yolu bekleyen
    // borçlarımızın Fonzip'teki durumuna bakmak — ödenmiş olan varsa hemen kredile.
    for (const uid of await healPaidPendingTopups()) {
      broadcast(uid, 'balance-update', { balanceTry: await getUserBalance(uid) });
    }
  } catch (err) {
    console.error('[Fonzip Webhook] Hata:', err);
  }
});

// /webhook/:userId — birincil rota. Vapi'nin assistant.server ayarına
// provisionWebhookIfReady() tarafından otomatik yazılır. İki katmanlı doğrulama:
// (1) X-Vapi-Secret header, o kullanıcı için üretilmiş gizli anahtarla eşleşmeli
// (2) payload'daki assistantId, o kullanıcının kayıtlı assistantId'siyle eşleşmeli
// İkisi de tutmazsa istek sessizce (ama loglanarak) düşürülür — sahte istek başka
// bir danışmanın verisine yazamaz.
// META_APP_SECRET tanımlıysa X-Hub-Signature-256 ham gövde üzerinde doğrulanır;
// tanımlı değilse eski davranış (doğrulamasız) sürer, açılışta bir kez uyarılır.
const META_APP_SECRET = process.env.META_APP_SECRET?.trim() || '';
if (!META_APP_SECRET) {
  console.warn('[Webhook] META_APP_SECRET tanımlı değil — /webhook/meta imza doğrulaması YAPILMIYOR (sahte bildirim gereksiz senkron tetikleyebilir)');
}
function verifyMetaSignature(req: Request): boolean {
  const header = req.get('X-Hub-Signature-256') || '';
  const rawBody = (req as any).rawBody as Buffer | undefined;
  if (!header.startsWith('sha256=') || !rawBody) return false;
  const expected = Buffer.from(crypto.createHmac('sha256', META_APP_SECRET).update(rawBody).digest('hex'), 'utf8');
  const given = Buffer.from(header.slice('sha256='.length), 'utf8');
  return expected.length === given.length && crypto.timingSafeEqual(expected, given);
}

app.post('/webhook/meta', async (req: Request, res: Response) => {
  if (META_APP_SECRET && !verifyMetaSignature(req)) {
    console.warn('[Webhook] Meta SPOOF ATTEMPT (X-Hub-Signature-256 uyuşmuyor)');
    return res.sendStatus(403);
  }
  res.sendStatus(200);
  try {
    const entries = (req.body as any)?.entry as Array<{ id: string }> | undefined;
    for (const entry of entries || []) {
      const userId = await getUserIdByMetaPageId(entry.id);
      if (!userId) continue;
      const config = await getUserMetaConfig(userId);
      if (!config) continue;
      syncUserMetaLeadsNow(userId, config).catch(err => console.error('[Webhook] Meta anında senkron hatası:', err));
    }
  } catch (err) { console.error('[Webhook] Meta webhook hatası:', err); }
});

// '/webhook/<isim>' seklindeki OZEL rotalarin adlari. Bu rota ':userId' oldugu
// icin her seyi yakalar; ozel bir rota yanlislikla BUNDAN SONRA tanimlanirsa
// istegi sessizce bu blok yutar ve 'SPOOF ATTEMPT' diye reddeder.
// Gercek production hatasi: /webhook/fonzip boyle golgelenmisti ve kartla
// yuklenen jetonlar bakiyeye hic yansimiyordu. Liste, hatayi sessiz kalmak
// yerine aciga cikarir.
const RESERVED_WEBHOOK_NAMES = new Set(['fonzip', 'meta']);

app.post('/webhook/:userId', async (req: Request, res: Response) => {
  const routeUserId = req.params.userId;
  const payload = req.body as VapiWebhookPayload;

  // Ozel bir webhook adi buraya dustuyse rota sirasi bozulmus demektir --
  // sessizce 'SPOOF ATTEMPT' loglamak yerine sorunu adiyla soyle.
  if (RESERVED_WEBHOOK_NAMES.has(routeUserId)) {
    console.error(
      `[Webhook] ROTA SIRASI HATASI: '/webhook/${routeUserId}' istegi ':userId' rotasina dustu. ` +
      `'/webhook/${routeUserId}' tanimi '/webhook/:userId'den ONCE gelmeli (src/server.ts).`);
    return res.sendStatus(200);
  }

  // Doğrulama 200'den ÖNCE: sahte istek 403 alır (sessiz 200 değil). Doğrulama tek
  // bir DB okuması — Vapi'nin zaman aşımına girmesi için çok kısa; gerçek işleme
  // (özet, ücretlendirme) 200 döndükten sonra arka planda devam eder.
  try {
    // getUserVapiCredentials DEĞİL: o phoneNumberId'yi de zorunlu tutup yoksa null
    // döner. Telefon numarası seçmemiş (sadece Roleplay Pratik yapan) bir danışmanın
    // TÜM webhook'ları bu yüzden "SPOOF ATTEMPT" olarak düşüyordu — ücretlendirme,
    // transkript ve özetin hiç işlenmemesinin gerçek sebebi buydu.
    const creds = await getUserWebhookVerification(routeUserId);
    const secretHeader = req.get('X-Vapi-Secret') || '';
    const assistantId = (payload?.message?.call as any)?.assistantId;

    if (!creds || !creds.serverSecret || !timingSafeEqualStr(secretHeader, creds.serverSecret)) {
      console.warn(`[Webhook] SPOOF ATTEMPT (secret uyuşmuyor): userId=${routeUserId}`);
      return res.sendStatus(403);
    }
    if (assistantId && creds.assistantId && assistantId !== creds.assistantId) {
      console.warn(`[Webhook] SPOOF ATTEMPT (assistantId uyuşmuyor): userId=${routeUserId} assistantId=${assistantId}`);
      return res.sendStatus(403);
    }
  } catch (err) {
    console.error('[Webhook] Doğrulama hatası:', err);
    return res.sendStatus(500);
  }
  res.sendStatus(200);

  trackWebhook(handleWebhook(payload, routeUserId).catch(console.error));
});

// Eski, doğrulamasız POST /webhook rotası KALDIRILDI — her danışmanın asistanı
// provisionWebhookIfReady ile /webhook/:userId'ye bağlı; sahipsiz/imzasız bir
// webhook'un başkasının kaydına yazabilmesi kabul edilemezdi.

// Sabit zamanlı string karşılaştırması (uzunluk farklıysa da sızdırmaz).
function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
}

// ─── Graceful shutdown ───────────────────────────────────────────────────────
// Webhook'lar Vapi'ye hızlı yanıt vermek için hemen 200 dönüyor, DB yazımı
// (handleWebhook) arka planda fire-and-forget devam ediyor. Bir deploy/restart
// TAM O ANDA gelirse, henüz DB'ye yazılmamış bir sonuç (örn. "tamamlandı") kaybolup
// gidiyordu — reboot sonrası o kişi hâlâ "bekliyor" görünüp TEKRAR aranıyordu.
// Gerçek olay: arka arkaya deploy'lar sırasında birkaç kişi 15dk arayla iki kez
// arandı, ikisi de "tamamlandı" olarak kapandı. Çözüm: kapanış sinyali gelince yeni
// bağlantı almayı durdur, devam eden webhook'ların bitmesini bekle, SONRA çık.
const inFlightWebhooks = new Set<Promise<unknown>>();
function trackWebhook(p: Promise<unknown>): void {
  inFlightWebhooks.add(p);
  p.finally(() => inFlightWebhooks.delete(p));
}

let shuttingDown = false;
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  setShuttingDown(); // kampanya motoru (fillQueue) yeni arama başlatmayı bırakır
  console.log(`\n[Shutdown] ${signal} alındı — ${inFlightWebhooks.size} bekleyen webhook işlemi tamamlanana kadar bekleniyor...`);
  httpServer?.close();

  // Railway'in SIGTERM → SIGKILL arası tanıdığı süreden kısa tutulmalı, aksi halde
  // process zaten zorla öldürülür ve bu bekleme hiç işe yaramaz.
  const DRAIN_TIMEOUT_MS = 8_000;
  await Promise.race([
    Promise.allSettled([...inFlightWebhooks]),
    new Promise<void>(resolve => setTimeout(resolve, DRAIN_TIMEOUT_MS)),
  ]);

  if (inFlightWebhooks.size > 0) {
    console.warn(`[Shutdown] ${inFlightWebhooks.size} işlem ${DRAIN_TIMEOUT_MS / 1000}sn içinde bitmedi, yine de kapatılıyor.`);
  } else {
    console.log('[Shutdown] Tüm işlemler tamamlandı, kapatılıyor.');
  }
  // Havuzu düzgün kapat — yarım kalan bağlantı Postgres tarafında "idle in
  // transaction" olarak asılı kalmasın. Takılırsa 3 sn sonra yine de çık.
  await Promise.race([
    pool.end().catch(err => console.warn('[Shutdown] pool.end hatası:', err)),
    new Promise<void>(resolve => setTimeout(resolve, 3_000)),
  ]);
  process.exit(0);
}
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT',  () => gracefulShutdown('SIGINT'));

async function handleWebhook(payload: VapiWebhookPayload, routeUserId: string): Promise<void> {
  const msg = payload?.message;
  if (!msg?.type) return;

  const vapiCallId = msg.call?.id;
  console.log(`[Webhook] ${msg.type}${vapiCallId ? ` | ${vapiCallId}` : ''}`);

  // SSE yayını kullanıcı bazlı olduğu için aramanın sahibini bir kez çözüyoruz.
  let ownerId = vapiCallId ? await getCallOwnerUserId(vapiCallId) : null;

  // Kiracı izolasyonu: /webhook/A rotasından gelen bir istek, B'ye ait bir arama
  // kaydına (aynı Vapi hesabı paylaşılıyorsa olabilir) ASLA yazamaz.
  if (ownerId && ownerId !== routeUserId) {
    console.warn(`[Webhook] Kiracı uyuşmazlığı: call=${vapiCallId} sahibi=${ownerId} rota=${routeUserId} — yok sayıldı`);
    return;
  }

  // Roleplay Pratik web araması tarayıcıdan başlar; register-call isteği (ağ/sekme
  // kapanması) hiç gelmemişse kayıt yok demektir. Rapor geldiğinde kaydı rota
  // kullanıcısı adına pratik olarak oluştur — aksi halde konuşulan dakikalar HİÇ
  // ücretlendirilmiyordu (bakiye düşmeden pratik yapılabiliyordu).
  if (msg.type === 'end-of-call-report' && vapiCallId && !ownerId) {
    const placeholder: CustomerInfo = { name: 'Pratik', phone: '', region: '', notes: '', reference: '' };
    await createCall(routeUserId, vapiCallId, placeholder, undefined, undefined, undefined, undefined, true);
    ownerId = routeUserId;
    console.log(`[Webhook] Kayıtsız arama ${vapiCallId} pratik olarak user=${routeUserId} adına oluşturuldu`);
  }

  const emit = (event: string, data: unknown) => { if (ownerId) broadcast(ownerId, event, data); };

  switch (msg.type) {

    case 'call-started':
      if (!vapiCallId) break;
      await updateCall(vapiCallId, { status: 'in-progress' });
      emit('call-started', { vapiCallId });
      break;

    case 'transcript':
      if (!vapiCallId || msg.transcriptType !== 'final' || !msg.transcript || !msg.role) break;
      // Asistan metnindeki ses etiketlerini ([brisk, warm] …) canlı akışa da
      // temizlenmiş gönder — appendTranscript kayıt tarafını zaten temizliyor.
      const entryText = msg.role === 'assistant' ? stripAudioTags(msg.transcript) : msg.transcript;
      if (!entryText) break;
      const entry = { role: msg.role, text: entryText, timestamp: new Date().toISOString() };
      await appendTranscript(vapiCallId, entry);
      emit('transcript', { vapiCallId, ...entry });
      break;

    case 'cost-update': {
      if (!vapiCallId) break;
      const costs = parseCosts(msg.costs, msg.cost);
      if (costs) {
        await updateCosts(vapiCallId, costs);
        emit('cost-update', { vapiCallId, costs });
      }
      break;
    }

    case 'end-of-call-report': {
      if (!vapiCallId) break;
      // Vapi end-of-call-report'ta startedAt/endedAt/durationSeconds raporun KENDİ üst
      // alanlarıdır; msg.call içindeki kopya webhook'ta çoğu zaman boş gelir (UAT bulgu 7:
      // çalma süresi faturalanıyordu). Önce üst alanlar, sonra call, sonra bizim kayıt.
      const endedAt   = msg.endedAt || msg.call?.endedAt || new Date().toISOString();
      const endReason = msg.endedReason || msg.call?.endedReason;
      const recording = msg.recordingUrl || msg.artifact?.recordingUrl;
      const newCosts  = parseCosts(msg.costs, msg.cost);

      // Mevcut kaydı bir kez oku — transcript karşılaştırma + cost merge için
      const existing = await readCall(vapiCallId);
      const existingTranscriptLen = existing?.transcript?.length ?? 0;

      // Tekrar eden rapor (Vapi retry / deploy sırasında çift teslim): kayıt zaten
      // bu rapor tarafından sonuçlandırılmışsa HİÇBİR ŞEYİ yeniden işleme — özet
      // tekrar üretilmesin, aday/kampanya tekrar güncellenmesin, ücretlendirme
      // denenmesin. "Bu rapor tarafından" ayrımı önemli: call-ended fallback'i ya da
      // danışmanın elle kapatması (DELETE /api/call/:id) da endTime+status yazar ama
      // endedReason/duration yazmaz — o durumda asıl rapor yine işlenmeli (ücret!).
      if (existing?.endTime && existing.status && existing.status !== 'in-progress'
          && ((existing as { endedReason?: string }).endedReason != null || existing.duration != null)) {
        console.log(`[Webhook] end-of-call-report: ${vapiCallId} zaten sonuçlanmış (${existing.status}), tekrar işlenmedi`);
        break;
      }

      // Vapi'nin kendi duration alanı güvenilir gelmiyor (neredeyse hiç dolu gelmiyor) —
      // başlangıç/bitiş saatlerinden hesaplayıp fallback kullanıyoruz. Bu değer artık
      // sadece istatistiklerde değil, dakika bazlı jeton ücretlendirmesinde de kullanılıyor,
      // bu yüzden güvenilir olması kritik. Vapi'nin startedAt'i (gerçek bağlantı anı)
      // bizim kayıt anımızdan (startTime = REST isteği) daha doğru — çalma süresi
      // ücretlendirilmesin.
      let duration: number | undefined =
        (msg.durationSeconds != null && Number.isFinite(Number(msg.durationSeconds)))
          ? Math.max(0, Math.round(Number(msg.durationSeconds)))
          : msg.call?.duration;
      const startRef = msg.startedAt || msg.call?.startedAt || existing?.startTime;
      const durationSource = duration != null ? 'durationSeconds' : (msg.startedAt || msg.call?.startedAt) ? 'startedAt' : 'startTime(fallback)';
      if (duration == null && startRef) {
        duration = Math.max(0, Math.round((new Date(endedAt).getTime() - new Date(startRef).getTime()) / 1000));
      }
      if (durationSource === 'startTime(fallback)') {
        console.warn(`[Webhook] ${vapiCallId} süre kaynağı: istek anı (startedAt yok) — çalma süresi dahil olabilir`);
      }

      // hasUserSpeech: artifact.messages'ta veya streaming transcript'te user rolünde mesaj var mı?
      const artifactHasUserSpeech = !!(msg.artifact?.messages as any[] | undefined)?.some(m => {
        const role = String(m?.role || '').toLowerCase();
        const text = m?.message || m?.content || m?.text || '';
        return role === 'user' && String(text).trim().length > 0;
      });
      const streamingHasUserSpeech = !!existing?.transcript?.some(t => t.role === 'user');
      const hasUserSpeech = artifactHasUserSpeech || streamingHasUserSpeech;

      const status = endedReasonToStatus(endReason, { hasUserSpeech });

      console.log(`[Webhook] end-of-call-report → endedReason: "${endReason}" → status: "${status}" | süre: ${duration ?? '?'}s | userSpoke: ${hasUserSpeech}`);

      // Transcript: Artifact, streaming'den daha fazla geçerli mesaj içeriyorsa güncelle.
      // Aksi takdirde gerçek zamanlı gelen streaming transcript korunur.
      if (msg.artifact?.messages?.length) {
        // Vapi artifact.messages: role 'bot' | 'user' | 'system' | 'tool_calls' vb.
        // 'bot' = assistant. system/tool mesajlarını atla, geri kalanı normalize et.
        const validMessages = (msg.artifact.messages as any[]).flatMap(m => {
          const rawRole = String(m.role || '').toLowerCase();
          const normalizedRole: 'assistant' | 'user' | null =
            (rawRole === 'bot' || rawRole === 'assistant') ? 'assistant' :
            (rawRole === 'user') ? 'user' : null;
          if (!normalizedRole) return [];
          const text: string = m.message || m.content || m.text || '';
          if (!text.trim().length) return [];
          return [{ ...m, role: normalizedRole, text }];
        });

        if (validMessages.length > existingTranscriptLen) {
          await updateCall(vapiCallId, { transcript: [] } as any);
          for (const m of validMessages) {
            await appendTranscript(vapiCallId, {
              role: m.role as 'assistant' | 'user',
              text: m.text,
              timestamp: new Date(m.time || m.timestamp || Date.now()).toISOString(),
            });
          }
          console.log(`[Webhook] ${vapiCallId} transcript artifact'tan yazıldı (${validMessages.length} > ${existingTranscriptLen})`);
        } else {
          console.log(`[Webhook] ${vapiCallId} streaming transcript korundu (${existingTranscriptLen} >= ${validMessages.length})`);
        }
      } else {
        // console.warn(`[Webhook] ${vapiCallId} artifact.messages yok — streaming transcript korundu`);
      }

      // Cost merge: cost-update ile biriken değerleri sıfırlamadan güncelle
      const mergedCosts = newCosts ? mergeCosts(existing?.costs, newCosts) : undefined;

      await updateCall(vapiCallId, {
        status, endTime: endedAt, duration,
        endedReason: endReason,
        recordingUrl: recording,
        ...(mergedCosts ? { costs: mergedCosts } : {}),
      } as any);

      emit('call-ended', { vapiCallId, endedReason: endReason, duration, status });
      // Kampanya kişi durumunu (arıyor→tamamlandı vb.) DB'ye yazan asıl mekanizma
      // budur — fire-and-forget bırakılırsa tam bu anda bir deploy/restart gelirse
      // yazım kaybolup kişi "bekliyor" görünmeye devam eder ve TEKRAR aranır (gerçek
      // olay: birkaç kişi arka arkaya deploy'lar sırasında iki kez arandı). handleWebhook
      // zaten trackWebhook() ile korunuyor — bunu await etmek onu da o korumanın içine alır.
      await onCampaignCallEnded(vapiCallId, status, duration, endReason).catch(console.error);
      // Özet yalnızca gerçekten bağlanan aramalar için: meşgul/cevapsız/bağlanamadı
      // aramalarda konuşma yok, transcript hiç gelmeyecek — eskiden bunlar için de
      // 3 deneme (30 sn) yapılıp danışmana "özet alınamadı" uyarısı gidiyordu; 2000
      // kişilik bir listede aramaların yarısı meşgul çıkınca ekran uyarıyla doluyordu
      // (Zeynep, 2026-11-18). Bu aramalar için özet olmaması hata değil, beklenen durum.
      if (status === 'completed') {
        if (existing?.isPractice) evaluatePracticeCall(vapiCallId).catch(console.error);
        else generateSummaryForCall(vapiCallId).catch(console.error);
      }

      // Jeton ücretlendirmesi — sadece gerçekten bağlanıp konuşulan aramalar için
      // (cevapsız/meşgul/hata durumlarında dakika ücreti alınmaz). chargeForCall
      // aynı vapiCallId için iki kez çağrılsa bile (webhook tekrarı) DB seviyesinde
      // korumalı, ikinci kez düşülmez.
      if (ownerId && status === 'completed' && duration && duration > 0
          && !existing?.isPractice) {
        try {
          const charged = await chargeForCall(ownerId, vapiCallId, duration);
          if (charged) broadcast(ownerId, 'balance-update', { balanceTry: await getUserBalance(ownerId) });
        } catch (err) {
          console.error('[Billing] Jeton ücretlendirme hatası:', err);
        }
      }
      break;
    }

    case 'call-ended': {
      if (!vapiCallId) break;
      const existing    = await readCall(vapiCallId);
      const alreadyDone = existing?.status && existing.status !== 'in-progress';
      const newReason   = msg.endedReason || msg.call?.endedReason;
      const s2 = newReason
        ? endedReasonToStatus(newReason)
        : alreadyDone ? existing!.status : 'failed';

      if (!alreadyDone) {
        // end-of-call-report henüz gelmedi — fallback olarak güncelle
        await updateCall(vapiCallId, { status: s2, endTime: new Date().toISOString() } as any);
        emit('call-ended', { vapiCallId, endedReason: newReason, status: s2 });
        onCampaignCallEnded(vapiCallId, s2, undefined, newReason).catch(console.error);
      } else {
        // end-of-call-report zaten işledi — sadece SSE gönder (broadcast zaten yapıldı)
        console.log(`[Webhook] call-ended: ${vapiCallId} zaten işlendi (${existing!.status}), atlanıyor`);
      }
      break;
    }
  }
}

// Vapi'nin farklı formatlarda gönderebileceği cost değerini güvenli şekilde sayıya çevir.
// item.cost bazen number, bazen nested object olabilir.
function extractCost(raw: unknown): number {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? raw : 0;
  }
  if (raw && typeof raw === 'object') {
    // Nested object'ten bilinen alanları dene
    const obj = raw as Record<string, unknown>;
    for (const key of ['cost', 'value', 'amount', 'total', 'price']) {
      const v = obj[key];
      if (typeof v === 'number' && Number.isFinite(v)) return v;
    }
  }
  return 0;
}

function parseCosts(costsArr?: VapiCostItem[], totalFallback?: number) {
  if (!costsArr?.length && !totalFallback) return null;
  const c = { vapi: 0, twilio: 0, llm: 0, tts: 0, stt: 0, anthropic: 0, total: 0 };
  if (costsArr?.length) {
    costsArr.forEach(item => {
      // extractCost: hem sayı hem nested-object formatlarını güvenle handle eder
      const cost = extractCost(item.cost);
      // Vapi farklı versiyonlarında type isimleri değişebiliyor — hepsini kapsa
      switch (item.type) {
        case 'vapi':
          c.vapi += cost; break;
        case 'transport':
        case 'telephony':
        case 'twilio':
          c.twilio += cost; break;
        case 'model':
        case 'llm':
          c.llm += cost; break;
        case 'voice':
        case 'tts':
          c.tts += cost; break;
        case 'transcriber':
        case 'stt':
          c.stt += cost; break;
        // analysisCost, knowledgeBase vb. → toplama ekle, kırılımda yok
      }
      c.total += cost;
    });
    // Toplam sıfırsa (tüm cost'lar bilinmeyen tip) fallback kullan
    if (c.total === 0 && totalFallback) c.total = totalFallback;
  } else if (totalFallback) {
    c.total = totalFallback;
  }
  // Her alanı normalleştir: NaN/Infinity → 0, sonra 6 ondalık yuvarlama
  const normalize = (v: number) => Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : 0;
  c.vapi   = normalize(c.vapi);
  c.twilio = normalize(c.twilio);
  c.llm    = normalize(c.llm);
  c.tts    = normalize(c.tts);
  c.stt    = normalize(c.stt);
  c.total  = normalize(c.total);
  return c;
}

function mergeCosts(
  existing: CallCosts | undefined,
  incoming: { vapi: number; twilio: number; llm: number; tts: number; stt: number; total: number },
): CallCosts {
  // anthropic Vapi'nin raporunda hiç yer almaz (biz ayrıca hesaplıyoruz) — bu yüzden
  // her zaman existing'den korunmalı, aksi halde bir sonraki Vapi webhook'u (örn. tekrar
  // eden end-of-call-report) onu sessizce sıfırlardı. tts de aynı sebeple: Vapi BYO
  // ElevenLabs'ta 0 raporlar, bizim tahminimiz existing'de duruyorsa o korunur.
  const vapi      = incoming.vapi      || existing?.vapi      || 0;
  const twilio    = incoming.twilio    || existing?.twilio    || 0;
  const llm       = incoming.llm       || existing?.llm       || 0;
  const tts       = incoming.tts       || existing?.tts       || 0;
  const stt       = incoming.stt       || existing?.stt       || 0;
  const anthropic = existing?.anthropic || 0;
  // Toplamı alanlardan yeniden hesapla — iki farklı olayın raporladığı bağımsız
  // "total" değerlerinden max() almak yerine, gerçekten birleştirilen alanlarla tutarlı olur.
  const total = Math.round((vapi + twilio + llm + tts + stt + anthropic) * 1e6) / 1e6;
  return { vapi, twilio, llm, tts, stt, anthropic, total };
}

// Özet üretiminde kullanılacak gerçek senaryo promptunu çözer:
// 1) Arama özel bir senaryoya bağlıysa (lokal scenarios tablosu) → onun promptu
// 2) Değilse → Vapi'deki canlı (base) asistan promptu (cache'li, 5dk TTL)
// Böylece analiz kriterleri her zaman aramada GERÇEKTEN kullanılan script'e göre uyum sağlar.
async function resolveScenarioPromptForSummary(userId: string, record: CallRecord): Promise<string | null> {
  if (record.scenarioId) {
    try {
      const scenario = await getScenario(userId, record.scenarioId);
      if (scenario?.systemPrompt) return scenario.systemPrompt;
    } catch (err) {
      console.warn('[AI] Senaryo promptu alınamadı, Vapi canlı promptuna düşülüyor:', err);
    }
  }
  try {
    const creds = await getUserVapiCredentials(userId);
    if (!creds) return null;
    const { systemPrompt } = await getAssistantSystemPrompt(creds.apiKey, creds.assistantId);
    return systemPrompt || null;
  } catch (err) {
    console.warn('[AI] Vapi canlı asistan promptu alınamadı:', err);
    return null;
  }
}

// Özet (Claude) üretildikten sonra gerçek Anthropic maliyetini ve — asistanın
// konuştuğu karakter sayısından — tahmini ElevenLabs maliyetini kaydeder.
// tts sadece Vapi'nin hiç raporlamadığı (BYO ElevenLabs'ta hep 0 gelen) durumda
// dolduruluyor — Vapi gerçekten bir voice cost raporlarsa onun üzerine yazılmaz.
async function applyDerivedCosts(
  vapiCallId: string, ownerId: string, record: CallRecord, usage: { costUsd: number },
): Promise<void> {
  const patch: Partial<CallCosts> = { anthropic: usage.costUsd };
  if (!record.costs?.tts) {
    const owner = await getUserById(ownerId);
    const assistantChars = record.transcript
      .filter(t => t.role === 'assistant')
      .reduce((sum, t) => sum + t.text.length, 0);
    const ttsEstimate = estimateTtsCost(assistantChars, owner?.elevenLabsCostPer1k);
    if (ttsEstimate > 0) patch.tts = ttsEstimate;
  }
  await updateCosts(vapiCallId, patch);
}

async function generateSummaryForCall(vapiCallId: string, attempt = 1): Promise<void> {
  const record = await readCall(vapiCallId);
  if (!record) return;

  if (!record.transcript.length) {
    if (attempt <= 3) {
      const waitMs = attempt * 5000; // 5s, 10s, 15s
      console.log(`[AI] ${vapiCallId} transcript henüz hazır değil — ${waitMs / 1000}s bekleyip tekrar denenecek (deneme ${attempt}/3)`);
      setTimeout(() => generateSummaryForCall(vapiCallId, attempt + 1).catch(console.error), waitMs);
      return;
    }
    console.warn(`[AI] ${vapiCallId} transcript boş, özet oluşturulamadı`);
    // Sessizce vazgeçmek danışmanı "özet neden hiç gelmedi?" sorusuyla baş başa
    // bırakıyordu — sebebi (konuşma kaydı boş) açıkça bildir.
    const emptyOwnerId = await getCallOwnerUserId(vapiCallId);
    if (emptyOwnerId) {
      broadcast(emptyOwnerId, 'summary-error', {
        vapiCallId,
        error: 'Görüşme metni alınamadığı için özet oluşturulamadı (görüşme çok kısa sürmüş ya da ses kaydı boş olabilir).',
      });
    }
    return;
  }

  const ownerId = await getCallOwnerUserId(vapiCallId);
  if (!ownerId) { console.warn(`[AI] ${vapiCallId} sahibi bulunamadı, özet atlandı`); return; }

  // Çift tetiğin deterministik kolu — özet başarısız olsa bile çalışır (bkz. dncList.ts
  // detectDncRequest). Yalnızca ilk denemede; tekrar denemelerde aynı transkript.
  if (attempt === 1) {
    const matched = detectDncRequest(record.transcript);
    if (matched) {
      addToDoNotCallList(record.customerPhone, `Müşteri: "${matched}"`, 'keyword_detected', ownerId, vapiCallId)
        .then(() => {
          console.warn(`[DNC] ${maskPhone(record.customerPhone)} global ret listesine eklendi (kalıp tespiti, arama: ${vapiCallId})`);
          broadcast(ownerId, 'dnc-added', { phone: record.customerPhone, vapiCallId });
        })
        .catch(err => console.error('[DNC] Ret listesine ekleme hatası:', err));
    }
  }

  try {
    const anthropicKey = await getUserAnthropicKey(ownerId);
    const history = record.transcript.map(t => ({ role: t.role, content: t.text }));
    const scenarioPrompt = await resolveScenarioPromptForSummary(ownerId, record);
    const { summary, usage } = await generateCallSummary(anthropicKey, record.customerInfo, history, scenarioPrompt);
    await saveCallSummary(vapiCallId, summary);
    await applyDerivedCosts(vapiCallId, ownerId, record, usage);
    broadcast(ownerId, 'summary-ready', { vapiCallId, summary });
    // Kampanya kişisi bir Aday'a (leadId) bağlıysa onCampaignSummaryReady sonucu
    // doğrudan o lead'e yazar — aşağıdaki telefon-eşleştirmeli upsert'i atla, yoksa
    // aynı arama için ikinci/bağlantısız bir aday oluşuyordu.
    let leadHandledByCampaign = false;
    try {
      leadHandledByCampaign = await onCampaignSummaryReady(vapiCallId, summary);
    } catch (err) { console.error('[Campaign] onCampaignSummaryReady hatası:', err); }
    if (summary.beni_aramayin_talebi) {
      addToDoNotCallList(record.customerPhone, summary.ret_nedeni || summary.ozet, 'ai_detected', ownerId, vapiCallId)
        .then(() => {
          console.warn(`[DNC] ${maskPhone(record.customerPhone)} global ret listesine eklendi (AI tespiti, arama: ${vapiCallId})`);
          broadcast(ownerId, 'dnc-added', { phone: record.customerPhone, vapiCallId });
        })
        .catch(err => console.error('[DNC] Ret listesine ekleme hatası:', err));
    }
    // RLM birleşimi Faz 5: arama sonucu → Aday (Lead) — bkz. leads.ts
    // upsertLeadFromCallOutcome'daki asimetrik-risk yorumu (sadece ileri taşır).
    // Pratik görüşmelerinin (telefon yok) ve lead'e bağlı kampanya kişilerinin aday
    // oluşturmasına gerek yok.
    if (!leadHandledByCampaign && !record.isPractice && record.customerPhone) {
      upsertLeadFromCallOutcome(
        ownerId, record.customerPhone, record.customerName, vapiCallId,
        summary.randevu_alindi, summary.ilgi_seviyesi, summary.ozet, summary.mulk_tipi,
      ).catch(err => console.error('[Leads] Arama sonucu → aday birleşimi hatası:', err));
    }
    console.log(`[AI] Özet hazır: ${vapiCallId} (Anthropic: $${usage.costUsd.toFixed(4)})`);
  } catch (err) {
    console.error(`[AI] Özet hatası (deneme ${attempt}/3):`, err);
    // Önceden tek denemede vazgeçiliyordu: geçici bir API hatası ya da modelin
    // bozuk JSON döndürmesi özeti KALICI olarak kaybettiriyordu (prod'da 7 günde
    // 9 arama böyle özetsiz kaldı). Transkript elimizde olduğu için tekrar
    // denemek bedava sayılır — sadece Anthropic çağrısı tekrarlanır.
    if (attempt < 3) {
      const waitMs = attempt * 10_000; // 10s, 20s
      setTimeout(() => generateSummaryForCall(vapiCallId, attempt + 1).catch(console.error), waitMs);
      return;
    }
    broadcast(ownerId, 'summary-error', { vapiCallId, error: toClientError(err) });
  }
}

// ─── BUGÜN + GÖREVLER (CRM Faz 1, bkz. src/tasks.ts) ─────────────────────────

app.get('/api/today', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getTodayDigest(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/tasks', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const scope = String(req.query.scope || 'open') as TaskScope;
    if (!['today', 'overdue', 'upcoming', 'open', 'done'].includes(scope)) {
      return res.status(400).json({ success: false, error: 'Geçersiz kapsam' });
    }
    return res.json({ success: true, data: await listTasks(req.userId!, scope) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/tasks', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { leadId, title, kind, dueAt, note } = req.body as { leadId?: string; title?: string; kind?: TaskKind; dueAt?: string; note?: string };
    if (!title?.trim()) return res.status(400).json({ success: false, error: 'Görev başlığı zorunlu' });
    const due = dueAt ? new Date(dueAt) : istanbulAt(0, 18);
    if (Number.isNaN(due.getTime())) return res.status(400).json({ success: false, error: 'Geçersiz tarih' });
    if (kind && !['call', 'whatsapp', 'meeting', 'other'].includes(kind)) return res.status(400).json({ success: false, error: 'Geçersiz görev türü' });
    if (leadId) {
      const lead = await getLead(req.userId!, leadId);
      if (!lead) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    }
    const task = await createTask(req.userId!, { leadId: leadId || null, title, kind, dueAt: due, note: note?.trim() || null, source: 'manual' });
    return res.status(201).json({ success: true, data: task });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/tasks/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { done, snoozeUntil, title, dueAt, note, kind } = req.body as {
      done?: boolean; snoozeUntil?: string; title?: string; dueAt?: string; note?: string | null; kind?: TaskKind;
    };
    let ok = true;
    if (done === true) ok = await completeTask(req.userId!, req.params.id);
    else if (snoozeUntil) {
      const until = new Date(snoozeUntil);
      if (Number.isNaN(until.getTime())) return res.status(400).json({ success: false, error: 'Geçersiz erteleme tarihi' });
      ok = await snoozeTask(req.userId!, req.params.id, until);
    } else {
      const patch: { title?: string; dueAt?: Date; note?: string | null; kind?: TaskKind } = {};
      if (title !== undefined) { if (!title.trim()) return res.status(400).json({ success: false, error: 'Başlık boş olamaz' }); patch.title = title; }
      if (dueAt !== undefined) { const d = new Date(dueAt); if (Number.isNaN(d.getTime())) return res.status(400).json({ success: false, error: 'Geçersiz tarih' }); patch.dueAt = d; }
      if (note !== undefined)  patch.note = note;
      if (kind !== undefined)  { if (!['call', 'whatsapp', 'meeting', 'other'].includes(kind)) return res.status(400).json({ success: false, error: 'Geçersiz görev türü' }); patch.kind = kind; }
      ok = await updateTask(req.userId!, req.params.id, patch);
    }
    if (!ok) return res.status(404).json({ success: false, error: 'Görev bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/tasks/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const ok = await deleteTask(req.userId!, req.params.id);
    if (!ok) return res.status(404).json({ success: false, error: 'Görev bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── TAKİP LİSTESİ ───────────────────────────────────────────────────────────

app.get('/api/followup', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.userId!;
    // Her grup için yalnızca ilgili satırları çek — tüm tabloyu belleğe almak yerine SQL filtresi
    const [randevuRes, geriRes, beklemeRes, manuelRes, cevapsiziRes] = await Promise.all([
      pool.query(
        `SELECT data FROM calls
         WHERE user_id = $1 AND (data->'summary'->>'randevu_alindi')::boolean = true
         ORDER BY start_time DESC NULLS LAST`,
        [userId],
      ),
      pool.query(
        `SELECT data FROM calls
         WHERE user_id = $1 AND data->'summary'->>'tavsiye_edilen_aksiyon' = 'Ara'
           AND status != 'in-progress'
         ORDER BY start_time DESC NULLS LAST`,
        [userId],
      ),
      pool.query(
        `SELECT data FROM calls
         WHERE user_id = $1 AND data->'summary'->>'tavsiye_edilen_aksiyon' = 'Bekleme listesine al'
           AND status != 'in-progress'
         ORDER BY start_time DESC NULLS LAST`,
        [userId],
      ),
      pool.query(
        `SELECT data FROM calls
         WHERE user_id = $1 AND (data->>'followUp')::boolean = true
         ORDER BY start_time DESC NULLS LAST`,
        [userId],
      ),
      // Cevapsız: her numaranın en son araması + retry count (aynı kiracı içinde)
      pool.query(
        `WITH latest AS (
           SELECT DISTINCT ON (data->>'customerPhone')
             data,
             (data->>'customerPhone') AS phone
           FROM calls
           WHERE user_id = $1
           ORDER BY data->>'customerPhone', start_time DESC NULLS LAST
         ),
         retry_counts AS (
           SELECT (data->>'customerPhone') AS phone, COUNT(*)::int AS cnt
           FROM calls
           WHERE user_id = $1 AND status IN ('no-answer','busy')
           GROUP BY phone
         )
         SELECT l.data, COALESCE(r.cnt, 1) AS retry_count
         FROM latest l
         LEFT JOIN retry_counts r ON r.phone = l.phone
         WHERE l.data->>'status' IN ('no-answer','busy')
         ORDER BY retry_count ASC, (l.data->>'startTime') DESC`,
        [userId],
      ),
    ]);

    const ilgiRank: Record<string, number> = { yüksek: 3, orta: 2, düşük: 1, yok: 0 };
    const byIlgi = (a: any, b: any) =>
      (ilgiRank[b.summary?.ilgi_seviyesi ?? 'yok'] ?? 0) -
      (ilgiRank[a.summary?.ilgi_seviyesi ?? 'yok'] ?? 0);

    const manuelTakip     = manuelRes.rows.map(r => r.data).sort(byIlgi);
    const geriAranacaklar = geriRes.rows.map(r => r.data).sort(byIlgi);
    const cevapsizilar    = cevapsiziRes.rows.map(r => ({ ...r.data, retryCount: Number(r.retry_count) }));

    // "Bugün kimi aramalıyım" — üç ayrı listeyi (manuel/sıcak lead/cevapsız) TEK,
    // şeffaf skorlu sıralamada birleştirir. Skor sebep-görünür: kaynak ağırlığı +
    // ilgi seviyesi + (cevapsızlarda) deneme sayısı cezası. Aynı kişi (telefon)
    // birden fazla listede geçebilir — en yüksek skorlu görünümü tutulur.
    function priorityScore(c: any, source: string): number {
      let score = source === 'manuel' ? 100 : source === 'ara' ? 70 : 40;
      const ilgi = c.summary?.ilgi_seviyesi;
      if (ilgi === 'yüksek') score += 15;
      else if (ilgi === 'orta') score += 10;
      else if (ilgi === 'düşük') score += 5;
      if (source === 'cevapsiz' && c.retryCount) score -= Math.min(15, (c.retryCount - 1) * 5);
      return score;
    }

    const priorityCandidates = [
      ...manuelTakip.map(c => ({ c, source: 'manuel', label: 'Manuel Takip' })),
      ...geriAranacaklar.map(c => ({ c, source: 'ara', label: 'Sıcak Lead' })),
      ...cevapsizilar.map(c => ({ c, source: 'cevapsiz', label: (c as any).status === 'meşgul' ? 'Meşgul' : 'Cevapsız' })),
    ];

    const byPhone = new Map<string, any>();
    for (const { c, source, label } of priorityCandidates) {
      const score = priorityScore(c, source);
      const existing = byPhone.get(c.customerPhone);
      if (!existing || score > existing._priorityScore) {
        byPhone.set(c.customerPhone, { ...c, _prioritySource: source, _priorityLabel: label, _priorityScore: score });
      }
    }
    const oncelikliListe = Array.from(byPhone.values()).sort((a, b) => b._priorityScore - a._priorityScore);

    return res.json({
      success: true,
      data: {
        randevuAlanlar:  randevuRes.rows.map(r => r.data),
        geriAranacaklar,
        beklemeListesi:  beklemeRes.rows.map(r => r.data).sort(byIlgi),
        manuelTakip,
        cevapsizilar,
        oncelikliListe,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── ARAMALAR ─────────────────────────────────────────────────────────────────

app.get('/api/calls', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { dateFrom, dateTo, randevu, ilgi, aksiyon, status, scenarioId, limit } = req.query as Record<string, string>;
    try { assertDateParam(dateFrom, 'dateFrom'); assertDateParam(dateTo, 'dateTo'); }
    catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
    // Liste transkript metnini taşımaz (transcriptCount döner) ve en çok `limit`
    // (varsayılan 500, üst sınır 2000) kayıt getirir — bkz. calls.ts getAllCalls.
    const filters: CallFilters = { dateFrom, dateTo, randevu, ilgi, aksiyon, status, scenarioId, limit: limit ? Number(limit) : undefined };
    return res.json({ success: true, data: await getAllCalls(req.userId!, filters) });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.get('/api/calls/:id', requireUserAuth, wrap(async (req: Request, res: Response) => {
  const record = await readCallForUser(req.userId!, req.params.id);
  if (!record) return res.status(404).json({ success: false, error: 'Arama bulunamadı' });
  return res.json({ success: true, data: record });
}));

app.patch('/api/calls/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { notes, followUp } = req.body as { notes?: string; followUp?: boolean };
    const updates: Record<string, unknown> = {};
    if (notes    !== undefined) updates.notes    = notes;
    if (followUp !== undefined) updates.followUp = followUp;
    const record = await updateCallForUser(req.userId!, req.params.id, updates as any);
    if (!record) return res.status(404).json({ success: false, error: 'Arama bulunamadı' });
    return res.json({ success: true, data: record });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.post('/api/generate-summary', requireUserAuth, perUserAiLimiter, async (req: Request, res: Response) => {
  try {
    const { vapiCallId } = req.body as { vapiCallId: string };
    const record = await readCallForUser(req.userId!, vapiCallId);
    if (!record) return res.status(404).json({ success: false, error: 'Arama bulunamadı' });
    const anthropicKey = await getUserAnthropicKey(req.userId!);
    const history = record.transcript.map(t => ({ role: t.role, content: t.text }));
    const scenarioPrompt = await resolveScenarioPromptForSummary(req.userId!, record);
    const { summary, usage } = await generateCallSummary(anthropicKey, record.customerInfo, history, scenarioPrompt);
    await saveCallSummary(vapiCallId, summary);
    await applyDerivedCosts(vapiCallId, req.userId!, record, usage);
    return res.json({ success: true, data: summary });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── İSTATİSTİK ──────────────────────────────────────────────────────────────

app.get('/api/stats', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const dateFrom   = typeof req.query.dateFrom   === 'string' ? req.query.dateFrom   : undefined;
    const dateTo     = typeof req.query.dateTo     === 'string' ? req.query.dateTo     : undefined;
    const scenarioId = typeof req.query.scenarioId === 'string' ? req.query.scenarioId : undefined;
    try { assertDateParam(dateFrom, 'dateFrom'); assertDateParam(dateTo, 'dateTo'); }
    catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
    return res.json({ success: true, data: await getStats(req.userId!, { dateFrom, dateTo, scenarioId }) });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── Kredi / abonelik bilgisi (Vapi + ElevenLabs) ─────────────────────────────
app.get('/api/credits', requireUserAuth, wrap(async (req: Request, res: Response) => {
  const elevenlabsKey = await getUserElevenLabsKey(req.userId!);
  const [vapi, elevenlabs] = await Promise.all([
    getVapiCredit(),
    getElevenLabsCredit(elevenlabsKey),
  ]);
  return res.json({ success: true, data: { vapi, elevenlabs } });
}));

// ─── JETON (TL bakiyesi) ──────────────────────────────────────────────────────
app.get('/api/billing', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const [balanceTry, transactions] = await Promise.all([
      getUserBalance(req.userId!),
      listCreditTransactions(req.userId!, 50),
    ]);
    return res.json({ success: true, data: { balanceTry, ratePerMinute: CALL_MINUTE_RATE_TRY, transactions, fonzipEnabled: isFonzipConfigured() } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Kredi kartıyla kendi kendine jeton yükleme — Fonzip'te bir borç açar, danışmanı
// Fonzip'in kendi hosted ödeme sayfasına yönlendirecek linki döner. Kart bilgisi hiçbir
// zaman bize uğramaz; ödeme tamamlanınca bakiye POST /webhook/fonzip ile kredilenir.
const MIN_TOPUP_TRY = 50;
app.post('/api/billing/topup', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!isFonzipConfigured()) {
      return res.status(400).json({ success: false, error: 'Kart ile yükleme şu an yapılandırılmamış' });
    }
    const { amount } = req.body as { amount: number };
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < MIN_TOPUP_TRY) {
      return res.status(400).json({ success: false, error: `En az ${MIN_TOPUP_TRY} TL girin` });
    }
    const user = await getUserById(req.userId!);
    if (!user?.email) return res.status(400).json({ success: false, error: 'Hesabınızda e-posta tanımlı değil' });

    const fonzipUserId = await resolveFonzipUserId(req.userId!, user.name || user.email, user.email);

    // Danışman aynı talebi tekrar açarsa (örn. bir önceki sekmeyi kapatıp tekrar denedi)
    // aynı tutar için ikinci bir borç açmak yerine mevcut bekleyen borcun linkini tekrar
    // ver — Fonzip kaydında gereksiz tekrarlanan borç birikmesin.
    let debtId: number | string | undefined;
    try {
      const pending = await findPendingTopup(req.userId!);
      if (pending) {
        const details = await getDebtDetails(pending.fonzipDebtId);
        if (details && details.status === 1 && details.amount === amount) {
          debtId = pending.fonzipDebtId;
        }
      }
    } catch (err) {
      console.warn('[Fonzip] Bekleyen borç kontrolü başarısız, yeni borç açılacak:', err);
    }
    if (!debtId) {
      debtId = await createTopupDebt(fonzipUserId, amount, `PropCall Jeton Yükleme — ${user.email}`);
      await createPendingFonzipTopup(req.userId!, String(debtId), amount);
    }
    const link = await generateTopupLink(fonzipUserId);

    return res.json({ success: true, data: { link } });
  } catch (err) {
    console.error('[Fonzip] Topup hatası:', err);
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── CSV EXPORT ───────────────────────────────────────────────────────────────

app.get('/api/export', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { dateFrom, dateTo, randevu, ilgi, aksiyon, status, scenarioId } = req.query as Record<string, string>;
    const filters: CallFilters = { dateFrom, dateTo, randevu, ilgi, aksiyon, status, scenarioId };
    const csv = await exportCSV(req.userId!, filters, { includeCosts: canSeeCosts(req.user!.role) });
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="propcall-export.csv"' });
    return res.send('﻿' + csv);
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── RANDEVULAR ──────────────────────────────────────────────────────────────

app.get('/api/appointments', requireUserAuth, async (req: Request, res) => {
  try { return res.json({ success: true, data: await getAllAppointments(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/appointments', requireUserAuth, async (req: Request, res) => {
  try {
    const { customerName, customerPhone, date, time, address, notes } = req.body;
    if (!customerName || !date || !time)
      return res.status(400).json({ success: false, error: 'Ad, tarih ve saat zorunlu' });
    return res.status(201).json({ success: true, data: await saveAppointment(req.userId!, { customerName, customerPhone, date, time, address, notes }) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/appointments/:id', requireUserAuth, async (req: Request, res) => {
  try {
    if (!await deleteAppointment(req.userId!, req.params.id))
      return res.status(404).json({ success: false, error: 'Randevu bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/appointments/:id/outcome', requireUserAuth, async (req: Request, res) => {
  try {
    const { outcome, outcomeNote } = req.body as { outcome?: string; outcomeNote?: string };
    if (outcome !== 'pending' && outcome !== 'won' && outcome !== 'lost')
      return res.status(400).json({ success: false, error: "outcome 'pending'|'won'|'lost' olmalı" });
    const updated = await setAppointmentOutcome(req.userId!, req.params.id, outcome, outcomeNote);
    if (!updated) return res.status(404).json({ success: false, error: 'Randevu bulunamadı' });
    return res.json({ success: true, data: updated });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── ADAYLAR (LEADS) ─────────────────────────────────────────────────────────
// RLM birleşimi Faz 1: manuel CRUD + Kanban aşama geçişi + aktivite geçmişi.
// Meta Lead Ads / WhatsApp / arama-sonucu entegrasyonları sonraki fazlarda eklenecek.

app.get('/api/leads', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getAllLeads(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/leads/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const lead = await getLead(req.userId!, req.params.id);
    if (!lead) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: lead });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Fırsat alanları (CRM Faz 2) — gövdede düz alanlar olarak gelir; sanitizeDealFields
// (leads.ts) doğrular. Doğrulama hatası 400, DB hatası 500.
function pickDealFields(body: Record<string, unknown>): DealFieldsInput {
  const out: DealFieldsInput = {};
  for (const k of ['dealType', 'propertyType', 'propertyLocation', 'propertyM2', 'priceExpectation', 'authority'] as const) {
    if (k in body) (out as any)[k] = body[k];
  }
  return out;
}
const isValidationError = (err: unknown) =>
  err instanceof Error && /Geçersiz|zorunlu|sayı olmalı/.test(err.message);

app.post('/api/leads', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { firstName, lastName, email, phone, notes, tags, region, reference } = req.body as {
      firstName?: string; lastName?: string; email?: string; phone?: string; notes?: string; tags?: string[];
      region?: string; reference?: string;
    };
    if (!firstName?.trim()) return res.status(400).json({ success: false, error: 'Ad zorunlu' });
    const lead = await createLead(req.userId!, {
      firstName, lastName, email, phone, notes, tags, region, reference, source: 'MANUAL', deal: pickDealFields(req.body),
    });
    return res.status(201).json({ success: true, data: lead });
  } catch (err) {
    if (isValidationError(err)) return res.status(400).json({ success: false, error: (err as Error).message });
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.patch('/api/leads/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { firstName, lastName, email, phone, notes, tags, whatsappIgnored, region, reference } = req.body as {
      firstName?: string; lastName?: string | null; email?: string | null; phone?: string | null;
      notes?: string | null; tags?: string[]; whatsappIgnored?: boolean; region?: string | null; reference?: string | null;
    };
    const lead = await updateLead(req.userId!, req.params.id, {
      firstName, lastName, email, phone, notes, tags, whatsappIgnored, region, reference, deal: pickDealFields(req.body),
    });
    if (!lead) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: lead });
  } catch (err) {
    if (isValidationError(err)) return res.status(400).json({ success: false, error: (err as Error).message });
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// Eski aşama kodları (QUALIFIED/VIEWING/OFFER) kabul edilip yeni hunideki karşılığına
// çevrilir. LOST için lostReason zorunlu — istemci modal açmadan gönderirse 400.
app.patch('/api/leads/:id/stage', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { stage, lostReason, lostNote } = req.body as { stage?: string; lostReason?: string | null; lostNote?: string | null };
    if (!stage || !isKnownLeadStage(stage)) {
      return res.status(400).json({ success: false, error: `stage şunlardan biri olmalı: ${LEAD_STAGES.join(', ')}` });
    }
    const target = normalizeLeadStage(stage);
    if (target === 'LOST' && (!lostReason || !LOST_REASONS.includes(lostReason as any))) {
      return res.status(400).json({ success: false, error: 'Kayıp nedeni zorunlu', code: 'LOST_REASON_REQUIRED' });
    }
    const lead = await setLeadStage(req.userId!, req.params.id, target, { lostReason: lostReason as any, lostNote });
    if (!lead) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: lead });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/leads/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!await deleteLead(req.userId!, req.params.id))
      return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── CRM Faz 4: huni raporu + ekip görünümü ────────────────────────────────
app.get('/api/reports/funnel', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const days = Number(req.query.days) || 30;
    return res.json({ success: true, data: await getFunnelReport(req.userId!, days) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/team/overview', requireManager, async (_req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getTeamOverview() }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/team/funnel/:userId', requireManager, async (req: Request, res: Response) => {
  try {
    const days = Number(req.query.days) || 30;
    return res.json({ success: true, data: await getFunnelReport(req.params.userId, days) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Sabah özetinin metnini önizle (göndermeden) — ayarlar sayfasındaki "Örnek gör" için.
app.get('/api/reports/morning-preview', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: { text: await buildMorningSummaryText(req.userId!, req.user?.name ?? null) } }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/leads/:id/timeline', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const events = await getLeadTimeline(req.userId!, req.params.id);
    if (!events) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: events });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/leads/:id/activities', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!(await getLead(req.userId!, req.params.id))) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: await getLeadActivities(req.userId!, req.params.id) });
  }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// CSV/Excel içe aktarma — hiçbir şey yazmaz, sadece hangi satırların yeni,
// hangilerinin mevcut bir adayla (telefon numarasıyla) çakıştığını hesaplar.
app.post('/api/leads/import/preview', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { rows } = req.body as { rows?: ImportRow[] };
    if (!Array.isArray(rows) || !rows.length)
      return res.status(400).json({ success: false, error: 'İçe aktarılacak satır listesi zorunlu' });
    return res.json({ success: true, data: await previewImportConflicts(req.userId!, rows) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Danışmanın çakışma çözümlerini (güncelle/atla/yeni-oluştur) uygulayıp gerçekten yazar.
app.post('/api/leads/import/commit', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { newRows, resolutions, importSource, tags } = req.body as {
      newRows?: ImportRow[]; resolutions?: ImportResolution[]; importSource?: string | null; tags?: string[];
    };
    const result = await commitImportResolutions(
      req.userId!, newRows || [], resolutions || [], importSource?.trim() || null, tags || [],
    );
    return res.json({ success: true, data: result });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Seçilen adayları Toplu Arama'nın kampanya motoruna beslenebilecek şekle çevirir —
// leadId'yi de taşır ki arama sonucu AYNI lead'e yazılabilsin (bkz. campaign.ts).
app.post('/api/leads/to-campaign-contacts', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { leadIds } = req.body as { leadIds?: string[] };
    if (!Array.isArray(leadIds) || !leadIds.length)
      return res.status(400).json({ success: false, error: 'Aday seçimi zorunlu' });
    const leads = (await Promise.all(leadIds.map(id => getLead(req.userId!, id)))).filter((l): l is Lead => !!l);
    return res.json({ success: true, data: leadsToCampaignContacts(leads) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── AKILLI PLAN — belirli gün/saat penceresinde otomatik kampanya açıp kapatan
// zamanlayıcı (bkz. smartPlans.ts). Kendi dialer'ı yok — mevcut kampanya motorunu
// arka planda tetikler, danışman elle her gün "Başlat"a basmak zorunda kalmaz. ───

app.get('/api/smart-plans', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await listSmartPlans(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Plan kaydetmeden önce "bu kural şu an kaç kişiye denk geliyor" önizlemesi —
// hiçbir şey yazmaz, sadece querySegment'ı çalıştırıp sayıyı döner.
app.post('/api/smart-plans/preview-segment', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { segmentRule } = req.body as { segmentRule?: SegmentRule };
    if (!segmentRule?.type) return res.status(400).json({ success: false, error: 'Hedef kitle kuralı zorunlu' });
    const leads = await querySegment(req.userId!, segmentRule);
    return res.json({ success: true, data: { count: leads.length } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/smart-plans', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const input = req.body as CreateSmartPlanInput;
    if (!input.name?.trim()) return res.status(400).json({ success: false, error: 'Plan adı zorunlu' });
    if (!Array.isArray(input.daysOfWeek) || !input.daysOfWeek.length)
      return res.status(400).json({ success: false, error: 'En az bir gün seçilmeli' });
    if (input.windowStartHour == null || input.windowEndHour == null)
      return res.status(400).json({ success: false, error: 'Saat aralığı zorunlu' });
    if (!input.segmentRule?.type)
      return res.status(400).json({ success: false, error: 'Hedef kitle (segment) seçimi zorunlu' });
    return res.status(201).json({ success: true, data: await createSmartPlan(req.userId!, input) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/smart-plans/:id/status', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { status } = req.body as { status?: 'active' | 'paused' | 'archived' };
    if (!status || !['active', 'paused', 'archived'].includes(status))
      return res.status(400).json({ success: false, error: 'Geçersiz durum' });
    const plan = await updateSmartPlanStatus(req.userId!, req.params.id, status);
    if (!plan) return res.status(404).json({ success: false, error: 'Plan bulunamadı' });
    return res.json({ success: true, data: plan });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/smart-plans/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!await deleteSmartPlan(req.userId!, req.params.id))
      return res.status(404).json({ success: false, error: 'Plan bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/leads/:id/notes', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { note } = req.body as { note?: string };
    if (!note?.trim()) return res.status(400).json({ success: false, error: 'Not boş olamaz' });
    const activity = await addLeadActivity(req.userId!, req.params.id, 'NOTE', { note: note.trim() });
    if (!activity) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.status(201).json({ success: true, data: activity });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── META LEAD ADS ───────────────────────────────────────────────────────────
// RLM birleşimi Faz 2: danışman Meta Business'tan aldığı Page Access Token'ı elle
// bağlar (Vapi/ElevenLabs key deseniyle aynı) — tam OAuth akışı kapsam dışı.

app.get('/api/settings/meta', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const config = await getUserMetaConfig(req.userId!);
    return res.json({ success: true, data: config ? { pageId: config.pageId, pageName: config.pageName, lastSyncAt: config.lastSyncAt, connected: true } : { connected: false } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/settings/meta', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { pageId, pageAccessToken } = req.body as { pageId?: string; pageAccessToken?: string };
    if (!pageId?.trim() || !pageAccessToken?.trim())
      return res.status(400).json({ success: false, error: 'Page ID ve Page Access Token zorunlu' });

    // Token'ı doğrula ve sayfa adını çek — geçersiz token'lar kaydedilmeden önce yakalanır.
    const verifyResp = await fetch(`https://graph.facebook.com/v19.0/${pageId.trim()}?fields=name&access_token=${pageAccessToken.trim()}`);
    const verifyData: any = await verifyResp.json().catch(() => ({}));
    if (!verifyResp.ok) {
      return res.status(400).json({ success: false, error: verifyData?.error?.message || 'Meta token doğrulanamadı' });
    }

    await setUserMetaConfig(req.userId!, pageId.trim(), verifyData.name || '', pageAccessToken.trim());
    return res.json({ success: true, data: { pageId: pageId.trim(), pageName: verifyData.name || '' } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/settings/meta', requireUserAuth, async (req: Request, res: Response) => {
  try { await clearUserMetaConfig(req.userId!); return res.json({ success: true }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/meta/sync', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const config = await getUserMetaConfig(req.userId!);
    if (!config) return res.status(400).json({ success: false, error: 'Meta hesabınız bağlı değil' });
    await syncUserMetaLeadsNow(req.userId!, config);
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── WHATSAPP (TWILIO) ───────────────────────────────────────────────────────
// RLM birleşimi Faz 3-4: hesap bağlantısı, şablon yönetimi, tekil/toplu mesaj gönderimi.

app.get('/api/settings/whatsapp', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const config = await getUserWhatsappConfig(req.userId!);
    return res.json({ success: true, data: config ? { accountSid: config.accountSid, whatsappNumber: config.whatsappNumber, connected: true } : { connected: false } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/settings/whatsapp', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { accountSid, authToken, whatsappNumber } = req.body as { accountSid?: string; authToken?: string; whatsappNumber?: string };
    if (!accountSid?.trim() || !authToken?.trim() || !whatsappNumber?.trim())
      return res.status(400).json({ success: false, error: 'Account SID, Auth Token ve WhatsApp numarası zorunlu' });
    await setUserWhatsappConfig(req.userId!, accountSid.trim(), authToken.trim(), whatsappNumber.trim());
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/settings/whatsapp', requireUserAuth, async (req: Request, res: Response) => {
  try { await clearUserWhatsappConfig(req.userId!); return res.json({ success: true }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/whatsapp/templates', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getAllTemplates(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/whatsapp/templates', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { name, category, body, variables } = req.body as { name?: string; category?: string; body?: string; variables?: string[] };
    if (!name?.trim() || !body?.trim()) return res.status(400).json({ success: false, error: 'Ad ve metin zorunlu' });
    const template = await createTemplate(req.userId!, name, (category as any) || 'MARKETING', body, variables || []);
    return res.status(201).json({ success: true, data: template });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/whatsapp/templates/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { name, body, variables } = req.body as { name?: string; body?: string; variables?: string[] };
    const template = await updateTemplate(req.userId!, req.params.id, { name, body, variables });
    if (!template) return res.status(404).json({ success: false, error: 'Şablon bulunamadı' });
    return res.json({ success: true, data: template });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/whatsapp/templates/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!await deleteTemplate(req.userId!, req.params.id)) return res.status(404).json({ success: false, error: 'Şablon bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/whatsapp/templates/:id/submit', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await submitTemplate(req.userId!, req.params.id) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/leads/:id/messages', requireUserAuth, async (req: Request, res: Response) => {
  try {
    if (!(await getLead(req.userId!, req.params.id))) return res.status(404).json({ success: false, error: 'Aday bulunamadı' });
    return res.json({ success: true, data: await getMessagesForLead(req.userId!, req.params.id) });
  }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/leads/:id/messages', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { body, channel, mediaUrl } = req.body as { body?: string; channel?: 'TWILIO' | 'PERSONAL'; mediaUrl?: string };
    if (!body?.trim() && !mediaUrl?.trim()) return res.status(400).json({ success: false, error: 'Mesaj boş olamaz' });
    const message = await sendSingleMessage(req.userId!, req.params.id, body?.trim() || '', channel || 'TWILIO', mediaUrl?.trim() || undefined);
    return res.status(201).json({ success: true, data: message });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── ŞAHSİ WHATSAPP (Baileys/WhatsApp Web) — SADECE bire-bir kullanım ───────
// bkz. whatsappPersonal.ts başındaki kısıt notu: toplu gönderim buradan ASLA yapılmaz.

app.post('/api/whatsapp/personal/connect', requireUserAuth, async (req: Request, res: Response) => {
  try {
    connectPersonalWhatsapp(req.userId!).catch(err => console.error('[whatsapp-personal] Bağlantı hatası:', err));
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/whatsapp/personal/status', requireUserAuth, (req: Request, res: Response) => {
  return res.json({ success: true, data: getPersonalStatus(req.userId!) });
});

app.post('/api/whatsapp/personal/disconnect', requireUserAuth, async (req: Request, res: Response) => {
  try { await disconnectPersonalWhatsapp(req.userId!); return res.json({ success: true }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/whatsapp/inbox', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getInbox(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/whatsapp/campaigns', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getAllCampaigns(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/whatsapp/campaigns/preview', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { filter } = req.body as { filter?: { stages?: string[]; sources?: string[] } };
    return res.json({ success: true, data: { count: await previewCampaignRecipients(req.userId!, filter || {}) } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/whatsapp/campaigns', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { name, templateId, filter, variableMap } = req.body as {
      name?: string; templateId?: string; filter?: any; variableMap?: Record<string, string>;
    };
    if (!name?.trim() || !templateId) return res.status(400).json({ success: false, error: 'Ad ve şablon zorunlu' });
    const campaign = await createCampaign(req.userId!, name, templateId, filter || {}, variableMap || {});
    return res.status(201).json({ success: true, data: campaign });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/whatsapp/campaigns/:id/send', requireUserAuth, async (req: Request, res: Response) => {
  try { return res.json({ success: true, data: await sendCampaign(req.userId!, req.params.id) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Twilio inbound webhook — Twilio WhatsApp Sender ayarında bu URL kayıtlı olmalı.
// Vapi webhook'undaki gibi userId URL'de — Twilio'nun tek bir global callback'i
// desteklememesi (her numara kendi webhook URL'ini alabilir) buna izin veriyor.
// Twilio imza doğrulaması: X-Twilio-Signature = base64(HMAC-SHA1(authToken,
// tamUrl + sıralı(formAlanı+değer)...)). Doğrulama yapılmadan önce HERKES
// /webhook/whatsapp/<userId>'ye sahte gelen mesaj/teslimat durumu yazabiliyordu.
// URL, Twilio'nun çağırdığı URL ile birebir aynı olmalı — proxy arkasında
// req.protocol/host güvenilmez, APP_URL varsa o kullanılır.
async function verifyTwilioSignature(req: Request, userId: string): Promise<boolean> {
  const config = await getUserWhatsappConfig(userId);
  if (!config?.authToken) return false; // yapılandırılmamış kullanıcı için webhook kabul edilmez
  const header = req.get('X-Twilio-Signature') || '';
  if (!header) return false;
  // Twilio imzayı KENDİ kayıtlı URL'iyle üretir; o URL APP_URL de olabilir, Railway
  // alan adı da (host başlığı). İkisini de deneriz — biri tutarsa gerçek Twilio'dur.
  const bases = new Set<string>();
  if (process.env.APP_URL) bases.add(process.env.APP_URL.replace(/\/+$/, ''));
  if (req.get('host')) bases.add(`https://${req.get('host')}`);
  const body = (req.body && typeof req.body === 'object') ? req.body as Record<string, unknown> : {};
  const bodyPart = Object.keys(body).sort().map(k => k + String(body[k] ?? '')).join('');
  const given = Buffer.from(header, 'utf8');
  for (const base of bases) {
    const payload = `${base}${req.originalUrl}` + bodyPart;
    const expected = Buffer.from(crypto.createHmac('sha1', config.authToken).update(payload, 'utf8').digest('base64'), 'utf8');
    if (expected.length === given.length && crypto.timingSafeEqual(expected, given)) return true;
  }
  return false;
}

app.post('/webhook/whatsapp/:userId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyTwilioSignature(req, req.params.userId))) {
      console.warn(`[Webhook] WhatsApp inbound SPOOF ATTEMPT (Twilio imzası uyuşmuyor): userId=${req.params.userId}`);
      return res.sendStatus(403);
    }
  } catch (err) { console.error('[Webhook] WhatsApp imza doğrulama hatası:', err); return res.sendStatus(403); }
  res.sendStatus(200);
  try {
    const { From, Body, MessageSid } = req.body as { From?: string; Body?: string; MessageSid?: string };
    if (!From || !MessageSid) return;
    await recordInboundMessage(req.params.userId, From, Body || '', MessageSid);
  } catch (err) { console.error('[Webhook] WhatsApp inbound hatası:', err); }
});

// Twilio teslimat/okundu durumu — sendWhatsAppMessage() gönderirken StatusCallback
// olarak bu URL'i veriyor (bkz. whatsapp.ts). MessageStatus: queued/sent/delivered/
// read/undelivered/failed — büyük harfe çevrilip whatsapp_messages.status'a yazılır.
// userId gövdede değil URL'de olduğu için tenant izolasyonu WHERE user_id = $ ile korunur.
app.post('/webhook/whatsapp/status/:userId', async (req: Request, res: Response) => {
  try {
    if (!(await verifyTwilioSignature(req, req.params.userId))) {
      console.warn(`[Webhook] WhatsApp status SPOOF ATTEMPT (Twilio imzası uyuşmuyor): userId=${req.params.userId}`);
      return res.sendStatus(403);
    }
  } catch (err) { console.error('[Webhook] WhatsApp imza doğrulama hatası:', err); return res.sendStatus(403); }
  res.sendStatus(200);
  try {
    const { MessageSid, MessageStatus, ErrorMessage } = req.body as {
      MessageSid?: string; MessageStatus?: string; ErrorMessage?: string;
    };
    if (!MessageSid || !MessageStatus) return;
    await updateMessageDeliveryStatus(req.params.userId, MessageSid, MessageStatus.toUpperCase(), ErrorMessage || null);
  } catch (err) { console.error('[Webhook] WhatsApp status hatası:', err); }
});

// Meta webhook — tek global endpoint (Fonzip'teki gibi, Meta uygulama başına tek
// callback URL destekler). Gerçek zamanlı bildirim geldiğinde payload'ı ayrıştırmak
// yerine (senkron algoritması zaten metaLeads.ts'te tek bir yerde), sadece hangi
// danışmanın sayfası olduğunu bulup onun için ANINDA bir senkron tetikler.
app.get('/webhook/meta', (req: Request, res: Response) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];
  if (mode === 'subscribe' && token === process.env.META_WEBHOOK_VERIFY_TOKEN && process.env.META_WEBHOOK_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }
  return res.sendStatus(403);
});

// ─── SENARYOLAR ──────────────────────────────────────────────────────────────

// Senaryo ses modeli alanı: undefined/null/'' → geçerli ama boş (null), bilinen
// değer → o değer, başka her şey → false (400).
function parseScenarioVoiceModel(v: unknown): ScenarioVoiceModel | null | false {
  if (v === undefined || v === null || v === '') return null;
  return (SCENARIO_VOICE_MODELS as readonly string[]).includes(String(v)) ? v as ScenarioVoiceModel : false;
}

// Senaryo ses ince ayarı: undefined → dokunma, null/'' → kaldır (asistan varsayılanı),
// nesne → her alan sayı ve aralıkta olmalı (yoksa false → 400). Eksik alan varsayılanla dolar.
function parseScenarioVoiceTuning(v: unknown): ScenarioVoiceTuning | null | undefined | false {
  if (v === undefined) return undefined;
  if (v === null || v === '') return null;
  if (typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const k of Object.keys(VOICE_TUNING_LIMITS) as (keyof ScenarioVoiceTuning)[]) {
    const raw = o[k];
    if (raw === undefined || raw === null || raw === '') { out[k] = DEFAULT_VOICE_TUNING[k]; continue; }
    const n = Number(raw);
    const lim = VOICE_TUNING_LIMITS[k];
    if (!Number.isFinite(n) || n < lim.min || n > lim.max) return false;
    out[k] = Math.round(n * 100) / 100;
  }
  return out as unknown as ScenarioVoiceTuning;
}

// Varsayılan ses ince ayarı ve sınırları — senaryo formunun kaydırıcıları buradan beslenir
// (istemcide sabit kopya tutulmaz, karar değişince tek yer).
app.get('/api/scenarios/voice-tuning-defaults', requireUserAuth, (_req, res) => {
  return res.json({ success: true, data: { defaults: DEFAULT_VOICE_TUNING, limits: VOICE_TUNING_LIMITS } });
});

app.get('/api/scenarios', requireUserAuth, async (req: Request, res) => {
  try { return res.json({ success: true, data: await getAllScenarios(req.userId!) }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/scenarios', requireUserAuth, async (req: Request, res) => {
  try {
    const { name, systemPrompt, voiceModel, voiceTuning, openingVariants, useCustomerName, useAgentName, waitForGreeting } = req.body as { name: string; systemPrompt: string; voiceModel?: string; voiceTuning?: unknown; openingVariants?: unknown; useCustomerName?: unknown; useAgentName?: unknown; waitForGreeting?: unknown };
    if (!name || !systemPrompt)
      return res.status(400).json({ success: false, error: 'Ad ve prompt zorunlu' });
    const vm = parseScenarioVoiceModel(voiceModel);
    if (vm === false) return res.status(400).json({ success: false, error: 'Geçersiz ses modeli' });
    const vt = parseScenarioVoiceTuning(voiceTuning);
    if (vt === false) return res.status(400).json({ success: false, error: 'Geçersiz ses ince ayarı (aralık dışı değer)' });
    const unknown = findUnsupportedVariables(systemPrompt);
    if (unknown.length) {
      return res.status(400).json({
        success: false,
        error: `Tanınmayan değişken(ler): ${unknown.map(v => '{{' + v + '}}').join(', ')} — Vapi bunları olduğu gibi (literal metin olarak) okur, doldurmaz. Kullanılabilir değişkenler: {{customerName}}, {{customerRegion}}, {{customerNotes}}, {{customerReference}}, {{agentName}}`,
      });
    }
    const ov = openingVariants === undefined ? undefined : parseOpeningVariants(openingVariants);
    if (ov && !ov.ok) return res.status(400).json({ success: false, error: ov.error });
    // Açılışta/ara replikte endCallPhrases → Vapi aramayı anında kapatır (Kaan Alsit 2026-12-30). Kaydı engelle.
    const ecp = findEndCallPhrasesInPrompt(systemPrompt, ov?.ok ? ov.variants : undefined);
    if (ecp.length) return res.status(400).json({ success: false, error: describeEndCallPhraseHits(ecp) });
    const created = await createScenario(req.userId!, name, systemPrompt, vm || undefined, ov?.variants,
      { useCustomerName: useCustomerName === true, useAgentName: useAgentName === true }, vt || undefined);
    const data = waitForGreeting === true
      ? (await updateScenario(req.userId!, created.id, created.name, created.systemPrompt, undefined, undefined, undefined, true)) || created
      : created;
    return res.status(201).json({ success: true, data });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.put('/api/scenarios/:id', requireUserAuth, async (req: Request, res) => {
  try {
    const { name, systemPrompt, voiceModel, voiceTuning, openingVariants, useCustomerName, useAgentName, waitForGreeting } = req.body as { name: string; systemPrompt: string; voiceModel?: string | null; voiceTuning?: unknown; openingVariants?: unknown; useCustomerName?: unknown; useAgentName?: unknown; waitForGreeting?: unknown };
    const vm = parseScenarioVoiceModel(voiceModel);
    if (vm === false) return res.status(400).json({ success: false, error: 'Geçersiz ses modeli' });
    const vt = parseScenarioVoiceTuning(voiceTuning);
    if (vt === false) return res.status(400).json({ success: false, error: 'Geçersiz ses ince ayarı (aralık dışı değer)' });
    const unknown = findUnsupportedVariables(systemPrompt || '');
    if (unknown.length) {
      return res.status(400).json({
        success: false,
        error: `Tanınmayan değişken(ler): ${unknown.map(v => '{{' + v + '}}').join(', ')} — Vapi bunları olduğu gibi (literal metin olarak) okur, doldurmaz. Kullanılabilir değişkenler: {{customerName}}, {{customerRegion}}, {{customerNotes}}, {{customerReference}}, {{agentName}}`,
      });
    }
    const ov = openingVariants === undefined ? undefined : parseOpeningVariants(openingVariants);
    if (ov && !ov.ok) return res.status(400).json({ success: false, error: ov.error });
    const ecp = findEndCallPhrasesInPrompt(systemPrompt || '', ov?.ok ? ov.variants : undefined);
    if (ecp.length) return res.status(400).json({ success: false, error: describeEndCallPhraseHits(ecp) });
    // İsim bayrakları: alan gönderilmemişse dokunma (eski istemciler), gönderildiyse boolean'a indir.
    const nameFlags = (useCustomerName === undefined && useAgentName === undefined) ? undefined
      : { useCustomerName: useCustomerName === true, useAgentName: useAgentName === true };
    const updated = await updateScenario(req.userId!, req.params.id, name, systemPrompt, voiceModel === undefined ? undefined : (vm || null), ov?.variants, nameFlags,
      waitForGreeting === undefined ? undefined : waitForGreeting === true, vt);
    if (!updated) return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    return res.json({ success: true, data: updated });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Açılış A/B sonuçları — senaryonun aramaları varyant bazında (bkz. src/opening.ts).
// Varyantsız aramalar (senaryonun kendi açılışı) variantId=null satırında görünür,
// böylece "eski açılış vs. yeni varyantlar" tek tabloda karşılaştırılır.
app.get('/api/scenarios/:id/opening-stats', requireUserAuth, async (req: Request, res) => {
  try {
    const scenario = await getScenario(req.userId!, req.params.id);
    if (!scenario) return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    const stats = computeOpeningStats(await getCallsForScenario(req.userId!, scenario.id));
    return res.json({ success: true, data: { stats, goldenOpening: GOLDEN_OPENING_TEXT } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/scenarios/:id', requireUserAuth, async (req: Request, res) => {
  try {
    if (!await deleteScenario(req.userId!, req.params.id))
      return res.status(404).json({ success: false, error: 'Senaryo bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Vapi'deki canlı (base) asistan promptu — tüm senaryosuz aramalarda kullanılan varsayılan prompt
app.get('/api/vapi/assistant-prompt', requireUserAuth, async (req: Request, res) => {
  try {
    const creds = await resolveVapiCredsForAssistant(req.userId!);
    return res.json({ success: true, data: await getAssistantSystemPrompt(creds.apiKey, creds.assistantId) });
  }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.put('/api/vapi/assistant-prompt', requireUserAuth, async (req: Request, res) => {
  try {
    const { systemPrompt } = req.body as { systemPrompt: string };
    if (!systemPrompt?.trim())
      return res.status(400).json({ success: false, error: 'Prompt zorunlu' });
    const unknown = findUnsupportedVariables(systemPrompt);
    if (unknown.length) {
      return res.status(400).json({
        success: false,
        error: `Tanınmayan değişken(ler): ${unknown.map(v => '{{' + v + '}}').join(', ')} — Vapi bunları olduğu gibi (literal metin olarak) okur, doldurmaz. Kullanılabilir değişkenler: {{customerName}}, {{customerRegion}}, {{customerNotes}}, {{customerReference}}, {{agentName}}`,
      });
    }
    const creds = await resolveVapiCredsForAssistant(req.userId!);
    await updateAssistantSystemPrompt(creds.apiKey, creds.assistantId, systemPrompt.trim());
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// AI ile Vapi sistem promptu üret — Vapi'nin public API'sinde bu özellik
// olmadığı için (doğrulandı) kendi Anthropic entegrasyonumuzla sağlanıyor.
app.post('/api/prompt/generate', requireUserAuth, perUserAiLimiter, async (req: Request, res: Response) => {
  try {
    const input = req.body as PromptGenInput;
    const hasRaw = !!input.rawText?.trim();
    if (!hasRaw && !input.callGoal?.trim()) {
      return res.status(400).json({ success: false, error: 'Aramanın amacı zorunlu (veya serbest metin girin)' });
    }
    const anthropicKey = await getUserAnthropicKey(req.userId!);
    const rules = await getScriptRules();
    const raw = await generateVapiPrompt(anthropicKey, input, rulesToSystemPromptAddendum(rules));
    // Son denetim — LLM kuralı gözden kaçırmış olsa bile burası deterministik son söz
    // sahibi: yasaklı ifadeler raporlanır (üretilen metinden silinmez, prompt yapısını
    // bozabilir), zorunlu açıklama eksikse otomatik eklenir.
    const lint = lintGeneratedPrompt(raw, rules);
    return res.json({
      success: true,
      data: {
        systemPrompt: lint.text,
        scriptWarnings: lint.violations,
        unsupportedVariables: lint.unsupportedVariables,
        disclosureAdded: lint.disclosureAdded,
      },
    });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── ADMİN — Şirket geneli AI script kısıtlamaları ──────────────────────────
// Global ret listesi (bkz. src/dncList.ts) — sadece admin görebilir/çıkarabilir.
// Danışmanların kendi başına listeden çıkarabilmesi riskli olurdu (yanlış AI tespiti
// olsa bile, herkesi etkileyen bir kararı tek bir danışman geri alabilirdi).
app.get('/api/admin/dnc-list', requireAdmin, async (_req: Request, res: Response) => {
  try { return res.json({ success: true, data: await listDoNotCallEntries() }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/admin/dnc-list', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { phone, reason } = req.body as { phone?: string; reason?: string };
    if (!phone?.trim()) return res.status(400).json({ success: false, error: 'Telefon zorunlu' });
    await addToDoNotCallList(phone, reason?.trim() || null, 'manual', req.userId!, null);
    return res.status(201).json({ success: true, data: await listDoNotCallEntries() });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/admin/dnc-list/:phone', requireAdmin, async (req: Request, res: Response) => {
  try {
    const removed = await removeFromDoNotCallList(decodeURIComponent(req.params.phone));
    if (!removed) return res.status(404).json({ success: false, error: 'Numara ret listesinde bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Vapi hesapları ve hat kapasitesi (bkz. src/vapiAccounts.ts). Tavan hesap başına;
// hesabı paylaşan danışmanlar arasında kampanya motoru adil bölüştürür.
app.get('/api/admin/vapi-accounts', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const accounts = await listVapiAccountsForAdmin();
    const live = getLiveAccountStats();
    return res.json({ success: true, data: accounts.map(a => ({ ...a, live: live[a.key] ?? { active: 0, byUser: {} } })) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.patch('/api/admin/vapi-accounts/:key', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { label, maxConcurrent } = req.body as { label?: string | null; maxConcurrent?: number };
    let cap: number | undefined;
    if (maxConcurrent !== undefined) {
      const n = Number(maxConcurrent);
      if (!Number.isFinite(n) || n < 1 || n > 100) {
        return res.status(400).json({ success: false, error: 'Hesap hat sayısı 1 ile 100 arasında olmalı' });
      }
      cap = Math.round(n);
    }
    const ok = await updateVapiAccount(req.params.key, { label, maxConcurrent: cap });
    if (!ok) return res.status(404).json({ success: false, error: 'Hesap bulunamadı' });
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/admin/script-rules', requireAdmin, async (_req: Request, res: Response) => {
  try { return res.json({ success: true, data: await getScriptRules() }); }
  catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.put('/api/admin/script-rules', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { bannedPhrases, requiredDisclosure, forbidPriceCommitment } = req.body as {
      bannedPhrases?: string[]; requiredDisclosure?: string | null; forbidPriceCommitment?: boolean;
    };
    await setScriptRules({
      bannedPhrases: Array.isArray(bannedPhrases) ? bannedPhrases.filter(p => p?.trim()).map(p => p.trim()) : [],
      requiredDisclosure: requiredDisclosure?.trim() || null,
      forbidPriceCommitment: forbidPriceCommitment !== false,
    });
    return res.json({ success: true, data: await getScriptRules() });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Bir sistem promptunu gerçek para harcamadan (Vapi araması yapmadan) test et —
// Claude hem asistanı hem 3 farklı müşteri tepkisini simüle eder.
app.post('/api/prompt/simulate', requireUserAuth, perUserAiLimiter, async (req: Request, res: Response) => {
  try {
    const { systemPrompt, customerName } = req.body as { systemPrompt: string; customerName?: string };
    if (!systemPrompt?.trim()) {
      return res.status(400).json({ success: false, error: 'Sistem promptu zorunlu' });
    }
    const anthropicKey = await getUserAnthropicKey(req.userId!);
    const user = await getUserById(req.userId!);
    const scenarios = await simulateScenario(anthropicKey, systemPrompt, customerName, user?.assistantName || undefined);
    return res.json({ success: true, data: { scenarios } });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

// ─── KAMPANYA GEÇMİŞİ — kalıcı kayıtlar + kampanya-bazlı analiz ──────────────

app.get('/api/campaigns', requireUserAuth, async (req: Request, res: Response) => {
  try {
    return res.json({ success: true, data: await listCampaigns(req.userId!) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/campaigns/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const result = await deleteCampaignRecord(req.userId!, req.params.id);
    if (!result.deleted) {
      if (result.reason === 'not-found') {
        return res.status(404).json({ success: false, error: 'Kampanya bulunamadi' });
      }
      return res.status(400).json({
        success: false,
        error: 'Calisan veya duraklatilmis bir kampanya silinemez - once durdurun.',
      });
    }
    // Motor hafizasindan da cikar: DB satiri silinmisken motor onu tutmaya devam
    // ederse persistContacts her tick'te sessizce 0 satir gunceller ve kampanya
    // "hayalet" olarak arama yapmayi surdururdu.
    campaignClear(req.userId!, req.params.id).catch(err =>
      console.warn('[Campaign] Silinen kampanya motordan cikarilamadi:', err));
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/campaigns/:id', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaign = await getCampaign(req.userId!, req.params.id);
    if (!campaign) return res.status(404).json({ success: false, error: 'Kampanya bulunamadı' });
    const stats = await getCampaignStats(req.userId!, req.params.id);
    return res.json({ success: true, data: { campaign, stats } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── KAMPANYA — Sunucu taraflı çalışır (canlı dialer) ────────────────────────
// NOT: motor hâlâ tek-kampanyalık singleton (Faz 4'te kampanya-başına eşzamanlı
// hale gelecek) — bu yüzden aşağıdaki rotalar geçici olarak "şu an yüklü kampanya
// benim mi" kontrolü yapıyor, tam izolasyon değil.

// NOT: frontend henüz kampanya seçici arayüzüne sahip değil — campaignId query/body'de
// verilmezse motor "kullanıcının en son etkileşimde bulunduğu kampanya"yı hedefler (bkz.
// campaign.ts:resolveEntry). Arka uç birden fazla eşzamanlı kampanyayı tam destekler;
// bu sadece bugünkü tek-odaklı arayüzle geriye dönük uyumluluk için.

// Admin-only: bir kampanyanin canli motor belleğindeki (engines Map) contacts
// listesini "calls" tablosuyla yeniden uzlaştırır. Anthropic kredisi tükendiği gibi
// bir dönemde özetler bir backfill script'iyle DOĞRUDAN DB'ye yazıldığında, hâlâ
// çalışan/duraklamış bir kampanyanın canlı ekranı bunu göstermez — bellekteki entry
// sunucu restart olmadan güncellenmez. Bu uç, restart'a gerek kalmadan o senkronu
// tetikler (bkz. resyncCampaignSummaries, campaign.ts).
app.post('/api/admin/campaign/resync-summaries', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { userId, campaignId } = req.body || {};
    if (!userId) return res.status(400).json({ success: false, error: 'userId zorunlu' });
    const updated = await resyncCampaignSummaries(userId, campaignId);
    return res.json({ success: true, data: { updated } });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.get('/api/campaign', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = typeof req.query.campaignId === 'string' ? req.query.campaignId : undefined;
    // Kimlik verilmişse bellekten düşmüş (biten) kampanyayı DB'den geri yükler (bulgu 18).
    return res.json({ success: true, data: await getCampaignStateOrLoad(req.userId!, campaignId) });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Kişi listesini yükle (henüz başlatma) — mevcut çalışan kampanyaları etkilemez, yenisini ekler.
// Kampanya sayısal ayarlarını güvenli aralığa sıkıştırır. Bu değerler doğrudan
// istemciden geliyor; doğrulanmazsa NaN (tüm karşılaştırmalar false → limit hiç
// uygulanmaz), negatif (slot hesabı ters döner) veya aşırı büyük (motor Vapi hesap
// tavanına çarpana kadar boşuna istek üretir) değerler motora sızar.
function clampCampaignNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

// Telefonu çevrilemeyecek kişileri kampanya BAŞLAMADAN eler. Aksi halde bu kişiler
// listeye girip sırası gelince tek tek Vapi'ye gönderilir, her biri ayrı bir dial
// hatasıyla "⚠️ Hata" olarak yanar — danışman kampanya bitince onlarca sahte arıza
// görür ve gerçek sebebin "numara eksik/bozuk" olduğunu anlayamaz.
function splitValidContacts(contacts: any[]): { valid: any[]; invalid: string[] } {
  const valid: any[] = [];
  const invalid: string[] = [];
  for (const c of contacts) {
    const normalized = normalizePhone(String(c?.phone ?? ''));
    const digits = normalized.replace(/\D/g, '');
    // GERCEK PROD HATASI: +90 ile baslayan bir numara TAM 12 rakam olmali
    // (90 + 10 haneli Turkiye numarasi). Eski kontrol 10-15 genel araligi
    // kullaniyordu -- 11 haneli (bir eksik) numaralar 'gecerli' sayilip geciyordu,
    // Vapi'ye gonderilince '400 - E.164 format' hatasiyla ARANAMADAN basarisiz
    // oluyordu (prod'da 82 kisi boyle kilitlenmisti, hicbiri 'Tekrar Dene' ile
    // kurtarilamiyordu cunku hata her seferinde aynen tekrarlaniyordu).
    const isTurkish = normalized.startsWith('+90');
    const gecersiz = !normalized.startsWith('+')
      || (isTurkish && digits.length !== 12)
      || (!isTurkish && (digits.length < 10 || digits.length > 15));
    if (gecersiz) {
      invalid.push(String(c?.name || c?.phone || '(isimsiz)'));
      continue;
    }
    valid.push({ ...c, phone: normalized });
  }
  return { valid, invalid };
}

// YÜKLE = KAYDET. Excel okunur okunmaz liste buraya gelir ve sunucuda 'draft'
// kampanya olur — tarayıcı artık "kaydedilmemiş liste" tutmaz. F5, deploy, sekme
// kapatma, başka sekmeden gelen SSE: hiçbiri listeyi kaybettiremez, çünkü tek
// gerçek sunucudadır. (Önceden liste "Başlat"a kadar tarayıcıda yaşıyor, localStorage
// taslağıyla yamanıyordu — aylarca süren "liste gitti / eski kampanya geldi"
// şikayetlerinin kökü buydu.)
app.post('/api/campaign/load', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { contacts, maxConcurrent, scenarioId, name, retryMaxAttempts, retryDelayMinutes, retryBusyDelayMinutes, retryDailyCap, replaceDraftId } = req.body;
    if (!Array.isArray(contacts) || !contacts.length)
      return res.status(400).json({ success: false, error: 'Kişi listesi zorunlu' });

    const { valid, invalid } = splitValidContacts(contacts);
    if (!valid.length) {
      return res.status(400).json({
        success: false,
        error: `Listedeki ${invalid.length} kişinin hiçbirinde geçerli bir telefon numarası yok — numaraları kontrol edip tekrar yükleyin.`,
      });
    }

    // Ekranda zaten başlatılmamış bir taslak varken yeni dosya atıldıysa eskisi
    // çöpe gider — her yükleme geçmişte ayrı bir "taslak" bırakmasın.
    if (typeof replaceDraftId === 'string' && replaceDraftId) {
      await campaignDiscardDraft(req.userId!, replaceDraftId);
    }

    const campaignId = await campaignLoad(
      req.userId!, valid,
      clampCampaignNumber(maxConcurrent, 1, 10, 1),
      scenarioId, undefined, undefined, undefined, name,
      clampRetryField('maxAttempts', retryMaxAttempts, true),
      clampRetryField('delayMinutes', retryDelayMinutes, true),
      undefined,
      clampRetryField('busyDelayMinutes', retryBusyDelayMinutes, true),
      clampRetryField('dailyCap', retryDailyCap, true),
    );
    // Snapshot'ı da dön: istemci normalize edilmiş numaraları ve kampanya durumunu
    // sunucudan alır, kendi kopyasını "gerçek" sanmaz.
    return res.json({
      success: true,
      data: { campaignId, skippedInvalid: invalid, ...getCampaignState(req.userId!, campaignId) },
    });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Var olan draft'ı son ayarlarıyla başlatır. Liste artık burada gelmez — o
// /api/campaign/load ile çoktan sunucuda. Ad burada zorunlu (geçmişte tanımak için).
app.post('/api/campaign/start', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { campaignId, maxConcurrent, scenarioId, startFromIndex, callLimit, answeredLimit, name, retryMaxAttempts, retryDelayMinutes, retryBusyDelayMinutes, retryDailyCap } = req.body;
    if (typeof campaignId !== 'string' || !campaignId)
      return res.status(400).json({ success: false, error: 'campaignId zorunlu — önce listeyi yükleyin' });
    if (typeof name !== 'string' || !name.trim())
      return res.status(400).json({ success: false, error: 'Kampanya adı zorunlu' });

    await campaignStart(req.userId!, campaignId, {
      name: name.trim(),
      scenarioId: typeof scenarioId === 'string' ? scenarioId : '',
      maxConcurrent:     maxConcurrent     === undefined ? undefined : clampCampaignNumber(maxConcurrent, 1, 10, 1),
      startFromIndex:    startFromIndex    === undefined ? undefined : clampCampaignNumber(startFromIndex, 0, 100000, 0),
      callLimit:         callLimit         === undefined ? undefined : clampCampaignNumber(callLimit, 0, 100000, 0),
      answeredLimit:     answeredLimit     === undefined ? undefined : clampCampaignNumber(answeredLimit, 0, 100000, 0),
      retryMaxAttempts:  clampRetryField('maxAttempts', retryMaxAttempts, false),
      retryDelayMinutes: clampRetryField('delayMinutes', retryDelayMinutes, false),
      retryBusyDelayMinutes: clampRetryField('busyDelayMinutes', retryBusyDelayMinutes, false),
      retryDailyCap: clampRetryField('dailyCap', retryDailyCap, false),
    });
    return res.json({ success: true, data: getCampaignState(req.userId!, campaignId) });
  } catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/calls/before-today', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const result = await pool.query(
      `DELETE FROM calls WHERE start_time < CURRENT_DATE AND user_id = $1 RETURNING vapi_call_id`,
      [req.userId!],
    );
    return res.json({ success: true, deleted: result.rowCount ?? 0 });
  } catch (err) {
    return res.status(500).json({ success: false, error: toClientError(err) });
  }
});

app.post('/api/campaign/resume', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { campaignId, startFromIndex, maxConcurrent, callLimit, answeredLimit, retryMaxAttempts, retryDelayMinutes, retryBusyDelayMinutes, retryDailyCap } = req.body as {
      campaignId?: string; startFromIndex?: number; maxConcurrent?: number; callLimit?: number; answeredLimit?: number;
      retryMaxAttempts?: number; retryDelayMinutes?: number; retryBusyDelayMinutes?: number; retryDailyCap?: number;
    };
    // undefined olanlar "değiştirme" anlamına gelir, o yüzden sadece GELEN alanlar
    // sıkıştırılır — clamp'i koşulsuz uygulamak, gönderilmemiş bir alana varsayılan
    // yazıp kullanıcının mevcut ayarını sessizce ezerdi.
    const overrides = {
      startFromIndex:   startFromIndex   === undefined ? undefined : clampCampaignNumber(startFromIndex, 0, 100000, 0),
      maxConcurrent:    maxConcurrent    === undefined ? undefined : clampCampaignNumber(maxConcurrent, 1, 10, 1),
      callLimit:        callLimit        === undefined ? undefined : clampCampaignNumber(callLimit, 0, 100000, 0),
      answeredLimit:    answeredLimit    === undefined ? undefined : clampCampaignNumber(answeredLimit, 0, 100000, 0),
      retryMaxAttempts:  clampRetryField('maxAttempts', retryMaxAttempts, false),
      retryDelayMinutes: clampRetryField('delayMinutes', retryDelayMinutes, false),
      retryBusyDelayMinutes: clampRetryField('busyDelayMinutes', retryBusyDelayMinutes, false),
      retryDailyCap: clampRetryField('dailyCap', retryDailyCap, false),
    };
    const hasOverrides = Object.values(overrides).some(v => v !== undefined);
    await campaignResume(req.userId!, campaignId, hasOverrides ? overrides : undefined);
    return res.json({ success: true, data: getCampaignState(req.userId!, campaignId) });
  } catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
});

// Toplu Arama tablosunda "bu kişi kampanya-bağımsız toplam kaç kez arandı" göstergesi
// için — tek seferde tüm numaraların sayısını döner (N+1 sorgu önlemek için toplu).
app.post('/api/calls/counts-by-phone', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const { phones } = req.body as { phones?: string[] };
    if (!Array.isArray(phones) || !phones.length) return res.json({ success: true, data: {} });
    const counts = await getCallCountsByPhone(req.userId!, phones);
    return res.json({ success: true, data: counts });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Kampanyayi DEGISTIREN islemlerde campaignId ZORUNLU. Gonderilmezse resolveEntry
// "en son guncellenen kampanya"ya duser (bkz. src/campaign.ts) — yani eski bir
// sekme ya da hatali bir istek YANLIS kampanyayi durdurabilir/degistirebilir.
// campaignStop bekleyen HERKESI 'basarisiz' isaretledigi icin bunun bedeli binlerce
// kisinin kilitlenmesi olur. Okuma islemlerinde (GET /api/campaign) fallback hala
// dogru: ekran bosken son kampanyayi geri yukler.
function requireCampaignId(req: Request, res: Response): string | null {
  // Hem gövde (POST) hem query string (DELETE) desteklenir.
  const raw = typeof req.body?.campaignId === 'string' ? req.body.campaignId
            : typeof req.query?.campaignId === 'string' ? req.query.campaignId
            : '';
  const id = raw.trim();
  if (!id) {
    res.status(400).json({
      success: false,
      error: 'Hangi kampanya oldugu belirtilmedi — sayfayi yenileyip tekrar deneyin.',
    });
    return null;
  }
  return id;
}

// Biten/durdurulan kampanyayı seçilen kesimle AYNI kampanya olarak sürdürür.
// scope: unreachable (cevapsız+meşgul) | unanswered | busy | failed | all
app.post('/api/campaign/rerun', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = requireCampaignId(req, res);
    if (!campaignId) return;
    const scope = req.body?.scope;
    if (!RERUN_SCOPES.includes(scope)) {
      return res.status(400).json({ success: false, error: 'Geçersiz kapsam — unreachable, unanswered, busy, failed veya all olmalı' });
    }
    const result = await campaignRerun(req.userId!, campaignId, scope as RerunScope);
    return res.json({ success: true, ...result, data: getCampaignState(req.userId!, campaignId) });
  } catch (err) { return res.status(400).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/campaign/retry-failed', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = requireCampaignId(req, res);
    if (!campaignId) return;
    if (!(await getCampaign(req.userId!, campaignId))) return res.status(404).json({ success: false, error: 'Kampanya bulunamadı' });
    const result = await campaignRetryFailed(req.userId!, campaignId);
    return res.json({ success: true, ...result });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/campaign/pause', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = requireCampaignId(req, res);
    if (!campaignId) return;
    if (!(await getCampaign(req.userId!, campaignId))) return res.status(404).json({ success: false, error: 'Kampanya bulunamadı' });
    const result = await campaignTogglePause(req.userId!, campaignId);
    return res.json({ success: true, ...result });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.post('/api/campaign/stop', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = requireCampaignId(req, res);
    if (!campaignId) return;
    if (!(await getCampaign(req.userId!, campaignId))) return res.status(404).json({ success: false, error: 'Kampanya bulunamadı' });
    await campaignStop(req.userId!, campaignId);
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// Limit uyarısını kapat — kampanyaya dokunmaz, sadece "limite takıldı" bayrağını
// temizler (bkz. campaignDismissLimitNotice).
app.post('/api/campaign/dismiss-limit', requireUserAuth, async (req: Request, res: Response) => {
  try {
    const campaignId = typeof req.body?.campaignId === 'string' ? req.body.campaignId : undefined;
    campaignDismissLimitNotice(req.userId!, campaignId);
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

app.delete('/api/campaign', requireUserAuth, async (req: Request, res: Response) => {
  try {
    // campaignClear icerde campaignStop cagiriyor (calisan kampanyayi durdurur)
    // — kimlik zorunlu, aksi halde YANLIS kampanya durdurulabilir.
    const campaignId = requireCampaignId(req, res);
    if (!campaignId) return;
    await campaignClear(req.userId!, campaignId);
    return res.json({ success: true });
  } catch (err) { return res.status(500).json({ success: false, error: toClientError(err) }); }
});

// ─── SAĞLIK (Railway healthcheck, auth yok) ──────────────────────────────────
// DB'ye 2 sn içinde SELECT 1 atabiliyorsa 200, değilse 503 — Railway bu uçla
// bozuk bir süreci yeniden başlatır (bkz. railway.json).
app.get('/health', async (_req: Request, res: Response) => {
  try {
    await Promise.race([
      pool.query('SELECT 1'),
      new Promise((_, reject) => setTimeout(() => reject(new Error('db timeout')), 2_000)),
    ]);
    return res.status(200).json({ ok: true });
  } catch (err) {
    return res.status(503).json({ ok: false, error: 'db' });
  }
});

// ─── CATCH-ALL ───────────────────────────────────────────────────────────────

app.get('*', (_req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'index.html')));

// Son hata middleware'i — wrap() ile sarılmış async handler'ların reddi, body
// parser hataları (örn. 256kb aşımı, bozuk JSON) buraya düşer. Express 4 bunsuz
// bu hataları HTML sayfasıyla (stack dahil) dönüyordu.
app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
  console.error('[Express] İşlenmemiş hata:', err);
  if (res.headersSent) return next(err);
  const status = typeof err?.status === 'number' && err.status >= 400 && err.status < 600 ? err.status : 500;
  const error = status === 413 ? 'İstek gövdesi çok büyük'
    : status === 400 ? 'Geçersiz istek gövdesi'
    : 'Sunucu hatası';
  res.status(status).json({ success: false, error });
});

// ─── BAŞLAT ──────────────────────────────────────────────────────────────────

initDb()
  .then(async () => {
    const admin = await ensureBootstrapAdmin(hashPassword);
    const backfilled = await backfillOwnerlessRows(admin.id);
    const backfilledTotal = Object.values(backfilled).reduce((a, b) => a + b, 0);
    if (backfilledTotal > 0) {
      console.log(`[Bootstrap] Sahipsiz kayıtlar "${admin.email}" hesabına atandı:`, backfilled);
    }
    initCampaignRunner(broadcast);
    await loadAllActiveCampaigns();
    startMetaSyncJob();
    startTemplateSyncJob();
    startSmartPlanScheduler();
    reconnectAllPersonalSessions().catch(err => console.error('[whatsapp-personal] Boot yeniden bağlanma hatası:', err));
    // Süresi dolmuş oturumları temizle — resolveSession sadece o kullanıcı tekrar
    // uğrarsa siliyor; bir daha hiç giriş yapmayanın kaydı sonsuza dek kalırdı.
    cleanupExpiredSessions()
      .then(n => { if (n > 0) console.log(`[Auth] ${n} süresi dolmuş oturum temizlendi`); })
      .catch(err => console.warn('[Auth] Oturum temizliği başarısız:', err));
    setInterval(() => {
      cleanupExpiredSessions()
        .then(n => { if (n > 0) console.log(`[Auth] Periyodik: ${n} süresi dolmuş oturum temizlendi`); })
        .catch(err => console.warn('[Auth] Periyodik oturum temizliği başarısız:', err));
    }, 24 * 60 * 60_000).unref();

    const staleCount = await reconcileStaleCalls();
    if (staleCount > 0) {
      console.log(`[Reconcile] ${staleCount} eski "in-progress" arama "failed" olarak kapatıldı (webhook gelmemişti)`);
    }
    // Önceden sadece açılışta çalışıyordu — webhook'un runtime sırasında (deploy'dan
    // bağımsız, örn. geçici ağ kesintisi) kaybolduğu durumlarda arama bir sonraki
    // deploy'a kadar sonsuza dek "in-progress" görünürdü. Aktif geliştirmede sık deploy
    // olduğu için fark edilmiyordu, ama production'da haftalarca deploy olmayabilir.
    setInterval(async () => {
      try {
        const n = await reconcileStaleCalls();
        if (n > 0) console.log(`[Reconcile] Periyodik tarama: ${n} eski "in-progress" arama kapatıldı`);
      } catch (err) { console.error('[Reconcile] Periyodik tarama hatası:', err); }
    }, 15 * 60_000).unref();

    // CRM Faz 4: sabah WhatsApp özeti — her dakika bakar, 08:30–09:00 İstanbul
    // penceresinde ve o gün gönderilmemişse yollar (bkz. src/reports.ts).
    setInterval(() => {
      runMorningSummaries().catch(err => console.error('[Sabah] Özet işi hatası:', err));
    }, 60_000).unref();

    // Vapi bilgileri tam ama henüz webhook secret'ı üretilmemiş kullanıcılar için
    // (örn. eski global ayarlardan taşınan bootstrap admin) otomatik kurulum tamamla.
    // getUserVapiCredentials DEĞİL: o phoneNumberId'yi de zorunlu tutup yoksa null
    // döner, yani telefon numarası seçmemiş (sadece Roleplay Pratik yapan) bir
    // danışmana webhook HİÇ kurulmazdı — ücretlendirme/transkript/özet hiç işlemezdi.
    // provisionWebhookIfReady zaten kendi içinde apiKey+assistantId yeterliliğini
    // kontrol ediyor; burada sadece "secret'ı var mı" sorusunu sormamız gerekiyor.
    for (const u of await listUsers()) {
      const verification = await getUserWebhookVerification(u.id);
      if (!verification?.serverSecret) {
        await provisionWebhookIfReady(u.id).catch(err => console.warn(`[Webhook] ${u.email} otomatik kurulum hatası:`, err));
      }
    }

    if (isFonzipConfigured() && process.env.APP_URL) {
      ensureWebhookRegistered(`${process.env.APP_URL}/webhook/fonzip`)
        .catch(err => console.warn('[Fonzip] Webhook kaydı başarısız:', err));

      // Ödeme sayfasından vazgeçilip terk edilen (1 saatten eski, hâlâ ödenmemiş) borçları
      // düzenli tarayıp Fonzip'ten siler — kaçırılmış bir webhook varsa da burada
      // kendiliğinden düzeltilir. 20 dakikada bir yeterli, acil bir işlem değil.
      setInterval(() => {
        cleanupStalePendingTopups()
          .then(({ healedUserIds }) => {
            for (const uid of healedUserIds) {
              getUserBalance(uid).then(balanceTry => broadcast(uid, 'balance-update', { balanceTry })).catch(() => {});
            }
          })
          .catch(err => console.error('[Fonzip] Bekleyen yükleme temizliği hatası:', err));
      }, 20 * 60 * 1000).unref();
    }

    const adminSettings = await getSettingsForUser(admin.id);
    httpServer = app.listen(Number(PORT), HOST, () => {
      console.log(`\n✅ PropCall AI sunucusu başlatıldı`);
      console.log(`   → http://${HOST}:${PORT}`);
      console.log(`   → Admin (${admin.email}) — Anthropic: ${adminSettings.anthropicApiKey.hasValue ? '✓' : '✗'} | Vapi: ${adminSettings.vapiApiKey.hasValue ? '✓' : '✗'} (bkz. /settings)`);
      console.log(`   → Database:  ${process.env.DATABASE_URL ? '✓' : '✗'}\n`);
    });
  })
  .catch(err => {
    console.error('❌ Veritabanı başlatılamadı:', err);
    process.exit(1);
  });
