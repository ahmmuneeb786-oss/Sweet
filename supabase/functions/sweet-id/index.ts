import { serve } from "https://deno.land/std@0.168.0/http/server.ts"
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4"
import * as L from "./logic.ts"
import * as A from "./attestation.ts"

/*
  Sweet ID: the only door for username + password + fingerprint accounts
  (encryption Phase 2). The rules live in logic.ts; this file does the I/O.

  Actions (POST JSON { action, ... }):
    check-username   { username }                         -> { available }
    signup           { username, displayName, loginKey, passwordParams } -> { session }
    login-start      { username }                         -> { params, challengeId, challenge }
    login-finish     { username, loginKey, challengeId, deviceId?, signature? }
                                                          -> { status: 'ok', session, ... } | { status: 'needs_device' }
    device-challenge (signed in)                          -> { challengeId, challenge }
    register-phone   (signed in) { challengeId, publicKey, signature } -> { deviceId }
    status           (signed in)                          -> { sweetId, activated, hasPhone, mode, daysLeft }
    activate         (signed in) { mode, candyKey*, identity* } -> { activated }
    Candy Match, new device (pending secret): pending-hello / -poll / -reveal / -claim
    Candy Match, approving phone (signed in): pending-get / -nonce / -approve / -deny
    Devices (signed in): devices-list, device-label, device-remove, device-logout, device-forget-self
    Recovery: recover-params / -start / -poll / -claim; signed in: recover-get / -cancel, password-reset
    Important actions (signed in): pin-status, pin-set, candy-key-replace, password-info,
      password-change (Candy Key), password-change-request + approval-get / approval-decide
    Phone check (3e-d-2, signed in or not): attest-challenge -> { challengeId, challenge }
      attest-verify { challengeId, chain[], wantPass? } -> { level, reasons, passId? }
      A phone needs a passId (not red) for candy-key-replace, recover-start and keys-reset.
    Reset my keys (3e-e, signed in, phone only): keys-reset-info, keys-reset

  The server never receives the password: only a login key the phone derives
  from it with Argon2id. Usernames are stored only as HMAC(pepper, username).

  Deploy:  npx supabase functions deploy sweet-id --no-verify-jwt
  (sign-up / login happen before there is a session; signed-in actions check
  the user's token themselves)
  Needs secret: SWEET_ID_PEPPER (32 random bytes, base64url)
*/

function adminKey(): string {
  const override = Deno.env.get("SWEET_SERVICE_KEY")
  if (override) return override
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "")
    const k = keys?.default ?? Object.values(keys ?? {})[0]
    if (typeof k === "string" && k) return k
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? ""
}

function publicKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "")
    const k = keys?.default ?? Object.values(keys ?? {})[0]
    if (typeof k === "string" && k) return k
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_ANON_KEY") ?? ""
}

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? ""
const noSession = { auth: { persistSession: false, autoRefreshToken: false } }
const admin = createClient(SUPABASE_URL, adminKey(), noSession)

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
}
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } })
const fail = (error: string, status = 400) => json({ error }, status)

let peppersPromise: Promise<L.Peppers> | null = null
function peppers(): Promise<L.Peppers> {
  if (!peppersPromise) {
    const raw = L.fromB64url(Deno.env.get("SWEET_ID_PEPPER") ?? "", 256)
    peppersPromise = raw && raw.length >= 32
      ? L.derivePeppers(raw)
      : Promise.reject(new Error("SWEET_ID_PEPPER missing or too short"))
  }
  return peppersPromise
}

function clientIp(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("cf-connecting-ip") || "unknown"
}

/** false = over the limit. Fails CLOSED: a database error blocks rather than allows. */
async function allowed(bucket: string, limit: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await admin.rpc("sweet_throttle_hit", { p_bucket: bucket, p_limit: limit, p_window_seconds: windowSeconds })
  return !error && data === true
}

function randomBytes(n: number): Uint8Array {
  return crypto.getRandomValues(new Uint8Array(n))
}

async function newChallenge(purpose: string, owner: { login_lookup?: string; user_id?: string }) {
  const challenge = L.toB64url(randomBytes(L.CHALLENGE_BYTES))
  const { data, error } = await admin.from("sweet_challenges").insert({
    purpose,
    challenge,
    login_lookup: owner.login_lookup ?? null,
    user_id: owner.user_id ?? null,
    expires_at: new Date(Date.now() + L.CHALLENGE_TTL_SECONDS * 1000).toISOString(),
  }).select("id").single()
  if (error || !data) throw new Error("challenge insert failed")
  return { challengeId: data.id as string, challenge }
}

/** Deletes the challenge as it reads it, so it can never be used twice. */
async function takeChallenge(id: unknown, purpose: string) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null
  const { data } = await admin.from("sweet_challenges").delete().eq("id", id).eq("purpose", purpose).select().maybeSingle()
  if (!data || new Date(data.expires_at) < new Date()) return null
  return data as { login_lookup: string | null; user_id: string | null; challenge: string }
}

/** A Supabase session for this user, made server-side. The account's
 * Supabase password is random and known to nobody, so this is the only way
 * in. Admin "magic link" tokens are never emailed: we redeem it right here. */
async function mintSession(userId: string) {
  const { data: u, error: e1 } = await admin.auth.admin.getUserById(userId)
  if (e1 || !u?.user?.email) throw new Error("user lookup failed")
  const { data: link, error: e2 } = await admin.auth.admin.generateLink({ type: "magiclink", email: u.user.email })
  if (e2 || !link?.properties?.hashed_token) throw new Error("link failed")
  const pub = createClient(SUPABASE_URL, publicKey(), noSession)
  const { data: s, error: e3 } = await pub.auth.verifyOtp({ type: "magiclink", token_hash: link.properties.hashed_token })
  if (e3 || !s?.session) throw new Error("verify failed")
  const { access_token, refresh_token, expires_in, expires_at, token_type } = s.session
  return { access_token, refresh_token, expires_in, expires_at, token_type }
}

/**
 * Unactivated accounts: one web + one app session. Saves this new session for
 * its platform and signs the previous one out (replace policy). Never blocks a
 * login: if the database call fails the user still gets in (the account is
 * temporary and tightly limited anyway). See docs/signup/LOGIN_SYSTEM.md.
 */
async function claimUnactivatedSlot(userId: string, body: Record<string, unknown>, accessToken: string) {
  const sessionId = L.sessionIdFromJwt(accessToken)
  if (!sessionId) return
  try {
    const { error } = await admin.rpc("sweet_unactivated_claim", {
      p_user: userId, p_platform: L.sessionPlatform(body.platform), p_session: sessionId,
    })
    if (error) console.error("sweet_unactivated_claim failed", error.message)
  } catch (e) {
    console.error("sweet_unactivated_claim threw", e) // must never undo a sign-up
  }
}

/** The caller's access token ("Authorization: Bearer <token>"), or "". */
function bearer(req: Request): string {
  return L.bearerToken(req.headers.get("authorization"))
}

async function signedInUser(req: Request): Promise<string | null> {
  const token = bearer(req)
  if (!token) return null
  const { data, error } = await admin.auth.getUser(token)
  return error || !data?.user ? null : data.user.id
}

async function usernameTaken(p: L.Peppers, username: string): Promise<boolean> {
  const lookup = await L.loginLookup(p, username)
  const [a, b] = await Promise.all([
    admin.from("sweet_accounts").select("user_id").eq("login_lookup", lookup).maybeSingle(),
    // Until Phase 5, old-style profiles still hold plain usernames.
    admin.from("profiles").select("id").eq("username", username).maybeSingle(),
  ])
  return !!a.data || !!b.data || !!a.error || !!b.error // error -> treat as taken (safe side)
}

// ---------------------------------------------------------------------------

async function checkUsername(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "uname", clientIp(req)), 60, 3600)) return fail("rate_limited", 429)
  const username = L.normalizeUsername(body.username)
  if (!username) return json({ available: false, reason: "format" })
  return json({ available: !await usernameTaken(p, username) })
}

async function signup(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  const username = L.normalizeUsername(body.username)
  const displayName = L.cleanDisplayName(body.displayName)
  const loginKey = L.fromB64url(body.loginKey, 64)
  const params = L.fromB64url(body.passwordParams, 64)
  if (!username || !displayName || loginKey?.length !== L.LOGIN_KEY_BYTES || !L.validArgon2Params(params)) {
    return fail("bad_input")
  }
  if (!await allowed(await L.networkBucket(p, "signup", clientIp(req)), 5, 86400)) return fail("rate_limited", 429)
  if (await usernameTaken(p, username)) return fail("taken")

  const { data: created, error } = await admin.auth.admin.createUser({
    email: `${crypto.randomUUID()}@${L.HIDDEN_EMAIL_DOMAIN}`,
    password: L.toB64url(randomBytes(48)), // never stored or shown anywhere
    email_confirm: true,
    app_metadata: { sweet_id: true },
  })
  if (error || !created?.user) return fail("signup_failed", 500)
  const userId = created.user.id

  try {
    const rows = await Promise.all([
      admin.from("sweet_accounts").insert({
        user_id: userId,
        login_lookup: await L.loginLookup(p, username),
        login_verifier: await L.loginVerifier(p, loginKey),
        password_params: L.toB64url(params!),
      }),
      admin.from("profiles").insert({ id: userId, username, display_name: displayName }),
    ])
    if (rows.some((r) => r.error)) throw new Error("insert failed")
    const more = await Promise.all([
      admin.from("vault_settings").insert({ user_id: userId }),
      admin.from("privacy_settings").insert({ user_id: userId }),
    ])
    if (more.some((r) => r.error)) throw new Error("insert failed")
    const session = await mintSession(userId)
    await claimUnactivatedSlot(userId, body, session.access_token)
    return json({ session })
  } catch {
    // Undo everything: no half-made accounts.
    await admin.from("profiles").delete().eq("id", userId)
    await admin.auth.admin.deleteUser(userId) // cascades sweet_accounts, vault_settings
    return fail("signup_failed", 500)
  }
}

async function loginStart(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "login", clientIp(req)), 30, 600)) return fail("rate_limited", 429)
  const username = L.normalizeUsername(body.username) ?? String(body.username ?? "").slice(0, 64)
  const lookup = await L.loginLookup(p, username)
  const { data: acct } = await admin.from("sweet_accounts").select("password_params").eq("login_lookup", lookup).maybeSingle()
  const params = acct?.password_params ?? await L.fakeArgon2Params(p, username)
  return json({ params, ...await newChallenge("login", { login_lookup: lookup }) })
}

async function loginFinish(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "login", clientIp(req)), 30, 600)) return fail("rate_limited", 429)
  const username = L.normalizeUsername(body.username) ?? String(body.username ?? "").slice(0, 64)
  const lookup = await L.loginLookup(p, username)
  const loginKey = L.fromB64url(body.loginKey, 64)
  const ch = await takeChallenge(body.challengeId, "login")
  if (!ch || ch.login_lookup !== lookup || loginKey?.length !== L.LOGIN_KEY_BYTES) return json({ status: "invalid" })

  const { data: acct } = await admin.from("sweet_accounts")
    .select("user_id, login_verifier, login_failures, login_locked_until, activated_at, identity_hybrid_pub, mode, candy_key_verifier, candy_key_params")
    .eq("login_lookup", lookup).maybeSingle()
  const verifier = await L.loginVerifier(p, loginKey) // computed even for unknown names (same timing)
  const passwordOk = !!acct && L.equalBytes(L.utf8(verifier), L.utf8(acct.login_verifier))

  // Any registered phone counts, active or logged out: "Log out" keeps the
  // phone registered, so logging back in on it is password + fingerprint.
  let hasPhone = false
  let signedBy: string | null = null
  if (acct && passwordOk) {
    const { data: phones } = await admin.from("sweet_devices")
      .select("id, biometric_pub").eq("user_id", acct.user_id).eq("kind", "phone").not("biometric_pub", "is", null)
    hasPhone = (phones?.length ?? 0) > 0
    const device = phones?.find((d) => d.id === body.deviceId)
    const sig = L.fromB64url(body.signature, 128)
    const spki = device ? L.fromB64url(device.biometric_pub, 256) : null
    const challenge = L.fromB64url(ch.challenge, 64)
    if (device && spki && sig && challenge && await L.verifyChipSignature(spki, challenge, sig)) signedBy = device.id
  }

  // Candy Key mode (phone without a strong fingerprint): password + Candy Key.
  if (acct && passwordOk && acct.mode === "candy_key" && acct.activated_at) {
    const candyKey = L.fromB64url(body.candyKey, 64)
    if (!candyKey) return json({ status: "needs_candy_key", candyParams: acct.candy_key_params })
    const ok = candyKey.length === 32 && !!acct.candy_key_verifier &&
      L.equalBytes(L.utf8(await L.candyVerifier(p, candyKey)), L.utf8(acct.candy_key_verifier))
    if (!ok) {
      await countFailure(acct)
      return json({ status: "invalid_candy_key" })
    }
  }

  const outcome = L.decideLogin({
    accountExists: !!acct,
    lockedUntil: acct?.login_locked_until ? new Date(acct.login_locked_until) : null,
    now: new Date(),
    passwordOk,
    // See phoneRequiredForLogin (logic.ts): an UNACTIVATED account is always
    // password-only (even with a leftover phone row, #52); an ACTIVATED one
    // never falls back to password-only unless it is in Candy Key mode.
    hasActivePhone: L.phoneRequiredForLogin({ activated: !!acct?.activated_at, mode: acct?.mode, hasPhone }),
    signatureOk: !!signedBy,
  })

  if (outcome === "invalid" && acct) {
    const failures = (acct.login_failures ?? 0) + 1
    const lock = failures >= L.LOGIN_MAX_FAILURES
    await admin.from("sweet_accounts").update({
      login_failures: lock ? 0 : failures,
      login_locked_until: lock ? new Date(Date.now() + L.LOGIN_LOCK_MINUTES * 60_000).toISOString() : acct.login_locked_until,
    }).eq("user_id", acct.user_id)
  }

  if (outcome === "needs_device") {
    // Right password, new device: start a Candy Match request.
    if (!acct!.identity_hybrid_pub) return json({ status: "needs_device", reason: "not_activated" })
    // Nobody could approve: no phone with a fingerprint left on the account.
    if (!hasPhone) return json({ status: "needs_device", reason: "no_devices" })
    const kind = body.deviceKind === "phone" ? "phone" : "computer"
    const secret = randomBytes(32)
    const { data: pend, error } = await admin.from("sweet_pending_logins").insert({
      user_id: acct!.user_id,
      kind,
      secret_hash: L.toB64url(await L.sha256(secret)),
    }).select("id, expires_at").single()
    if (error || !pend) return fail("server_error", 500)
    return json({
      status: "needs_device",
      pendingId: pend.id,
      pendingSecret: L.toB64url(secret),
      identityHybridPub: acct!.identity_hybrid_pub,
      expiresAt: pend.expires_at,
    })
  }
  if (outcome !== "ok") return json({ status: outcome })

  await admin.from("sweet_accounts").update({ login_failures: 0, login_locked_until: null }).eq("user_id", acct!.user_id)
  const session = await mintSession(acct!.user_id)
  if (!acct!.activated_at) await claimUnactivatedSlot(acct!.user_id, body, session.access_token)
  if (signedBy) {
    await admin.from("sweet_devices").update({ status: "active", session_id: L.sessionIdFromJwt(session.access_token) }).eq("id", signedBy)
  }
  return json({ status: "ok", session, activated: !!acct!.activated_at, hasPhone })
}

// ---- Candy Match: the NEW device's side (no session yet; proves itself with
// the pending secret it got from login-finish) --------------------------------

const OFFICIAL_ID = "00000000-0000-4000-8000-00000000c0de"
const officialChatId = (userId: string) => `sweet-official-${userId}`

async function ensureOfficialChat(userId: string) {
  const id = officialChatId(userId)
  await admin.from("chats").upsert({ id, type: "direct", name: "Sweet", created_by: OFFICIAL_ID }, { onConflict: "id", ignoreDuplicates: true })
  await admin.from("chat_participants").upsert(
    [{ chat_id: id, user_id: userId }, { chat_id: id, user_id: OFFICIAL_ID }],
    { onConflict: "chat_id,user_id", ignoreDuplicates: true },
  )
  return id
}

/** Sends a message from the official Sweet account into the user's Sweet chat. */
async function officialMessage(userId: string, type: string, content: string) {
  const chatId = await ensureOfficialChat(userId)
  await admin.from("messages").insert({ chat_id: chatId, sender_id: OFFICIAL_ID, type, content })
  await admin.from("chats").update({ updated_at: new Date().toISOString() }).eq("id", chatId)
}

async function pendingForDevice(body: Record<string, unknown>) {
  const id = body.pendingId
  const secret = L.fromB64url(body.secret, 64)
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || secret?.length !== 32) return null
  if (!await allowed(`pend:${id}`, 200, 600)) return "rate_limited" as const
  const { data } = await admin.from("sweet_pending_logins").select("*").eq("id", id).maybeSingle()
  if (!data) return null
  if (!L.equalBytes(L.utf8(L.toB64url(await L.sha256(secret))), L.utf8(data.secret_hash))) return null
  return data
}

async function pendingHello(body: Record<string, unknown>) {
  const row = await pendingForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return fail("not_found", 404)
  if (new Date(row.expires_at) < new Date()) return json({ status: "expired" })
  if (row.status !== "waiting") return json({ status: row.status }) // already sent (resumed screen)
  const commit = L.fromB64url(body.commit, 64)
  const info = L.fromB64url(body.sealedInfo, 4096)
  if (commit?.length !== 32 || !info || info.length < 1163) return fail("bad_input")
  const { error } = await admin.from("sweet_pending_logins")
    .update({ commit_hash: L.toB64url(commit), sealed_info: L.toB64url(info), status: "asking" })
    .eq("id", row.id).eq("status", "waiting")
  if (error) return fail("server_error", 500)
  await officialMessage(row.user_id, "sweet_device_request", row.id)
  return json({ status: "asking" })
}

async function pendingPoll(body: Record<string, unknown>) {
  const row = await pendingForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return fail("not_found", 404)
  const expired = new Date(row.expires_at) < new Date() && row.status !== "approved" && row.status !== "claimed"
  return json({ status: expired ? "expired" : row.status, phoneNonce: row.phone_nonce, expiresAt: row.expires_at })
}

async function pendingReveal(body: Record<string, unknown>) {
  const row = await pendingForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return fail("not_found", 404)
  if (row.status !== "matching" || !row.phone_nonce) return json({ status: row.status })
  if (row.device_pub) return json({ status: "matching" }) // already revealed
  const pub = L.fromB64url(body.devicePub, 2048)
  const nonce = L.fromB64url(body.deviceNonce, 64)
  if (pub?.length !== L.HYBRID_PUBLIC_KEY_BYTES || nonce?.length !== L.NONCE_BYTES) return fail("bad_input")
  if (await L.candyCommit(pub, nonce) !== row.commit_hash) return fail("bad_commit")
  await admin.from("sweet_pending_logins").update({ device_pub: L.toB64url(pub), device_nonce: L.toB64url(nonce) })
    .eq("id", row.id).is("device_pub", null)
  return json({ status: "matching" })
}

async function pendingClaim(body: Record<string, unknown>) {
  const row = await pendingForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return fail("not_found", 404)
  if (row.status !== "approved") return json({ status: row.status })
  // Claim exactly once.
  const { data: won } = await admin.from("sweet_pending_logins").update({ status: "claimed" })
    .eq("id", row.id).eq("status", "approved").select("id").maybeSingle()
  if (!won) return json({ status: "claimed" })

  if (row.remove_device) await removeDevice(row.user_id, row.remove_device)
  const session = await mintSession(row.user_id)
  const { data: dev, error } = await admin.from("sweet_devices").insert({
    user_id: row.user_id,
    kind: row.kind,
    sealing_pub: row.device_pub,
    label: row.device_label,
    session_id: L.sessionIdFromJwt(session.access_token),
  }).select("id").single()
  if (error || !dev) return fail("server_error", 500)
  // "Forgot password" request: a one-time permission to set the new password.
  let resetToken: string | undefined
  if (row.forgot_password) {
    const t = randomBytes(32)
    resetToken = L.toB64url(t)
    await admin.from("sweet_pending_logins").update({ reset_hash: L.toB64url(await L.sha256(t)) }).eq("id", row.id)
  }
  return json({ status: "claimed", session, sealedArk: row.sealed_ark, deviceId: dev.id, userId: row.user_id, resetToken })
}

/** The new device gave up waiting: the request disappears from the phone too. */
async function pendingCancel(body: Record<string, unknown>) {
  const row = await pendingForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return json({ status: "gone" })
  if (["waiting", "asking", "matching"].includes(row.status)) {
    await admin.from("sweet_pending_logins").update({ status: "denied" }).eq("id", row.id)
  }
  return json({ status: "cancelled" })
}

// ---- Candy Match: the APPROVING phone's side (signed in) ----------------------

async function ownPending(userId: string, id: unknown) {
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id)) return null
  const { data } = await admin.from("sweet_pending_logins").select("*").eq("id", id).eq("user_id", userId).maybeSingle()
  return data
}

async function deviceSlots(userId: string, kind: string) {
  const { data } = await admin.from("sweet_devices").select("id, label, added_at, status")
    .eq("user_id", userId).eq("kind", kind).order("added_at")
  const max = kind === "phone" ? L.MAX_PHONES : L.MAX_COMPUTERS
  return { full: (data?.length ?? 0) >= max, devices: data ?? [] }
}

async function pendingGet(userId: string, body: Record<string, unknown>) {
  const row = await ownPending(userId, body.requestId)
  if (!row) return json({ status: "gone" })
  const expired = new Date(row.expires_at) < new Date() && !["approved", "claimed", "denied"].includes(row.status)
  return json({
    status: expired ? "expired" : row.status,
    kind: row.kind,
    sealedInfo: row.sealed_info,
    commit: row.commit_hash,
    phoneNonce: row.phone_nonce,
    devicePub: row.device_pub,
    deviceNonce: row.device_nonce,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    slots: await deviceSlots(userId, row.kind),
    // your own identity keys, still locked by your master key (only your devices can open them)
    identitySecrets: (await admin.from("sweet_accounts").select("identity_secrets").eq("user_id", userId).maybeSingle()).data?.identity_secrets ?? null,
  })
}

async function pendingNonce(userId: string, body: Record<string, unknown>) {
  const row = await ownPending(userId, body.requestId)
  if (!row || new Date(row.expires_at) < new Date()) return fail("gone")
  if (row.status === "matching") return json({ status: "matching", already: true }) // another phone of yours started first
  if (row.status !== "asking") return fail("bad_state")
  const nonce = L.fromB64url(body.phoneNonce, 64)
  if (nonce?.length !== L.NONCE_BYTES) return fail("bad_input")
  await admin.from("sweet_pending_logins").update({ phone_nonce: L.toB64url(nonce), status: "matching" })
    .eq("id", row.id).eq("status", "asking")
  return json({ status: "matching" })
}

async function pendingApprove(userId: string, body: Record<string, unknown>) {
  const row = await ownPending(userId, body.requestId)
  if (!row || new Date(row.expires_at) < new Date()) return fail("gone")
  if (row.status !== "matching" || !row.device_pub || !row.phone_nonce || !row.commit_hash) return fail("bad_state")
  const sealedArk = L.fromB64url(body.sealedArk, 2048)
  const label = typeof body.deviceLabel === "string" ? L.fromB64url(body.deviceLabel, 1024) : null
  const sig = L.fromB64url(body.signature, 128)
  const removeId = typeof body.removeDeviceId === "string" ? body.removeDeviceId : ""
  if (!sealedArk || sealedArk.length < 1163 || !sig) return fail("bad_input")

  // The approver must be one of YOUR phones, proving it with a fresh fingerprint.
  const { data: approver } = await admin.from("sweet_devices").select("id, biometric_pub")
    .eq("id", body.deviceId).eq("user_id", userId).eq("kind", "phone").maybeSingle()
  const spki = approver?.biometric_pub ? L.fromB64url(approver.biometric_pub, 256) : null
  if (!spki) return fail("not_a_phone")
  const msg = await L.approvalMessage(row.id, row.commit_hash, row.phone_nonce, await L.sha256(sealedArk), removeId)
  if (!await L.verifyChipSignature(spki, msg, sig)) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)

  const slots = await deviceSlots(userId, row.kind)
  if (slots.full) {
    if (!removeId || !slots.devices.some((d) => d.id === removeId)) return fail("slots_full")
    if (removeId === approver!.id) return fail("bad_input")
  }
  await admin.from("sweet_pending_logins").update({
    status: "approved",
    sealed_ark: L.toB64url(sealedArk),
    device_label: label ? L.toB64url(label) : null,
    remove_device: slots.full ? removeId : null,
  }).eq("id", row.id).eq("status", "matching")
  return json({ status: "approved" })
}

async function pendingDeny(userId: string, body: Record<string, unknown>) {
  const row = await ownPending(userId, body.requestId)
  if (!row) return fail("gone")
  if (!["waiting", "asking", "matching"].includes(row.status)) return json({ status: row.status })
  await admin.from("sweet_pending_logins").update({ status: "denied" }).eq("id", row.id)
  return json({ status: "denied" })
}

// ---- Devices -------------------------------------------------------------

async function removeDevice(userId: string, deviceId: string, revokeSession = true) {
  const { data: dev } = await admin.from("sweet_devices").delete().eq("id", deviceId).eq("user_id", userId)
    .select("session_id").maybeSingle()
  if (revokeSession && dev?.session_id) await admin.rpc("sweet_revoke_session", { p_session: dev.session_id })
  return !!dev
}

async function devicesList(userId: string) {
  const { data } = await admin.from("sweet_devices").select("id, kind, status, label, added_at, biometric_pub")
    .eq("user_id", userId).order("added_at")
  return json({
    devices: (data ?? []).map((d) => ({
      id: d.id, kind: d.kind, status: d.status, label: d.label, addedAt: d.added_at, hasFingerprint: !!d.biometric_pub,
    })),
    limits: { phone: L.MAX_PHONES, computer: L.MAX_COMPUTERS },
  })
}

async function deviceLabel(userId: string, body: Record<string, unknown>) {
  const label = L.fromB64url(body.label, 1024)
  if (!label || typeof body.deviceId !== "string") return fail("bad_input")
  await admin.from("sweet_devices").update({ label: L.toB64url(label) }).eq("id", body.deviceId).eq("user_id", userId)
  return json({ ok: true })
}

/** Removing any device needs a fresh fingerprint from one of your phones. */
async function deviceRemove(userId: string, body: Record<string, unknown>) {
  const ch = await takeChallenge(body.challengeId, "device")
  if (!ch || ch.user_id !== userId || typeof body.deviceId !== "string") return fail("bad_challenge")
  const { data: approver } = await admin.from("sweet_devices").select("biometric_pub")
    .eq("id", body.approverDeviceId).eq("user_id", userId).eq("kind", "phone").maybeSingle()
  const spki = approver?.biometric_pub ? L.fromB64url(approver.biometric_pub, 256) : null
  const sig = L.fromB64url(body.signature, 128)
  const challenge = L.fromB64url(ch.challenge, 64)
  if (!spki || !sig || !challenge) return fail("not_a_phone")
  if (!await L.verifyChipSignature(spki, await L.removalMessage(challenge, body.deviceId), sig)) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)
  return json({ removed: await removeDevice(userId, body.deviceId) })
}

/** A device removes ITSELF (e.g. "Log out and remove this phone", or a
 * computer logging out). Only the device tied to the calling session. */
async function deviceForgetSelf(req: Request, userId: string, _body: Record<string, unknown>) {
  const token = bearer(req)
  const sessionId = L.sessionIdFromJwt(token)
  if (!sessionId) return json({ removed: false, reason: "no_session_in_token" })
  // The device is the one tied to THIS session (an id remembered by the app can be stale).
  const { data: dev } = await admin.from("sweet_devices").select("id").eq("user_id", userId).eq("session_id", sessionId).maybeSingle()
  if (!dev) return json({ removed: false, reason: "no_device_for_session" })
  // No server-side revoke here: this device signs ITSELF out right after, and
  // revoking first made its own logout clean-up calls slow.
  return json({ removed: await removeDevice(userId, dev.id, false) })
}

/** "Log out" (keep this phone): the device tied to THIS session is marked logged out. */
async function deviceLogout(req: Request, userId: string) {
  const sessionId = L.sessionIdFromJwt(bearer(req))
  if (!sessionId) return fail("not_this_device", 403)
  await admin.from("sweet_devices").update({ status: "logged_out", session_id: null }).eq("user_id", userId).eq("session_id", sessionId)
  return json({ ok: true })
}

async function deviceChallenge(userId: string) {
  if (!await allowed(`devch:${userId}`, 20, 600)) return fail("rate_limited", 429)
  return json(await newChallenge("device", { user_id: userId }))
}

async function registerPhone(userId: string, body: Record<string, unknown>) {
  const ch = await takeChallenge(body.challengeId, "device")
  if (!ch || ch.user_id !== userId) return fail("bad_challenge")
  const spki = L.fromB64url(body.publicKey, 256)
  const sig = L.fromB64url(body.signature, 128)
  const challenge = L.fromB64url(ch.challenge, 64)
  if (!await L.validP256PublicKey(spki) || !sig || !challenge) return fail("bad_input")
  // Proves the key really is in this phone's chip and the fingerprint works.
  if (!await L.verifyChipSignature(spki!, challenge, sig)) return fail("bad_signature")

  // A phone approved by Candy Match already has its row: attach the chip key.
  if (typeof body.deviceId === "string") {
    const { data: row } = await admin.from("sweet_devices").update({ biometric_pub: L.toB64url(spki!) })
      .eq("id", body.deviceId).eq("user_id", userId).eq("kind", "phone").is("biometric_pub", null).select("id").maybeSingle()
    return row ? json({ deviceId: row.id }) : fail("bad_input")
  }

  // An account that is not activated yet has no keys, so its phone rows protect
  // nothing (login is password-only, #52). Clear leftovers of an abandoned
  // activation first, so they can't use up the 2 phone slots.
  const { data: acct } = await admin.from("sweet_accounts").select("activated_at").eq("user_id", userId).maybeSingle()
  if (acct && !acct.activated_at) {
    const { error: clearErr } = await admin.from("sweet_devices").delete().eq("user_id", userId).eq("kind", "phone")
    if (clearErr) return fail("register_failed", 500)
  }

  const { count } = await admin.from("sweet_devices").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("kind", "phone")
  if ((count ?? 0) >= L.MAX_PHONES) return fail("slots_full")

  const token = body.__token as string | undefined
  const { data, error } = await admin.from("sweet_devices")
    .insert({ user_id: userId, kind: "phone", biometric_pub: L.toB64url(spki!), session_id: token ? L.sessionIdFromJwt(token) : null })
    .select("id").single()
  if (error || !data) return fail("register_failed", 500)
  return json({ deviceId: data.id })
}

async function status(userId: string, body: Record<string, unknown> = {}, sessionId: string | null = null) {
  const { data: acct } = await admin.from("sweet_accounts")
    .select("activated_at, created_at, mode").eq("user_id", userId).maybeSingle()
  if (!acct) return json({ sweetId: false })
  const { count } = await admin.from("sweet_devices").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("kind", "phone").eq("status", "active")
  const ageMs = Date.now() - new Date(acct.created_at).getTime()
  // Which device this session belongs to (the truth), and whether the id the
  // app remembers still exists.
  let deviceStatus: string | null = null
  let sessionDeviceId: string | null = null
  if (sessionId) {
    const { data: mine } = await admin.from("sweet_devices").select("id, status").eq("user_id", userId).eq("session_id", sessionId).maybeSingle()
    sessionDeviceId = mine?.id ?? null
    if (mine) deviceStatus = mine.status
  }
  if (!deviceStatus && typeof body.deviceId === "string" && /^[0-9a-f-]{36}$/.test(body.deviceId)) {
    const { data: dev } = await admin.from("sweet_devices").select("status").eq("id", body.deviceId).eq("user_id", userId).maybeSingle()
    deviceStatus = dev?.status ?? "removed"
  }
  return json({
    deviceStatus,
    sessionDeviceId,
    sweetId: true,
    activated: !!acct.activated_at,
    hasPhone: (count ?? 0) > 0,
    mode: acct.mode,
    daysLeft: acct.activated_at ? null : Math.max(0, L.ACTIVATION_DAYS - Math.floor(ageMs / 86_400_000)),
  })
}

async function activate(userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const mode = body.mode
  if (mode !== "biometric" && mode !== "candy_key" && mode !== "screen_lock") return fail("bad_input")
  const candyParams = L.fromB64url(body.candyKeyParams, 64)
  const candyLock = L.fromB64url(body.candyKeyLock, 256)
  const candyLogin = L.fromB64url(body.candyKeyVerifier, 64)
  const signPub = L.fromB64url(body.identitySignPub, 64)
  const hybridPub = L.fromB64url(body.identityHybridPub, 2048)
  const secrets = L.fromB64url(body.identitySecrets, 512)
  if (
    !L.validArgon2Params(candyParams) || !candyLock || candyLock.length < 60 || candyLogin?.length !== 32 ||
    signPub?.length !== 32 || hybridPub?.length !== L.HYBRID_PUBLIC_KEY_BYTES || !secrets || secrets.length < 100
  ) return fail("bad_input")

  const { data: acct } = await admin.from("sweet_accounts").select("activated_at").eq("user_id", userId).maybeSingle()
  if (!acct) return fail("not_sweet_id")
  if (acct.activated_at) return fail("already_activated")
  if (mode !== "candy_key") {
    const { count } = await admin.from("sweet_devices").select("id", { count: "exact", head: true })
      .eq("user_id", userId).eq("kind", "phone").eq("status", "active")
    if (!count) return fail("no_phone")
  }

  const { error } = await admin.from("sweet_accounts").update({
    mode,
    candy_key_params: L.toB64url(candyParams!),
    candy_key_lock: L.toB64url(candyLock),
    candy_key_verifier: await L.candyVerifier(p, candyLogin),
    identity_sign_pub: L.toB64url(signPub),
    identity_hybrid_pub: L.toB64url(hybridPub),
    identity_secrets: L.toB64url(secrets),
    activated_at: new Date().toISOString(),
  }).eq("user_id", userId).is("activated_at", null) // never overwrite an activated account's keys
  if (error) return fail("activate_failed", 500)
  // The unactivated session limit (1 web + 1 app) ends here; the normal device rules take over.
  await admin.from("sweet_unactivated_sessions").delete().eq("user_id", userId)
  return json({ activated: true })
}

// ---- Candy Key recovery (2e-1) -------------------------------------------------
//
// recover-params  { username }                       -> password + Candy Key Argon2 settings, challenge
// recover-start   { username, challengeId, candyKey, loginKey?, forgot, lost, deviceKind }
//      lost=false and a phone exists -> Candy Match approval (like a new-device login)
//      lost=true (or no phone left)  -> 24-hour safety wait (no wait if no devices at all)
// recover-poll / recover-claim (recovering device, recovery secret)
// recover-get / recover-cancel (signed-in devices: the alert card in the Sweet chat)
// password-reset (signed in, one-time token from an approved "forgot password" request)

const RECOVERY_WAIT_HOURS = 24
const RECOVERY_CLAIM_DAYS = 3

async function recoverParams(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "login", clientIp(req)), 30, 600)) return fail("rate_limited", 429)
  const username = L.normalizeUsername(body.username) ?? String(body.username ?? "").slice(0, 64)
  const lookup = await L.loginLookup(p, username)
  const { data: acct } = await admin.from("sweet_accounts").select("password_params, candy_key_params").eq("login_lookup", lookup).maybeSingle()
  return json({
    passwordParams: acct?.password_params ?? await L.fakeArgon2Params(p, username),
    // Unknown names (or accounts without a Candy Key) get believable fake settings.
    candyParams: acct?.candy_key_params ?? await L.fakeArgon2Params(p, `candy|${username}`),
    ...await newChallenge("recover", { login_lookup: lookup }),
  })
}

async function recoverStart(req: Request, body: Record<string, unknown>) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "login", clientIp(req)), 30, 600)) return fail("rate_limited", 429)
  const username = L.normalizeUsername(body.username) ?? String(body.username ?? "").slice(0, 64)
  const lookup = await L.loginLookup(p, username)
  const forgot = body.forgot === true
  const lost = body.lost === true
  const kind = body.deviceKind === "phone" ? "phone" : "computer"
  const candyKey = L.fromB64url(body.candyKey, 64)
  const loginKey = forgot ? null : L.fromB64url(body.loginKey, 64)
  // 3e-d-2: the Candy Key is typed on THIS device. A phone must pass the chip check (not 🔴).
  if (kind === "phone" && !await attestPassOk(body, null)) return json({ status: "attest_required" })
  const ch = await takeChallenge(body.challengeId, "recover")
  if (!ch || ch.login_lookup !== lookup || candyKey?.length !== 32 || (!forgot && loginKey?.length !== L.LOGIN_KEY_BYTES)) {
    return json({ status: "invalid" })
  }

  const { data: acct } = await admin.from("sweet_accounts")
    .select("user_id, login_verifier, candy_key_verifier, login_failures, login_locked_until, identity_hybrid_pub")
    .eq("login_lookup", lookup).maybeSingle()
  const candyV = await L.candyVerifier(p, candyKey) // same work for unknown names
  const passV = loginKey ? await L.loginVerifier(p, loginKey) : ""
  if (acct?.login_locked_until && new Date(acct.login_locked_until) > new Date()) return json({ status: "locked" })
  const candyOk = !!acct?.candy_key_verifier && L.equalBytes(L.utf8(candyV), L.utf8(acct.candy_key_verifier))
  const passOk = forgot || (!!acct && L.equalBytes(L.utf8(passV), L.utf8(acct.login_verifier)))
  if (!acct || !candyOk || !passOk) {
    if (acct) await countFailure(acct)
    return json({ status: "invalid" })
  }
  await admin.from("sweet_accounts").update({ login_failures: 0, login_locked_until: null }).eq("user_id", acct.user_id)

  const { data: devices } = await admin.from("sweet_devices").select("id, kind, biometric_pub").eq("user_id", acct.user_id)
  const phones = (devices ?? []).filter((d) => d.kind === "phone" && d.biometric_pub)

  // Approval from a phone you still have (Candy Match).
  if (!lost && phones.length > 0 && acct.identity_hybrid_pub) {
    const secret = randomBytes(32)
    const { data: pend, error } = await admin.from("sweet_pending_logins").insert({
      user_id: acct.user_id, kind, forgot_password: forgot, secret_hash: L.toB64url(await L.sha256(secret)),
    }).select("id, expires_at").single()
    if (error || !pend) return fail("server_error", 500)
    return json({
      status: "approval",
      pendingId: pend.id,
      pendingSecret: L.toB64url(secret),
      identityHybridPub: acct.identity_hybrid_pub,
      expiresAt: pend.expires_at,
    })
  }

  // Safety wait. No devices at all -> nobody to warn -> no wait.
  const hasDevices = (devices?.length ?? 0) > 0
  const readyAt = new Date(Date.now() + (hasDevices ? RECOVERY_WAIT_HOURS * 3600_000 : 0))
  const secret = randomBytes(32)
  const { data: rec, error } = await admin.from("sweet_recoveries").insert({
    user_id: acct.user_id,
    kind,
    forgot_password: forgot,
    secret_hash: L.toB64url(await L.sha256(secret)),
    ready_at: readyAt.toISOString(),
    expires_at: new Date(readyAt.getTime() + RECOVERY_CLAIM_DAYS * 86400_000).toISOString(),
  }).select("id").single()
  if (error || !rec) return fail("server_error", 500)
  if (hasDevices) await officialMessage(acct.user_id, "sweet_recovery_alert", rec.id)
  return json({ status: "wait", recoveryId: rec.id, recoverySecret: L.toB64url(secret), readyAt: readyAt.toISOString() })
}

async function countFailure(acct: { user_id: string; login_failures: number | null; login_locked_until: string | null }) {
  const failures = (acct.login_failures ?? 0) + 1
  const lock = failures >= L.LOGIN_MAX_FAILURES
  await admin.from("sweet_accounts").update({
    login_failures: lock ? 0 : failures,
    login_locked_until: lock ? new Date(Date.now() + L.LOGIN_LOCK_MINUTES * 60_000).toISOString() : acct.login_locked_until,
  }).eq("user_id", acct.user_id)
}

async function recoveryForDevice(body: Record<string, unknown>) {
  const id = body.recoveryId
  const secret = L.fromB64url(body.secret, 64)
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/.test(id) || secret?.length !== 32) return null
  if (!await allowed(`rec:${id}`, 120, 600)) return "rate_limited" as const
  const { data } = await admin.from("sweet_recoveries").select("*").eq("id", id).maybeSingle()
  if (!data) return null
  if (!L.equalBytes(L.utf8(L.toB64url(await L.sha256(secret))), L.utf8(data.secret_hash))) return null
  return data
}

async function recoverPoll(body: Record<string, unknown>) {
  const row = await recoveryForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return json({ status: "gone" })
  const expired = row.status === "waiting" && new Date(row.expires_at) < new Date()
  return json({ status: expired ? "expired" : row.status, readyAt: row.ready_at })
}

async function recoverClaim(body: Record<string, unknown>) {
  const row = await recoveryForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (!row) return json({ status: "gone" })
  if (row.status !== "waiting") return json({ status: row.status })
  if (new Date(row.expires_at) < new Date()) return json({ status: "expired" })
  if (new Date(row.ready_at) > new Date()) return json({ status: "waiting", readyAt: row.ready_at })

  let newVerifier: string | null = null
  let newParams: string | null = null
  if (row.forgot_password) {
    const p = await peppers()
    const k = L.fromB64url(body.newLoginKey, 64)
    const params = L.fromB64url(body.newPasswordParams, 64)
    if (k?.length !== L.LOGIN_KEY_BYTES || !L.validArgon2Params(params)) return fail("bad_input")
    newVerifier = await L.loginVerifier(p, k)
    newParams = L.toB64url(params!)
  }
  const { data: won } = await admin.from("sweet_recoveries").update({ status: "claimed" })
    .eq("id", row.id).eq("status", "waiting").select("id").maybeSingle()
  if (!won) return json({ status: "claimed" })

  // The old devices were declared lost: remove them all and end their sessions,
  // and drop any half-finished sign-in requests.
  const { data: old } = await admin.from("sweet_devices").select("id").eq("user_id", row.user_id)
  for (const d of old ?? []) await removeDevice(row.user_id, d.id)
  await admin.from("sweet_pending_logins").update({ status: "denied" }).eq("user_id", row.user_id).in("status", ["waiting", "asking", "matching"])

  const { data: acct } = await admin.from("sweet_accounts").select("candy_key_lock").eq("user_id", row.user_id).single()
  if (newVerifier) await admin.from("sweet_accounts").update({ login_verifier: newVerifier, password_params: newParams }).eq("user_id", row.user_id)
  const session = await mintSession(row.user_id)
  const { data: dev, error } = await admin.from("sweet_devices").insert({
    user_id: row.user_id, kind: row.kind, session_id: L.sessionIdFromJwt(session.access_token),
  }).select("id").single()
  if (error || !dev) return fail("server_error", 500)
  return json({ status: "claimed", session, candyKeyLock: acct?.candy_key_lock, userId: row.user_id, deviceId: dev.id })
}

/** The recovering device gives up ("Stop recovery"): the alert on the other devices ends too. */
async function recoverAbort(body: Record<string, unknown>) {
  const row = await recoveryForDevice(body)
  if (row === "rate_limited") return fail("rate_limited", 429)
  if (row && row.status === "waiting") await admin.from("sweet_recoveries").update({ status: "cancelled" }).eq("id", row.id)
  return json({ status: "cancelled" })
}

async function recoverGet(userId: string, body: Record<string, unknown>) {
  if (typeof body.recoveryId !== "string" || !/^[0-9a-f-]{36}$/.test(body.recoveryId)) return json({ status: "gone" })
  const { data } = await admin.from("sweet_recoveries").select("status, ready_at, created_at, expires_at, forgot_password")
    .eq("id", body.recoveryId).eq("user_id", userId).maybeSingle()
  if (!data) return json({ status: "gone" })
  const expired = data.status === "waiting" && new Date(data.expires_at) < new Date()
  return json({ status: expired ? "expired" : data.status, readyAt: data.ready_at, createdAt: data.created_at, forgotPassword: data.forgot_password })
}

/** Any signed-in device of the account can stop a recovery during the wait. */
async function recoverCancel(userId: string, body: Record<string, unknown>) {
  if (typeof body.recoveryId !== "string") return fail("bad_input")
  await admin.from("sweet_recoveries").update({ status: "cancelled" })
    .eq("id", body.recoveryId).eq("user_id", userId).eq("status", "waiting")
  return json({ status: "cancelled" })
}

/** New password after an approved "forgot password" request (one-time token). */
async function passwordReset(userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const token = L.fromB64url(body.resetToken, 64)
  const k = L.fromB64url(body.newLoginKey, 64)
  const params = L.fromB64url(body.newPasswordParams, 64)
  if (token?.length !== 32 || k?.length !== L.LOGIN_KEY_BYTES || !L.validArgon2Params(params) || typeof body.pendingId !== "string") {
    return fail("bad_input")
  }
  const { data: row } = await admin.from("sweet_pending_logins").select("id, reset_hash")
    .eq("id", body.pendingId).eq("user_id", userId).eq("forgot_password", true).maybeSingle()
  if (!row?.reset_hash || !L.equalBytes(L.utf8(L.toB64url(await L.sha256(token))), L.utf8(row.reset_hash))) return fail("bad_token")
  await admin.from("sweet_accounts").update({ login_verifier: await L.loginVerifier(p, k), password_params: L.toB64url(params!) }).eq("user_id", userId)
  await admin.from("sweet_pending_logins").update({ reset_hash: null }).eq("id", row.id)
  return json({ ok: true })
}

// ---- Phone check: hardware key attestation (3e-d-2) -----------------------------
//
// The phone's chip signs a statement about the phone (attestation.ts). A 🔴
// phone (proven unlocked / modified / not the real Sweet / leaked chip key) is
// refused the actions that show or take the Candy Key. NOTHING about the
// verdict is stored: the only row is a short-lived, single-use "pass"
// (sweet_challenges, deleted when used or by the cleanup job).
//
// Google is involved on the SERVER only: its public list of revoked chip keys
// is fetched when a check runs and kept in this function's memory (6 h).
// Nothing is saved in the database; if Google can't be reached, that part is
// skipped (the user is never blocked because of Google).
//
// Secrets / settings:
//   SWEET_APP_CERT_SHA256   SHA-256 of Sweet's signing certificate(s), hex, comma separated.
//                           Unset = the "real Sweet app" part is skipped.
//   SWEET_ATTEST_TEST_RED   TEST ONLY: "all" or comma-separated user ids treated as 🔴.
//                           Remove after testing.

const REVOKED_URL = "https://android.googleapis.com/attestation/status"
let revokedCache: { set: Set<string>; at: number } | null = null

async function revokedSerials(): Promise<Set<string> | null> {
  if (revokedCache && Date.now() - revokedCache.at < 6 * 3600_000) return revokedCache.set
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 3000)
  try {
    const r = await fetch(REVOKED_URL, { signal: ctl.signal })
    if (!r.ok) return revokedCache?.set ?? null
    const j = await r.json()
    const set = new Set(Object.keys(j?.entries ?? {}).map((s) => s.toLowerCase()))
    revokedCache = { set, at: Date.now() }
    return set
  } catch {
    return revokedCache?.set ?? null
  } finally {
    clearTimeout(timer)
  }
}

function appDigests(): string[] {
  return (Deno.env.get("SWEET_APP_CERT_SHA256") ?? "").split(",")
    .map((s) => s.replace(/[^0-9a-fA-F]/g, "").toLowerCase()).filter((s) => s.length === 64)
}

function testRed(userId: string | null): boolean {
  const v = (Deno.env.get("SWEET_ATTEST_TEST_RED") ?? "").trim()
  if (!v) return false
  if (v === "all") return true
  return !!userId && v.split(",").map((s) => s.trim()).includes(userId)
}

/** Standard base64 (from the phone) → bytes, strict. */
function fromStdB64(text: unknown, maxBytes: number): Uint8Array | null {
  if (typeof text !== "string") return null
  return L.fromB64url(text.replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_"), maxBytes)
}

async function attestChallenge(req: Request) {
  const p = await peppers()
  if (!await allowed(await L.networkBucket(p, "attest", clientIp(req)), 40, 600)) return fail("rate_limited", 429)
  const userId = await signedInUser(req)
  return json(await newChallenge("attest", userId ? { user_id: userId } : {}))
}

async function attestVerify(req: Request, body: Record<string, unknown>) {
  const ch = await takeChallenge(body.challengeId, "attest")
  const userId = await signedInUser(req)
  if (!ch || (ch.user_id && ch.user_id !== userId)) return fail("bad_challenge")
  const raw = Array.isArray(body.chain) ? body.chain.slice(0, A.MAX_CHAIN + 1) : []
  const ders = raw.map((c) => fromStdB64(c, A.MAX_CERT_BYTES) ?? new Uint8Array())
  const res = await A.verifyAttestation(ders, {
    challenge: L.fromB64url(ch.challenge, 64) ?? new Uint8Array(),
    packageName: "com.sweet.app",
    appDigests: appDigests(),
    revoked: await revokedSerials(),
  })
  const level = testRed(userId) ? "red" : res.level
  const reasons: string[] = testRed(userId) ? [...res.reasons, "test_red"] : res.reasons
  if (level === "red" || body.wantPass === false) return json({ level, reasons })
  const pass = await newChallenge("attest-pass", userId ? { user_id: userId } : {})
  return json({ level, reasons, passId: pass.challengeId })
}

/** A single-use pass from attest-verify (this phone was not 🔴 a moment ago). */
async function attestPassOk(body: Record<string, unknown>, userId: string | null): Promise<boolean> {
  const pass = await takeChallenge(body.attestPass, "attest-pass")
  return !!pass && (pass.user_id ?? null) === userId
}

// ---- Important actions: PIN, new Candy Key, password change (2e-2) -----------

type PinCheck = "ok" | "bad_pin" | "pin_locked" | "pin_required"

/** Shared phone PIN check. No PIN set -> always ok. 5 wrong tries -> 15 min lock. */
async function checkPin(userId: string, pinKeyB64: unknown): Promise<{ result: PinCheck; triesLeft?: number }> {
  const { data: acct } = await admin.from("sweet_accounts").select("pin_verifier, pin_failures, pin_locked_until").eq("user_id", userId).single()
  if (!acct?.pin_verifier) return { result: "ok" }
  if (acct.pin_locked_until && new Date(acct.pin_locked_until) > new Date()) return { result: "pin_locked" }
  const pinKey = L.fromB64url(pinKeyB64, 64)
  if (!pinKey) return { result: "pin_required" }
  const p = await peppers()
  if (pinKey.length === 32 && L.equalBytes(L.utf8(await L.pinVerifier(p, pinKey)), L.utf8(acct.pin_verifier))) {
    if (acct.pin_failures) await admin.from("sweet_accounts").update({ pin_failures: 0, pin_locked_until: null }).eq("user_id", userId)
    return { result: "ok" }
  }
  const failures = (acct.pin_failures ?? 0) + 1
  const lock = failures >= L.PIN_MAX_FAILURES
  await admin.from("sweet_accounts").update({
    pin_failures: lock ? 0 : failures,
    pin_locked_until: lock ? new Date(Date.now() + L.PIN_LOCK_MINUTES * 60_000).toISOString() : null,
  }).eq("user_id", userId)
  return lock ? { result: "pin_locked" } : { result: "bad_pin", triesLeft: L.PIN_MAX_FAILURES - failures }
}

function pinFail(c: { result: PinCheck; triesLeft?: number }) {
  return json({ error: c.result, triesLeft: c.triesLeft }, 403)
}

/** One of YOUR phones signs this exact action with a fresh fingerprint. */
async function phoneSigned(userId: string, body: Record<string, unknown>, purpose: string, detail: Uint8Array): Promise<boolean> {
  const ch = await takeChallenge(body.challengeId, "device")
  if (!ch || ch.user_id !== userId) return false
  const { data: phone } = await admin.from("sweet_devices").select("biometric_pub")
    .eq("id", body.approverDeviceId).eq("user_id", userId).eq("kind", "phone").maybeSingle()
  const spki = phone?.biometric_pub ? L.fromB64url(phone.biometric_pub, 256) : null
  const sig = L.fromB64url(body.signature, 128)
  const challenge = L.fromB64url(ch.challenge, 64)
  if (!spki || !sig || !challenge) return false
  return L.verifyChipSignature(spki, await L.actionMessage(purpose, challenge, detail), sig)
}

async function pinStatus(userId: string) {
  const { data } = await admin.from("sweet_accounts").select("pin_params, pin_verifier, pin_locked_until").eq("user_id", userId).single()
  const locked = data?.pin_locked_until && new Date(data.pin_locked_until) > new Date() ? data.pin_locked_until : null
  return json({ hasPin: !!data?.pin_verifier, params: data?.pin_params ?? null, lockedUntil: locked })
}

/** Turn on / change / turn off the shared phone PIN (phone fingerprint + old PIN if one exists). */
async function pinSet(userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const remove = body.remove === true
  const params = remove ? null : L.fromB64url(body.newPinParams, 64)
  const newKey = remove ? null : L.fromB64url(body.newPinKey, 64)
  if (!remove && (!L.validArgon2Params(params) || newKey?.length !== 32)) return fail("bad_input")
  const detail = L.utf8(remove ? "remove" : L.toB64url(newKey!))
  if (!await phoneSigned(userId, body, "pin-set", detail)) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)
  await admin.from("sweet_accounts").update({
    pin_params: remove ? null : L.toB64url(params!),
    pin_verifier: remove ? null : await L.pinVerifier(p, newKey!),
    pin_failures: 0,
    pin_locked_until: null,
  }).eq("user_id", userId)
  return json({ hasPin: !remove })
}

/** A new Candy Key (old words stop working). Phone fingerprint + PIN if on. */
async function candyKeyReplace(req: Request, userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const params = L.fromB64url(body.candyKeyParams, 64)
  const lock = L.fromB64url(body.candyKeyLock, 256)
  const login = L.fromB64url(body.candyKeyVerifier, 64)
  if (!L.validArgon2Params(params) || !lock || lock.length < 60 || login?.length !== 32) return fail("bad_input")
  // 3e-d-2: the new words are shown on THIS device. A phone must pass the chip check (not 🔴).
  const sid = L.sessionIdFromJwt(bearer(req))
  const { data: me } = sid
    ? await admin.from("sweet_devices").select("kind").eq("user_id", userId).eq("session_id", sid).maybeSingle()
    : { data: null }
  if (me?.kind === "phone" && !await attestPassOk(body, userId)) return fail("attest_required", 403)
  if (!await phoneSigned(userId, body, "candy-key", await L.sha256(lock))) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)
  await admin.from("sweet_accounts").update({
    candy_key_params: L.toB64url(params!),
    candy_key_lock: L.toB64url(lock),
    candy_key_verifier: await L.candyVerifier(p, login),
  }).eq("user_id", userId)
  // Anything started with the OLD Candy Key stops here.
  await admin.from("sweet_recoveries").update({ status: "cancelled" }).eq("user_id", userId).eq("status", "waiting")
  return json({ replaced: true })
}

// ---- Reset my keys (3e-e) -----------------------------------------------------------
//
// New account keys (next generation) + new master key + new Candy Key, made on
// THIS phone. Needs: this phone (the session's own device, kind phone), the chip
// check pass (not 🔴), the current password, this phone's fingerprint over the
// exact new keys, the shared-phone PIN if on, and 72 h since the last reset.
// The database part (sweet_keys_reset) is all or nothing: old public keys become
// vouched history, recoveries / sign-ins / approvals are cancelled, this phone
// continues as a new device row and every other device is signed out + removed.

const KEY_RESET_HOURS = 72

async function keysResetInfo(userId: string) {
  const { data } = await admin.from("sweet_accounts").select("last_key_reset, identity_generation").eq("user_id", userId).single()
  const last = data?.last_key_reset ? new Date(data.last_key_reset).getTime() : null
  return json({
    lastReset: data?.last_key_reset ?? null,
    nextAt: last ? new Date(last + KEY_RESET_HOURS * 3600_000).toISOString() : null,
    generation: data?.identity_generation ?? 1,
  })
}

async function keysReset(req: Request, userId: string, body: Record<string, unknown>) {
  const signPub = L.fromB64url(body.identitySignPub, 64)
  const hybridPub = L.fromB64url(body.identityHybridPub, 2048)
  const secrets = L.fromB64url(body.identitySecrets, 16384)
  const vouch = L.fromB64url(body.vouch, 128)
  const params = L.fromB64url(body.candyKeyParams, 64)
  const lock = L.fromB64url(body.candyKeyLock, 256)
  const login = L.fromB64url(body.candyKeyVerifier, 64)
  const label = typeof body.deviceLabel === "string" ? L.fromB64url(body.deviceLabel, 1024) : null
  if (
    signPub?.length !== 32 || hybridPub?.length !== L.HYBRID_PUBLIC_KEY_BYTES || !secrets || secrets.length < 100 ||
    vouch?.length !== 64 || !L.validArgon2Params(params) || !lock || lock.length < 60 || login?.length !== 32
  ) return fail("bad_input")

  // Only from the phone this session belongs to (never a computer, never another device's session).
  const sid = L.sessionIdFromJwt(bearer(req))
  const { data: me } = sid
    ? await admin.from("sweet_devices").select("id, kind").eq("user_id", userId).eq("session_id", sid).maybeSingle()
    : { data: null }
  if (!me || me.kind !== "phone") return fail("not_a_phone", 403)

  const { data: acct } = await admin.from("sweet_accounts").select("last_key_reset").eq("user_id", userId).single()
  if (acct?.last_key_reset && Date.now() - new Date(acct.last_key_reset).getTime() < KEY_RESET_HOURS * 3600_000) {
    return json({ error: "reset_cooldown", nextAt: new Date(new Date(acct.last_key_reset).getTime() + KEY_RESET_HOURS * 3600_000).toISOString() }, 429)
  }

  if (!await attestPassOk(body, userId)) return fail("attest_required", 403)
  const cur = await checkCurrentPassword(userId, body.currentLoginKey)
  if (cur !== "ok") return fail(cur === "locked" ? "locked" : "wrong_password", 403)
  if (body.approverDeviceId !== me.id) return fail("bad_signature")
  const detail = await L.sha256(L.concat(signPub, hybridPub, await L.sha256(secrets), await L.sha256(lock), vouch))
  if (!await phoneSigned(userId, body, "keys-reset", detail)) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)

  const p = await peppers()
  const { data: newDevice, error } = await admin.rpc("sweet_keys_reset", {
    p_user: userId,
    p_old_device: me.id,
    p_session: sid,
    p_sign_pub: L.toB64url(signPub),
    p_hybrid_pub: L.toB64url(hybridPub),
    p_secrets: L.toB64url(secrets),
    p_vouch: L.toB64url(vouch),
    p_candy_params: L.toB64url(params!),
    p_candy_lock: L.toB64url(lock),
    p_candy_verifier: await L.candyVerifier(p, login),
    p_label: label ? L.toB64url(label) : null,
  })
  if (error) {
    const msg = error.message ?? ""
    if (msg.includes("reset_cooldown")) return fail("reset_cooldown", 429)
    console.error("sweet-id keys-reset", msg)
    return fail("server_error", 500)
  }
  // The database's own clock: phones compare it with chat keys' server times
  // (a wrong phone clock must never decide which chat keys are "before the reset").
  const { data: after } = await admin.from("sweet_accounts").select("last_key_reset").eq("user_id", userId).single()
  return json({ deviceId: newDevice, resetAt: after?.last_key_reset ?? new Date().toISOString() })
}

async function passwordInfo(userId: string) {
  const { data } = await admin.from("sweet_accounts").select("password_params, candy_key_params").eq("user_id", userId).single()
  const { count } = await admin.from("sweet_devices").select("id", { count: "exact", head: true })
    .eq("user_id", userId).eq("kind", "phone").not("biometric_pub", "is", null)
  return json({ passwordParams: data?.password_params, candyParams: data?.candy_key_params, phones: count ?? 0 })
}

async function checkCurrentPassword(userId: string, loginKeyB64: unknown) {
  const p = await peppers()
  const k = L.fromB64url(loginKeyB64, 64)
  const { data: acct } = await admin.from("sweet_accounts")
    .select("user_id, login_verifier, login_failures, login_locked_until").eq("user_id", userId).single()
  if (!acct) return "invalid"
  if (acct.login_locked_until && new Date(acct.login_locked_until) > new Date()) return "locked"
  if (k?.length === 32 && L.equalBytes(L.utf8(await L.loginVerifier(p, k)), L.utf8(acct.login_verifier))) return "ok"
  await countFailure(acct)
  return "invalid"
}

/** Change password with the Candy Key: current password + Candy Key. */
async function passwordChange(userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const cur = await checkCurrentPassword(userId, body.currentLoginKey)
  if (cur !== "ok") return fail(cur === "locked" ? "locked" : "wrong_password", 403)
  const candy = L.fromB64url(body.candyKey, 64)
  const { data: acct } = await admin.from("sweet_accounts").select("candy_key_verifier").eq("user_id", userId).single()
  if (!candy || candy.length !== 32 || !acct?.candy_key_verifier ||
      !L.equalBytes(L.utf8(await L.candyVerifier(p, candy)), L.utf8(acct.candy_key_verifier))) {
    return fail("wrong_candy_key", 403)
  }
  const k = L.fromB64url(body.newLoginKey, 64)
  const params = L.fromB64url(body.newPasswordParams, 64)
  if (k?.length !== 32 || !L.validArgon2Params(params)) return fail("bad_input")
  await admin.from("sweet_accounts").update({ login_verifier: await L.loginVerifier(p, k), password_params: L.toB64url(params!) }).eq("user_id", userId)
  return json({ changed: true })
}

/** Change password with approval from another device: current password, then a request in the Sweet chat. */
async function passwordChangeRequest(req: Request, userId: string, body: Record<string, unknown>) {
  const p = await peppers()
  const cur = await checkCurrentPassword(userId, body.currentLoginKey)
  if (cur !== "ok") return fail(cur === "locked" ? "locked" : "wrong_password", 403)
  const k = L.fromB64url(body.newLoginKey, 64)
  const params = L.fromB64url(body.newPasswordParams, 64)
  const label = typeof body.label === "string" ? L.fromB64url(body.label, 1024) : null
  if (k?.length !== 32 || !L.validArgon2Params(params)) return fail("bad_input")
  const { data: row, error } = await admin.from("sweet_approvals").insert({
    user_id: userId,
    purpose: "password_change",
    requester_session: L.sessionIdFromJwt(bearer(req)),
    requester_label: label ? L.toB64url(label) : null,
    staged_verifier: await L.loginVerifier(p, k),
    staged_params: L.toB64url(params!),
  }).select("id, expires_at").single()
  if (error || !row) return fail("server_error", 500)
  await officialMessage(userId, "sweet_approval_request", row.id)
  return json({ approvalId: row.id, expiresAt: row.expires_at })
}

async function approvalGet(req: Request, userId: string, body: Record<string, unknown>) {
  if (typeof body.approvalId !== "string") return json({ status: "gone" })
  const { data } = await admin.from("sweet_approvals").select("status, purpose, requester_session, requester_label, created_at, expires_at")
    .eq("id", body.approvalId).eq("user_id", userId).maybeSingle()
  if (!data) return json({ status: "gone" })
  const expired = data.status === "asking" && new Date(data.expires_at) < new Date()
  return json({
    status: expired ? "expired" : data.status,
    purpose: data.purpose,
    label: data.requester_label,
    createdAt: data.created_at,
    expiresAt: data.expires_at,
    isRequester: !!data.requester_session && data.requester_session === L.sessionIdFromJwt(bearer(req)),
  })
}

/** Tells a waiting screen right away (Supabase Realtime broadcast). The topic
 * is the request's random id, and only the new status is sent: no secrets.
 * Best effort: the waiting screen still does one slow check as a fallback. */
async function broadcastStatus(topic: string, status: string) {
  try {
    await fetch(`${SUPABASE_URL}/realtime/v1/api/broadcast`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: adminKey(), Authorization: `Bearer ${adminKey()}` },
      body: JSON.stringify({ messages: [{ topic, event: "status", payload: { status } }] }),
    })
  } catch {
    /* the waiting screen's fallback check will pick it up */
  }
}

/** Approve (phone fingerprint + PIN if on) or deny a request. */
async function approvalDecide(req: Request, userId: string, body: Record<string, unknown>) {
  if (typeof body.approvalId !== "string") return fail("bad_input")
  const { data: row } = await admin.from("sweet_approvals").select("*").eq("id", body.approvalId).eq("user_id", userId).maybeSingle()
  if (!row || row.status !== "asking" || new Date(row.expires_at) < new Date()) return fail("gone")
  if (row.requester_session && row.requester_session === L.sessionIdFromJwt(bearer(req))) return fail("not_from_same_device", 403)
  if (body.approve !== true) {
    await admin.from("sweet_approvals").update({ status: "denied" }).eq("id", row.id)
    await broadcastStatus(`sweet-approval-${row.id}`, "denied")
    return json({ status: "denied" })
  }
  if (!await phoneSigned(userId, body, "approve-password", L.utf8(row.id))) return fail("bad_signature")
  const pin = await checkPin(userId, body.pinKey)
  if (pin.result !== "ok") return pinFail(pin)
  const { data: won } = await admin.from("sweet_approvals").update({ status: "approved" }).eq("id", row.id).eq("status", "asking").select("id").maybeSingle()
  if (!won) return fail("gone")
  await admin.from("sweet_accounts").update({ login_verifier: row.staged_verifier, password_params: row.staged_params }).eq("user_id", userId)
  await broadcastStatus(`sweet-approval-${row.id}`, "approved")
  return json({ status: "approved" })
}

serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS })
  if (req.method !== "POST") return fail("method", 405)
  let body: Record<string, unknown>
  try {
    body = await req.json()
    if (!body || typeof body !== "object") throw new Error()
  } catch {
    return fail("bad_json")
  }
  try {
    switch (body.action) {
      case "check-username": return await checkUsername(req, body)
      case "signup": return await signup(req, body)
      case "login-start": return await loginStart(req, body)
      case "login-finish": return await loginFinish(req, body)
      case "pending-hello": return await pendingHello(body)
      case "pending-poll": return await pendingPoll(body)
      case "pending-reveal": return await pendingReveal(body)
      case "pending-claim": return await pendingClaim(body)
      case "pending-cancel": return await pendingCancel(body)
      case "recover-params": return await recoverParams(req, body)
      case "recover-start": return await recoverStart(req, body)
      case "recover-poll": return await recoverPoll(body)
      case "recover-claim": return await recoverClaim(body)
      case "recover-abort": return await recoverAbort(body)
      case "attest-challenge": return await attestChallenge(req)
      case "attest-verify": return await attestVerify(req, body)
      case "device-challenge":
      case "register-phone":
      case "status":
      case "activate":
      case "pending-get":
      case "pending-nonce":
      case "pending-approve":
      case "pending-deny":
      case "devices-list":
      case "device-label":
      case "device-remove":
      case "device-logout":
      case "device-forget-self":
      case "recover-get":
      case "recover-cancel":
      case "password-reset":
      case "pin-status":
      case "pin-set":
      case "candy-key-replace":
      case "password-info":
      case "password-change":
      case "password-change-request":
      case "approval-get":
      case "approval-decide":
      case "keys-reset-info":
      case "keys-reset": {
        const userId = await signedInUser(req)
        if (!userId) return fail("unauthorized", 401)
        switch (body.action) {
          case "device-challenge": return await deviceChallenge(userId)
          case "register-phone": return await registerPhone(userId, { ...body, __token: bearer(req) })
          case "status": return await status(userId, body, L.sessionIdFromJwt(bearer(req)))
          case "activate": return await activate(userId, body)
          case "pending-get": return await pendingGet(userId, body)
          case "pending-nonce": return await pendingNonce(userId, body)
          case "pending-approve": return await pendingApprove(userId, body)
          case "pending-deny": return await pendingDeny(userId, body)
          case "devices-list": return await devicesList(userId)
          case "device-label": return await deviceLabel(userId, body)
          case "device-remove": return await deviceRemove(userId, body)
          case "device-forget-self": return await deviceForgetSelf(req, userId, body)
          case "recover-get": return await recoverGet(userId, body)
          case "recover-cancel": return await recoverCancel(userId, body)
          case "password-reset": return await passwordReset(userId, body)
          case "pin-status": return await pinStatus(userId)
          case "pin-set": return await pinSet(userId, body)
          case "candy-key-replace": return await candyKeyReplace(req, userId, body)
          case "password-info": return await passwordInfo(userId)
          case "password-change": return await passwordChange(userId, body)
          case "password-change-request": return await passwordChangeRequest(req, userId, body)
          case "approval-get": return await approvalGet(req, userId, body)
          case "approval-decide": return await approvalDecide(req, userId, body)
          case "keys-reset-info": return await keysResetInfo(userId)
          case "keys-reset": return await keysReset(req, userId, body)
          default: return await deviceLogout(req, userId)
        }
      }
      default: return fail("unknown_action")
    }
  } catch (e) {
    console.error("sweet-id", body.action, (e as Error)?.message) // never logs secrets or bodies
    return fail("server_error", 500)
  }
})
