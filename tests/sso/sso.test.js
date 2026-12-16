// SSO birim testleri — `npm run test:sso`
// Ağ ve DB YOK: src/sso.ts'in saf mantığı (resolveSsoUser, sanitizeNextPath) sahte
// bağımlılıklarla (SsoDeps) sürülür. Jeton doğrulama da enjekte edilir — Supabase JWKS'e
// gidilmez. Rota bağlaması (server.ts) staging'de SUPABASE_URL yoksa 404 döner, bu yüzden
// Playwright yerine burada test edilir.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { resolveSsoUser, sanitizeNextPath, SsoError } = require('../../dist/sso.js');

const ACTIVE = { id: 'usr_1', email: 'ali@example.com', name: 'Ali', role: 'agent', isActive: true, termsAcceptedVersion: null };
const INACTIVE = { ...ACTIVE, id: 'usr_2', email: 'pasif@example.com', isActive: false };

// payload → verifyToken; 'BAD' jetonu atar.
function fakeDeps(payload, overrides = {}) {
  const calls = { createUser: [], provision: [], setUserRole: [], recordSso: [] };
  const users = new Map([[ACTIVE.email, ACTIVE], [INACTIVE.email, INACTIVE]]);
  const deps = {
    verifyToken: async (token) => { if (token === 'BAD') throw new Error('signature'); return payload; },
    getUserByEmail: async (email) => users.get(email) ?? null,
    getUserById: async (id) => [...users.values()].find(u => u.id === id) ?? null,
    createUser: async (p) => {
      calls.createUser.push(p);
      const u = { id: 'usr_new', email: p.email, name: p.name ?? null, role: p.role ?? 'agent', isActive: true, termsAcceptedVersion: null };
      users.set(u.email, u);
      return u;
    },
    hashPassword: async (pw) => 'hashed:' + pw,
    provisionNewUserDefaults: async (id, name) => { calls.provision.push({ id, name }); },
    setUserRole: async (id, role) => {
      calls.setUserRole.push({ id, role });
      for (const u of users.values()) if (u.id === id) users.set(u.email, { ...u, role });
    },
    recordSsoLogin: async (id, subject) => { calls.recordSso.push({ id, subject }); },
    autoProvision: true,
    trustRoleClaim: false,
    ...overrides,
  };
  return { deps, calls };
}

async function expectSsoError(promise, status, code) {
  await assert.rejects(promise, (err) => {
    assert.ok(err instanceof SsoError, 'SsoError bekleniyordu: ' + err);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
}

test('geçerli jeton + mevcut aktif kullanıcı → created:false, sso_subject kaydedilir', async () => {
  const { deps, calls } = fakeDeps({ sub: 'sb-uuid-1', email: 'Ali@Example.com' });
  const r = await resolveSsoUser('tok', deps);
  assert.equal(r.created, false);
  assert.equal(r.user.id, 'usr_1');
  assert.equal(calls.createUser.length, 0);
  assert.equal(calls.provision.length, 0);
  assert.deepEqual(calls.recordSso, [{ id: 'usr_1', subject: 'sb-uuid-1' }]);
});

test('geçerli jeton + yeni kullanıcı → agent olarak açılır, provision çağrılır, created:true', async () => {
  const { deps, calls } = fakeDeps({ sub: 'sb-uuid-9', email: 'yeni@example.com', user_metadata: { full_name: 'Yeni Danışman' } });
  const r = await resolveSsoUser('tok', deps);
  assert.equal(r.created, true);
  assert.equal(r.user.email, 'yeni@example.com');
  assert.equal(r.user.role, 'agent');
  assert.equal(calls.createUser.length, 1);
  assert.equal(calls.createUser[0].name, 'Yeni Danışman');
  assert.match(calls.createUser[0].passwordHash, /^hashed:[0-9a-f]{64}$/);
  assert.deepEqual(calls.provision, [{ id: 'usr_new', name: 'Yeni Danışman' }]);
  assert.deepEqual(calls.recordSso, [{ id: 'usr_new', subject: 'sb-uuid-9' }]);
});

test('yeni kullanıcı adı: full_name yoksa name claim, o da yoksa e-posta yerel kısmı', async () => {
  let r = await resolveSsoUser('tok', fakeDeps({ email: 'a@x.com', name: 'Claim Ad' }).deps);
  assert.equal(r.user.name, 'Claim Ad');
  r = await resolveSsoUser('tok', fakeDeps({ email: 'mehmet.k@x.com' }).deps);
  assert.equal(r.user.name, 'mehmet.k');
});

test('autoProvision kapalı + bilinmeyen e-posta → 403 user_not_found, createUser çağrılmaz', async () => {
  const { deps, calls } = fakeDeps({ email: 'yok@example.com' }, { autoProvision: false });
  await expectSsoError(resolveSsoUser('tok', deps), 403, 'user_not_found');
  assert.equal(calls.createUser.length, 0);
});

test('pasif kullanıcı → 403 user_inactive, oturum kaydı yapılmaz', async () => {
  const { deps, calls } = fakeDeps({ email: 'pasif@example.com' });
  await expectSsoError(resolveSsoUser('tok', deps), 403, 'user_inactive');
  assert.equal(calls.recordSso.length, 0);
});

test('e-posta claim yok → 400 missing_email', async () => {
  await expectSsoError(resolveSsoUser('tok', fakeDeps({ sub: 'x' }).deps), 400, 'missing_email');
  await expectSsoError(resolveSsoUser('tok', fakeDeps({ email: 'gecersiz' }).deps), 400, 'missing_email');
});

test('bozuk jeton → 401 invalid_token; boş jeton → 400 missing_token', async () => {
  await expectSsoError(resolveSsoUser('BAD', fakeDeps({}).deps), 401, 'invalid_token');
  await expectSsoError(resolveSsoUser('', fakeDeps({}).deps), 400, 'missing_token');
  await expectSsoError(resolveSsoUser(undefined, fakeDeps({}).deps), 400, 'missing_token');
  await expectSsoError(resolveSsoUser(123, fakeDeps({}).deps), 400, 'missing_token');
});

test('rol claim: trustRoleClaim kapalıyken yok sayılır', async () => {
  const { deps, calls } = fakeDeps({ email: 'ali@example.com', app_metadata: { propcall_role: 'admin' } });
  const r = await resolveSsoUser('tok', deps);
  assert.equal(r.user.role, 'agent');
  assert.equal(calls.setUserRole.length, 0);
  const n = await resolveSsoUser('tok', fakeDeps({ email: 'n@x.com', app_metadata: { propcall_role: 'manager' } }).deps);
  assert.equal(n.user.role, 'agent');
});

test('rol claim: trustRoleClaim açıkken mevcut kullanıcı yükseltilir/düşürülür, yeni kullanıcı claim rolüyle açılır', async () => {
  const { deps, calls } = fakeDeps({ email: 'ali@example.com', app_metadata: { propcall_role: 'manager' } }, { trustRoleClaim: true });
  const r = await resolveSsoUser('tok', deps);
  assert.deepEqual(calls.setUserRole, [{ id: 'usr_1', role: 'manager' }]);
  assert.equal(r.user.role, 'manager');
  // aynı rol → setUserRole tekrar çağrılmaz
  await resolveSsoUser('tok', deps);
  assert.equal(calls.setUserRole.length, 1);

  const n = await resolveSsoUser('tok', fakeDeps({ email: 'n@x.com', app_metadata: { propcall_role: 'admin' } }, { trustRoleClaim: true }).deps);
  assert.equal(n.user.role, 'admin');
  // geçersiz rol değeri → agent
  const bad = await resolveSsoUser('tok', fakeDeps({ email: 'b@x.com', app_metadata: { propcall_role: 'superuser' } }, { trustRoleClaim: true }).deps);
  assert.equal(bad.user.role, 'agent');
});

test('sanitizeNextPath: yalnızca göreli yol, open redirect kapalı', () => {
  assert.equal(sanitizeNextPath('/'), '/');
  assert.equal(sanitizeNextPath('/leads?x=1#top'), '/leads?x=1#top');
  assert.equal(sanitizeNextPath('/settings.html'), '/settings.html');
  for (const bad of [undefined, null, '', '   ', 'https://evil.com', '//evil.com', '/\\evil.com', '\\\\evil', 'leads', '/javascript:alert(1)', '/a\r\nSet-Cookie: x', 'x'.repeat(3000)]) {
    assert.equal(sanitizeNextPath(bad), '/', `beklenen "/" ama ${JSON.stringify(bad)} için farklı döndü`);
  }
});
