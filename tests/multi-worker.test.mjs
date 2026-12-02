import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import {
  RANDOM_PAIR_COOLDOWN_MS,
  buildEcdsaSignedHeaders,
  buildSignedHeaders,
  deriveParticipantSessionKeyFromSecret,
  deriveSessionKeyFromSecret,
  extractEnvWorkerConfigs,
  generateEcdsaKeyPairJwks,
  getWorker1UrlConfig,
  mintParticipantSessionToken,
  normalizeRandomPairKey,
  normalizeWorkerBaseUrl,
  parseEnvWorkersHeader,
  resolveCountryNameFromCode,
  selectWorkerCandidates,
  verifyEcdsaSignedRequest
} from '../lib/multi-worker-shared.js';
import { attachDiscussionServer } from '../lib/discussion-server.js';

function startNodeClusterMember(options) {
  return new Promise((resolve) => {
    const app = express();
    app.use(express.json());
    const server = http.createServer(app);
    const cluster = attachDiscussionServer(server, { env: {}, ...options });

    app.get('/api/discussion/ice-config', async (req, res) => {
      const cfg = await cluster.dispatchIceConfigForRequest(req);
      res.json(cfg);
    });
    cluster.attachRoutes(app);

    server.listen(options?.listenPort || 0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        port: addr.port,
        baseUrl: `http://127.0.0.1:${addr.port}`,
        wsUrl: `ws://127.0.0.1:${addr.port}/ws/discussion`,
        app,
        server,
        cluster
      });
    });
  });
}

function connectClient(wsUrl, options = {}) {
  return new Promise((resolve, reject) => {
    let connectUrl = wsUrl;
    if (options.sessionToken) {
      const parsed = new URL(wsUrl);
      parsed.searchParams.set('session', options.sessionToken);
      connectUrl = parsed.toString();
    }
    const ws = new WebSocket(connectUrl, options.headers ? { headers: options.headers } : undefined);
    const queue = [];
    const waiters = [];

    ws.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8'));
      const idx = waiters.findIndex((w) => w.predicate(msg));
      if (idx !== -1) {
        const w = waiters.splice(idx, 1)[0];
        clearTimeout(w.timer);
        w.resolve(msg);
      } else {
        queue.push(msg);
      }
    });

    function nextMessage(predicate, timeoutMs = 5000) {
      const qIdx = queue.findIndex(predicate);
      if (qIdx !== -1) {
        return Promise.resolve(queue.splice(qIdx, 1)[0]);
      }
      return new Promise((res, rej) => {
        const timer = setTimeout(() => {
          const i = waiters.findIndex((w) => w.resolve === res);
          if (i !== -1) waiters.splice(i, 1);
          rej(new Error(`Timed out waiting for WS message (${timeoutMs}ms). Buffered: ${JSON.stringify(queue)}`));
        }, timeoutMs);
        waiters.push({ predicate, resolve: res, reject: rej, timer });
      });
    }

    function send(payload) {
      ws.send(JSON.stringify(payload));
    }

    function close() {
      return new Promise((res) => {
        if (ws.readyState === WebSocket.CLOSED) return res();
        ws.once('close', () => res());
        ws.close();
      });
    }

    ws.once('error', reject);
    ws.once('open', async () => {
      try {
        const init = await nextMessage((m) => m.type === 'session:init');
        resolve({
          ws,
          clientId: init.clientId,
          participantKey: init.participantKey,
          sessionToken: init.sessionToken,
          sessionRestored: init.sessionRestored,
          workerId: init.workerId,
          initLobby: init.lobby,
          initMsg: init,
          nextMessage,
          send,
          close
        });
      } catch (e) {
        reject(e);
      }
    });
  });
}

async function runTests() {
  const SHARED_SECRET = 'test-cluster-secret-key-0123456789abcdef';
  const WRONG_SECRET = 'attacker-wrong-secret-0123456789abcdef';

  console.log('1. Testing SSRF URL validation & unlimited dynamic env worker discovery...');
  assert.equal(normalizeWorkerBaseUrl('http://169.254.169.254/latest/meta-data').ok, false);
  assert.equal(normalizeWorkerBaseUrl('https://10.0.0.5/').ok, false);
  assert.equal(normalizeWorkerBaseUrl('https://user:pass@example.workers.dev').ok, false);
  assert.equal(normalizeWorkerBaseUrl('http://127.0.0.1:8787', { allowInsecureLocalDev: false }).ok, false);

  const validHttps = normalizeWorkerBaseUrl('https://afriwidget-w2.acct.workers.dev/ws/discussion');
  assert.equal(validHttps.ok, true);
  assert.equal(validHttps.httpOrigin, 'https://afriwidget-w2.acct.workers.dev');
  assert.equal(validHttps.wsUrl, 'wss://afriwidget-w2.acct.workers.dev/ws/discussion');

  const dynamicEnv = {
    WORKER_1_URL: 'https://w1.acct1.workers.dev',
    WORKER_1_LABEL: 'Legacy Label Ignored',
    WORKER_2_URL: 'https://w2.acct2.workers.dev',
    WORKER_2_SECRET: 'legacy-secret-ignored',
    WORKER_9_URL: 'https://w9.acct9.workers.dev',
    WORKER_15_URL: 'https://w15.acct15.workers.dev',
    DISCUSSION_WORKER_URLS: 'https://w20.acct20.workers.dev, https://w21.acct21.workers.dev',
    PRIMARY_WORKER_URL: 'https://legacy-primary.workers.dev',
    COORDINATOR_URL: 'https://legacy-coord.workers.dev'
  };
  const discovered = extractEnvWorkerConfigs(dynamicEnv);
  assert.equal(discovered.length, 4, 'Should discover only numbered WORKER_1_URL..WORKER_N_URL and ignore legacy env vars');
  assert.deepEqual(
    discovered.map((w) => w.workerNumber),
    [1, 2, 9, 15],
    'Should sort numbered workers numerically'
  );
  assert.equal(discovered[0].label, 'Worker 1 (Coordinator)');
  assert.equal(discovered.find((w) => w.envKey === 'WORKER_15_URL')?.httpOrigin, 'https://w15.acct15.workers.dev');

  const w1Cfg = getWorker1UrlConfig(dynamicEnv);
  assert.equal(w1Cfg.ok, true);
  assert.equal(w1Cfg.httpOrigin, 'https://w1.acct1.workers.dev');
  const parsedHeaderWorkers = parseEnvWorkersHeader(JSON.stringify([
    { workerNumber: 2, httpOrigin: 'https://w2.acct2.workers.dev', label: 'W2' },
    { workerNumber: 9, httpOrigin: 'http://169.254.169.254', label: 'Blocked SSRF' }
  ]));
  assert.equal(parsedHeaderWorkers.length, 1);
  assert.equal(parsedHeaderWorkers[0].httpOrigin, 'https://w2.acct2.workers.dev');

  const derivedSessionKey = await deriveSessionKeyFromSecret(SHARED_SECRET);
  assert.equal(typeof derivedSessionKey, 'string');
  assert.equal(derivedSessionKey.length, 64);

  // Verify ECDSA request signing + replay rejection directly
  const testPair = await generateEcdsaKeyPairJwks();
  const seenTestNonces = new Set();
  const checkTestNonce = (n) => {
    if (seenTestNonces.has(n)) return false;
    seenTestNonces.add(n);
    return true;
  };
  const ecdsaHdrs = await buildEcdsaSignedHeaders({
    privateKeyJwk: testPair.privateKeyJwk,
    senderId: 'coord:test',
    method: 'POST',
    pathAndQuery: '/internal/verify',
    bodyText: '{"hello":1}'
  });
  const ecdsaReq1 = new Request('https://w2.example.workers.dev/internal/verify', {
    method: 'POST',
    headers: { ...ecdsaHdrs, 'Content-Type': 'application/json' },
    body: '{"hello":1}'
  });
  const ecdsaRes1 = await verifyEcdsaSignedRequest(ecdsaReq1, '{"hello":1}', testPair.publicKeyJwk, checkTestNonce);
  assert.equal(ecdsaRes1.ok, true);
  const ecdsaReqReplay = new Request('https://w2.example.workers.dev/internal/verify', {
    method: 'POST',
    headers: { ...ecdsaHdrs, 'Content-Type': 'application/json' },
    body: '{"hello":1}'
  });
  const ecdsaResReplay = await verifyEcdsaSignedRequest(ecdsaReqReplay, '{"hello":1}', testPair.publicKeyJwk, checkTestNonce);
  assert.equal(ecdsaResReplay.ok, false);
  assert.equal(ecdsaResReplay.code, 'REPLAY_DETECTED');

  assert.equal(resolveCountryNameFromCode('GH'), 'Ghana');
  assert.equal(resolveCountryNameFromCode('ng'), 'Nigeria');
  assert.equal(resolveCountryNameFromCode('XX'), 'Unknown country');
  assert.equal(resolveCountryNameFromCode('T1'), 'Unknown country');
  assert.equal(resolveCountryNameFromCode(''), 'Unknown country');

  // Test load balancer spread & offline exclusion
  const lbList = [
    { id: 'w1', wsUrl: 'wss://w1/ws/discussion', enabled: true, status: 'online', activeConnections: 180, maxConnections: 250 },
    { id: 'w2', wsUrl: 'wss://w2/ws/discussion', enabled: true, status: 'online', activeConnections: 10, maxConnections: 250 },
    { id: 'w3', wsUrl: 'wss://w3/ws/discussion', enabled: true, status: 'offline', activeConnections: 0, maxConnections: 250 }
  ];
  const picks = selectWorkerCandidates(lbList);
  assert.equal(picks[0].id, 'w2', 'Least loaded healthy worker should be chosen first');
  assert.equal(picks.some((p) => p.id === 'w3'), false, 'Offline worker must be excluded');

  console.log('2. Starting 4-node multi-Worker cluster (zero WORKER_CLUSTER_SECRET)...');
  const coordNode = await startNodeClusterMember({
    workerId: 'local-primary',
    isCoordinator: true,
    allowInsecureLocalDev: true
  });

  const w2Node = await startNodeClusterMember({
    workerId: 'w2_temp',
    isCoordinator: false,
    allowInsecureLocalDev: true
  });
  const w3Node = await startNodeClusterMember({
    workerId: 'w3_temp',
    isCoordinator: false,
    allowInsecureLocalDev: true
  });
  const rogueNode = await startNodeClusterMember({
    workerId: 'rogue',
    isCoordinator: false,
    clusterSecret: WRONG_SECRET,
    allowInsecureLocalDev: true
  });

  try {
    console.log('3. Testing admin auth gate, bootstrap lock, login, & zero-secret ECDSA Worker pairing...');
    const statusBefore = await fetch(`${coordNode.baseUrl}/api/discussion/admin/status`).then((r) => r.json());
    assert.equal(statusBefore.adminConfigured, false);
    assert.equal(statusBefore.clusterSecretConfigured, true);
    assert.equal(statusBefore.clusterAuthMode, 'auto-ecdsa-hmac');

    // Unauthenticated access rejected
    const unauthRes = await fetch(`${coordNode.baseUrl}/api/discussion/workers`);
    assert.equal(unauthRes.status, 401);

    // Bootstrap once
    const bootRes = await fetch(`${coordNode.baseUrl}/api/discussion/admin/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'SuperSecureClusterPassword123!' })
    });
    assert.equal(bootRes.status, 200);
    const bootData = await bootRes.json();
    assert.ok(bootData.token);

    // Second bootstrap attempt blocked
    const bootAgain = await fetch(`${coordNode.baseUrl}/api/discussion/admin/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'AnotherPassword123!' })
    });
    assert.equal(bootAgain.status, 409);

    // Wrong password login rejected
    const badLogin = await fetch(`${coordNode.baseUrl}/api/discussion/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: 'wrong-password' })
    });
    assert.equal(badLogin.status, 401);

    const adminHeaders = {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${bootData.token}`
    };

    // Unauthenticated /internal/* & /internal/unpair rejection + spoofed pairing rejection
    const unsignedVerify = await fetch(`${w2Node.baseUrl}/internal/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challenge: 'abc' })
    });
    assert.equal(unsignedVerify.status, 401, 'Unsigned /internal/verify must be rejected');

    const unauthUnpair = await fetch(`${w2Node.baseUrl}/internal/unpair`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}'
    });
    assert.equal(unauthUnpair.status, 401, 'Unauthenticated /internal/unpair must be rejected');

    // Attacker tries to spoof pairing against w2Node claiming coordNode is coordinator -> coordNode denies pair-confirm!
    const attackerKeys = await generateEcdsaKeyPairJwks();
    const spoofBody = JSON.stringify({
      challenge: 'spoof-chal-123',
      pairNonce: 'abcdef0123456789abcdef0123456789',
      workerId: 'w_fake',
      coordinatorUrl: coordNode.baseUrl,
      selfWorkerUrl: w2Node.baseUrl,
      clusterActive: true,
      coordPublicKeyJwk: attackerKeys.publicKeyJwk,
      clusterTransportSecret: '0123456789abcdef0123456789abcdef0123456789abcdef',
      clusterParticipantKey: 'fedcba9876543210fedcba9876543210fedcba9876543210'
    });
    const spoofHeaders = await buildEcdsaSignedHeaders({
      privateKeyJwk: attackerKeys.privateKeyJwk,
      senderId: 'attacker',
      method: 'POST',
      pathAndQuery: '/internal/verify',
      bodyText: spoofBody
    });
    const spoofAttempt = await fetch(`${w2Node.baseUrl}/internal/verify`, {
      method: 'POST',
      headers: { ...spoofHeaders, 'Content-Type': 'application/json' },
      body: spoofBody
    });
    assert.equal(spoofAttempt.status, 401, 'Spoofed pairing against real Coordinator must be rejected');

    // Replay attack rejection on signed internal endpoint
    const replayBody = JSON.stringify({ challenge: 'replay-test', workerId: 't', coordinatorUrl: '', selfWorkerUrl: rogueNode.baseUrl });
    const signedOnce = await buildSignedHeaders({
      secret: WRONG_SECRET,
      senderId: 'test',
      method: 'POST',
      pathAndQuery: '/internal/health',
      bodyText: replayBody
    });
    const health1 = await fetch(`${rogueNode.baseUrl}/internal/health`, { method: 'POST', headers: { ...signedOnce, 'Content-Type': 'application/json' }, body: replayBody });
    assert.equal(health1.status, 200);
    const healthReplay = await fetch(`${rogueNode.baseUrl}/internal/health`, { method: 'POST', headers: { ...signedOnce, 'Content-Type': 'application/json' }, body: replayBody });
    assert.equal(healthReplay.status, 401, 'Replayed HMAC nonce must be rejected');

    // Registering rogue worker configured with wrong explicit secret fails verification and stays unactivated
    const rogueAdd = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: rogueNode.baseUrl, label: 'Rogue Worker' })
    });
    assert.equal(rogueAdd.status, 422, 'Rogue Worker with mismatched credentials must fail verification');

    // Register Workers 2 and 3 automatically with zero shared secrets
    const addW2 = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: w2Node.baseUrl, label: 'Account 2 EU', maxConnections: 250 })
    });
    assert.equal(addW2.status, 201);
    const w2Reg = (await addW2.json()).worker;
    assert.equal(w2Reg.status, 'online');

    // Once paired, an unauthorized ECDSA key attempting to re-pair w2Node must be rejected!
    const hijackHeaders = await buildEcdsaSignedHeaders({
      privateKeyJwk: attackerKeys.privateKeyJwk,
      senderId: 'attacker',
      method: 'POST',
      pathAndQuery: '/internal/verify',
      bodyText: spoofBody
    });
    const hijackAttempt = await fetch(`${w2Node.baseUrl}/internal/verify`, {
      method: 'POST',
      headers: { ...hijackHeaders, 'Content-Type': 'application/json' },
      body: spoofBody
    });
    assert.equal(hijackAttempt.status, 401, 'Already-paired Worker must reject unauthorized re-pairing');

    const addW3 = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: w3Node.baseUrl, label: 'Account 3 US', maxConnections: 250 })
    });
    assert.equal(addW3.status, 201);
    const w3Reg = (await addW3.json()).worker;
    assert.equal(w3Reg.status, 'online');

    // ice-config dispatches across multiple workers & never leaks private keys or secrets
    const iceCfg = await fetch(`${coordNode.baseUrl}/api/discussion/ice-config`).then((r) => r.json());
    assert.equal(iceCfg.wsMode, 'multi-worker');
    assert.ok(iceCfg.wsCandidates.length >= 2);
    const iceText = JSON.stringify(iceCfg);
    assert.equal(iceText.includes('privateKeyJwk') || iceText.includes('clusterTransportSecret') || iceText.includes('clusterParticipantKey'), false);

    console.log('4. Testing optional Anonymous Random Connect, partner-only country visibility & cross-Worker signaling...');
    console.log('  4a: connecting Anonymous Random Connect clients with Cloudflare country headers...');
    const anonGH = await connectClient(w2Node.wsUrl, { headers: { 'CF-IPCountry': 'GH' } });
    const namedNG = await connectClient(w3Node.wsUrl, { headers: { 'CF-IPCountry': 'NG' } });
    const anonUnknown = await connectClient(coordNode.wsUrl, { headers: { 'CF-IPCountry': 'XX' } });

    // Privacy check: session:init must never expose the user's own country
    assert.equal('country' in anonGH.initMsg, false);
    assert.equal(JSON.stringify(anonGH.initMsg).includes('Ghana'), false);

    // anonGH joins Random Connect immediately WITHOUT setting any username
    anonGH.send({ type: 'random:join' });
    await anonGH.nextMessage((m) => m.type === 'random:queued');

    // anonUnknown joins Random Connect immediately WITHOUT setting any username -> matches anonGH across Workers
    anonUnknown.send({ type: 'random:join' });
    const matchAnonGH = await anonGH.nextMessage((m) => m.type === 'random:matched');
    const matchAnonUnknown = await anonUnknown.nextMessage((m) => m.type === 'random:matched');

    assert.equal(matchAnonGH.room.id, matchAnonUnknown.room.id);
    const selfAtGH = matchAnonGH.room.participants.find((p) => p.id === anonGH.clientId);
    const partnerAtGH = matchAnonGH.room.participants.find((p) => p.id === anonUnknown.clientId);
    assert.equal(selfAtGH.username, 'Anonymous', 'User with no name defaults to Anonymous');
    assert.equal('country' in selfAtGH, false, 'User must NEVER see their own country');
    assert.equal(partnerAtGH.username, 'Anonymous');
    assert.equal(partnerAtGH.country, 'Unknown country', 'Unresolvable country code XX must fall back to Unknown country');

    const selfAtUnknown = matchAnonUnknown.room.participants.find((p) => p.id === anonUnknown.clientId);
    const partnerAtUnknown = matchAnonUnknown.room.participants.find((p) => p.id === anonGH.clientId);
    assert.equal('country' in selfAtUnknown, false, 'Second user must NEVER see their own country');
    assert.equal(partnerAtUnknown.country, 'Ghana', 'Second user sees partner country Ghana');

    // Leave & match anonGH (anonymous) with namedNG (Nigeria + custom username)
    anonGH.send({ type: 'room:leave' });
    await anonGH.nextMessage((m) => m.type === 'room:left');
    await anonUnknown.nextMessage((m) => m.type === 'random:partner-left');
    anonUnknown.send({ type: 'room:leave' });
    await anonUnknown.nextMessage((m) => m.type === 'room:left');

    anonGH.send({ type: 'random:join' });
    await anonGH.nextMessage((m) => m.type === 'random:queued');
    namedNG.send({ type: 'random:join', username: 'AdaezeNG', hasExplicitUsernameInput: true });
    await namedNG.nextMessage((m) => m.type === 'username:accepted');
    const matchAnonVsNamed1 = await anonGH.nextMessage((m) => m.type === 'random:matched');
    const matchAnonVsNamed2 = await namedNG.nextMessage((m) => m.type === 'random:matched');
    assert.equal(matchAnonVsNamed1.room.participants.find((p) => p.id === namedNG.clientId).username, 'AdaezeNG');
    assert.equal(matchAnonVsNamed1.room.participants.find((p) => p.id === namedNG.clientId).country, 'Nigeria');
    assert.equal('country' in matchAnonVsNamed1.room.participants.find((p) => p.id === anonGH.clientId), false);
    assert.equal(matchAnonVsNamed2.room.participants.find((p) => p.id === anonGH.clientId).username, 'Anonymous');
    assert.equal(matchAnonVsNamed2.room.participants.find((p) => p.id === anonGH.clientId).country, 'Ghana');
    assert.equal('country' in matchAnonVsNamed2.room.participants.find((p) => p.id === namedNG.clientId), false);

    anonGH.send({ type: 'room:leave' });
    await anonGH.nextMessage((m) => m.type === 'room:left');
    await namedNG.nextMessage((m) => m.type === 'random:partner-left');
    namedNG.send({ type: 'room:leave' });
    await namedNG.nextMessage((m) => m.type === 'room:left');
    await Promise.all([anonGH.close(), namedNG.close(), anonUnknown.close()]);

    console.log('  4b: connecting named WS clients across cluster...');
    const userA = await connectClient(w2Node.wsUrl);
    const userB = await connectClient(w3Node.wsUrl);
    const observerC = await connectClient(coordNode.wsUrl);

    console.log('  4c: setting usernames...');
    userA.send({ type: 'set-username', username: 'AliceW2' });
    await userA.nextMessage((m) => m.type === 'username:accepted');
    userB.send({ type: 'set-username', username: 'BobW3' });
    await userB.nextMessage((m) => m.type === 'username:accepted');
    observerC.send({ type: 'set-username', username: 'CarolW1' });
    await observerC.nextMessage((m) => m.type === 'username:accepted');

    console.log('  4d: checking aggregated online user count...');
    await new Promise((r) => setTimeout(r, 150));
    const statsRes = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, { headers: adminHeaders }).then((r) => r.json());
    assert.equal(statsRes.summary.totalOnlineUsers, 3, 'Total online users across all Workers should equal 3');

    console.log('  4e: matching A (W2) and B (W3)...');
    userA.send({ type: 'random:join' });
    await userA.nextMessage((m) => m.type === 'random:queued');
    userB.send({ type: 'random:join' });

    const matchA = await userA.nextMessage((m) => m.type === 'random:matched');
    const matchB = await userB.nextMessage((m) => m.type === 'random:matched');
    assert.equal(matchA.room.id, matchB.room.id);
    assert.equal(matchA.room.participantCount, 2);
    // Ensure internal worker URLs NEVER leak to browser clients
    assert.equal(JSON.stringify(matchA.room).includes('127.0.0.1'), false);

    console.log('  4f: relaying P2P WebRTC offer/answer...');
    userA.send({
      type: 'rtc:offer',
      toId: userB.clientId,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 12345 2 IN IP4 127.0.0.1\r\ns=-\r\n' }
    });
    const offerAtB = await userB.nextMessage((m) => m.type === 'rtc:offer');
    assert.equal(offerAtB.fromId, userA.clientId);

    userB.send({
      type: 'rtc:answer',
      toId: userA.clientId,
      sdp: { type: 'answer', sdp: 'v=0\r\no=- 67890 2 IN IP4 127.0.0.1\r\ns=-\r\n' }
    });
    const answerAtA = await userA.nextMessage((m) => m.type === 'rtc:answer');
    assert.equal(answerAtA.fromId, userB.clientId);

    console.log('  4g: leaving Random Connect...');
    userA.send({ type: 'room:leave' });
    await userA.nextMessage((m) => m.type === 'room:left');
    const partnerLeftAtB = await userB.nextMessage((m) => m.type === 'random:partner-left');
    assert.equal(partnerLeftAtB.peerId, userA.clientId);
    userB.send({ type: 'room:leave' });
    await userB.nextMessage((m) => m.type === 'room:left');

    console.log('5. Testing cross-Worker Public Lounge & Custom Room creation, moderation & host transfer...');
    // Public Lounge: User A (W2) and User B (W3) join shared public-lounge
    userA.send({ type: 'room:join', roomId: 'public-lounge' });
    const pubA = await userA.nextMessage((m) => m.type === 'room:joined');
    assert.equal(pubA.room.id, 'public-lounge');

    userB.send({ type: 'room:join', roomId: 'public-lounge' });
    const pubB = await userB.nextMessage((m) => m.type === 'room:joined');
    assert.equal(pubB.room.participantCount, 2);

    const peerJoinedAtA = await userA.nextMessage((m) => m.type === 'peer:joined');
    assert.equal(peerJoinedAtA.participant.username, 'BobW3');

    userA.send({ type: 'room:leave' });
    await userA.nextMessage((m) => m.type === 'room:left');
    userB.send({ type: 'room:leave' });
    await userB.nextMessage((m) => m.type === 'room:left');

    // Custom public room created on W2, discovered & joined from W3 (Bob) and Primary (Carol)
    userA.send({ type: 'room:create', name: 'Global Study Group', access: 'public', topic: 'Math' });
    const createdA = await userA.nextMessage((m) => m.type === 'room:joined');
    const customRoomId = createdA.room.id;

    const lobbyForB = await userB.nextMessage((m) => m.type === 'lobby:update' && Array.isArray(m.publicRooms) && m.publicRooms.some((r) => r.id === customRoomId));
    assert.ok(lobbyForB.publicRooms.some((r) => r.id === customRoomId));

    userB.send({ type: 'room:join', roomId: customRoomId });
    const joinedB = await userB.nextMessage((m) => m.type === 'room:joined');
    assert.equal(joinedB.room.participantCount, 2);

    observerC.send({ type: 'room:join', roomId: customRoomId });
    const joinedC = await observerC.nextMessage((m) => m.type === 'room:joined');
    assert.equal(joinedC.room.participantCount, 3);

    // Host on W2 mutes Bob on W3
    userA.send({ type: 'host:mute', targetId: userB.clientId, muted: true });
    const mutedAtB = await userB.nextMessage((m) => m.type === 'moderation:muted');
    assert.equal(mutedAtB.muted, true);

    // Host on W2 kicks Bob on W3
    userA.send({ type: 'host:kick', targetId: userB.clientId });
    const kickedAtB = await userB.nextMessage((m) => m.type === 'moderation:kicked');
    assert.equal(kickedAtB.roomId, customRoomId);

    // Host A leaves -> Carol (on Primary) is auto-promoted to host -> Carol closes room
    userA.send({ type: 'room:leave' });
    await userA.nextMessage((m) => m.type === 'room:left');
    const hostTransferAtC = await observerC.nextMessage((m) => m.type === 'room:host-changed');
    assert.equal(hostTransferAtC.creatorId, observerC.clientId);

    observerC.send({ type: 'host:close' });
    await observerC.nextMessage((m) => m.type === 'room:closed');

    console.log('6. Testing Worker failure detection & automatic recovery + clean removal...');
    // Take W3 offline cleanly
    await userB.close();
    await new Promise((res) => { w3Node.server.closeAllConnections?.(); w3Node.server.close(res); });

    // Trigger 2 consecutive health checks -> W3 transitions to offline and removed from dispatch
    await coordNode.cluster.runHealthCheckAllCoordinator(true);
    await coordNode.cluster.runHealthCheckAllCoordinator(true);
    const afterDown = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, { headers: adminHeaders }).then((r) => r.json());
    const downW3 = afterDown.workers.find((w) => w.id === w3Reg.id);
    assert.equal(downW3.status, 'offline');
    assert.ok(downW3.lastError);

    // Verify dead worker isn't dispatched in ice-config
    const iceAfterDown = await fetch(`${coordNode.baseUrl}/api/discussion/ice-config`).then((r) => r.json());
    assert.equal(iceAfterDown.wsCandidates.some((c) => c.workerId === w3Reg.id), false);

    // Recover W3 on the same port -> health check automatically restores it!
    await new Promise((res) => w3Node.server.listen(w3Node.port, '127.0.0.1', res));
    await coordNode.cluster.runHealthCheckAllCoordinator(true);
    const afterRecover = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, { headers: adminHeaders }).then((r) => r.json());
    const recoveredW3 = afterRecover.workers.find((w) => w.id === w3Reg.id);
    assert.equal(recoveredW3.status, 'online');

    // Remove W2 via Admin API -> triggers clean unpair so W2 can be re-registered cleanly
    const delRes = await fetch(`${coordNode.baseUrl}/api/discussion/workers/${w2Reg.id}`, {
      method: 'DELETE',
      headers: adminHeaders
    });
    assert.equal(delRes.status, 200);
    const delData = await delRes.json();
    assert.equal(delData.workers.some((w) => w.id === w2Reg.id), false);

    const reAddW2 = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, {
      method: 'POST',
      headers: adminHeaders,
      body: JSON.stringify({ url: w2Node.baseUrl, label: 'Re-paired Account 2', maxConnections: 250 })
    });
    assert.equal(reAddW2.status, 201, 'Unpaired Worker should re-pair cleanly via Admin API');

    await userA.close();
    await observerC.close();

    console.log('7. Testing Random Connect 5-min repeat-partner restriction across Workers (zero shared secret)...');
    assert.equal(RANDOM_PAIR_COOLDOWN_MS, 5 * 60 * 1000, 'Default repeat-partner cooldown must be exactly 5 minutes');
    assert.deepEqual(
      normalizeRandomPairKey('p_bbbb', 'p_aaaa'),
      normalizeRandomPairKey('p_aaaa', 'p_bbbb'),
      'Cooldown pair keys must be canonical and bidirectional'
    );

    // Start a dedicated 2-Worker cluster with short cooldown (350ms) and ZERO clusterSecret
    const cdCoord = await startNodeClusterMember({
      workerId: 'local-primary',
      allowInsecureLocalDev: true,
      randomCooldownMs: 350
    });
    const cdWorker2 = await startNodeClusterMember({
      workerId: 'cd-worker-2',
      coordinatorUrl: cdCoord.baseUrl,
      allowInsecureLocalDev: true,
      isCoordinator: false,
      randomCooldownMs: 350
    });
    await cdWorker2.cluster; // ensure initialized
    try {
      // Register cdWorker2 with cdCoord
      const cdLogin = await fetch(`${cdCoord.baseUrl}/api/discussion/admin/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'CooldownAdminPassword!99' })
      }).then((r) => r.json());
      const cdAdminHeaders = { Authorization: `Bearer ${cdLogin.token}`, 'Content-Type': 'application/json' };
      const regCdW2 = await fetch(`${cdCoord.baseUrl}/api/discussion/workers`, {
        method: 'POST',
        headers: cdAdminHeaders,
        body: JSON.stringify({ url: cdWorker2.baseUrl, label: 'CD Worker 2' })
      }).then((r) => r.json());
      assert.equal(regCdW2.ok, true);

      // 7a: Verify expired/invalid session tokens fall back gracefully to fresh anonymous sessions
      const derivedParticipantSecret = await deriveParticipantSessionKeyFromSecret(SHARED_SECRET);
      const expiredMint = await mintParticipantSessionToken('p_expired_peer_1234', derivedParticipantSecret, 5);
      await new Promise((r) => setTimeout(r, 25));
      const expiredClient = await connectClient(cdCoord.wsUrl, { sessionToken: expiredMint.sessionToken });
      assert.equal(expiredClient.sessionRestored, false);
      assert.notEqual(expiredClient.participantKey, 'p_expired_peer_1234');
      assert.ok(expiredClient.sessionToken);
      await expiredClient.close();

      const tamperedClient = await connectClient(cdWorker2.wsUrl, { sessionToken: 'invalid.tampered_token_0000' });
      assert.equal(tamperedClient.sessionRestored, false);
      assert.ok(tamperedClient.participantKey);
      await tamperedClient.close();

      // 7b: Match A (on Coord) and B (on Worker 2), verify partner participantKey never leaks to room payload
      const peerA = await connectClient(cdCoord.wsUrl);
      const peerB = await connectClient(cdWorker2.wsUrl);
      peerA.send({ type: 'random:join' });
      await peerA.nextMessage((m) => m.type === 'random:queued');
      peerB.send({ type: 'random:join' });

      const firstMatchA = await peerA.nextMessage((m) => m.type === 'random:matched');
      const firstMatchB = await peerB.nextMessage((m) => m.type === 'random:matched');
      assert.equal(firstMatchA.room.id, firstMatchB.room.id);
      assert.equal(JSON.stringify(firstMatchA.room).includes(peerB.participantKey), false, 'Partner participantKey must stay private');
      assert.equal(JSON.stringify(firstMatchB.room).includes(peerA.participantKey), false, 'Partner participantKey must stay private');

      // 7c: A skips (random:next), B leaves and reconnects via DIFFERENT Worker (cdCoord) using sessionToken
      peerA.send({ type: 'random:next' });
      await peerA.nextMessage((m) => m.type === 'random:queued');
      await peerB.nextMessage((m) => m.type === 'random:partner-left');
      peerB.send({ type: 'room:leave' });
      await peerB.nextMessage((m) => m.type === 'room:left');

      const savedTokenB = peerB.sessionToken;
      const savedKeyB = peerB.participantKey;
      await peerB.close();

      const peerBReconnected = await connectClient(cdCoord.wsUrl, { sessionToken: savedTokenB });
      assert.equal(peerBReconnected.sessionRestored, true);
      assert.equal(peerBReconnected.participantKey, savedKeyB);

      // Reconnecting through another Worker must NOT let B match with waiting A (bidirectional restriction)
      peerBReconnected.send({ type: 'random:join' });
      await peerBReconnected.nextMessage((m) => m.type === 'random:queued');
      await new Promise((r) => setTimeout(r, 80));

      // Neither A nor B is prevented from matching OTHER users C and D
      const peerC = await connectClient(cdWorker2.wsUrl);
      peerC.send({ type: 'random:join' });
      const matchAWithC = await peerA.nextMessage((m) => m.type === 'random:matched');
      const matchCWithA = await peerC.nextMessage((m) => m.type === 'random:matched');
      assert.equal(matchAWithC.room.id, matchCWithA.room.id);

      const peerD = await connectClient(cdCoord.wsUrl);
      peerD.send({ type: 'random:join' });
      const matchBWithD = await peerBReconnected.nextMessage((m) => m.type === 'random:matched');
      const matchDWithB = await peerD.nextMessage((m) => m.type === 'random:matched');
      assert.equal(matchBWithD.room.id, matchDWithB.room.id);

      // 7d: Wait for cooldown (350ms) to auto-expire, then end A/C & B/D and verify A & B can match again later
      // Note: ending A-C and B-D creates cooldowns for (A,C) and (B,D), NOT (A,B) whose cooldown already expired!
      await new Promise((r) => setTimeout(r, 400));
      peerA.send({ type: 'room:leave' });
      await peerA.nextMessage((m) => m.type === 'room:left');
      await peerC.nextMessage((m) => m.type === 'random:partner-left');

      peerBReconnected.send({ type: 'room:leave' });
      await peerBReconnected.nextMessage((m) => m.type === 'room:left');
      await peerD.nextMessage((m) => m.type === 'random:partner-left');

      peerA.send({ type: 'random:join' });
      await peerA.nextMessage((m) => m.type === 'random:queued');
      peerBReconnected.send({ type: 'random:join' });
      const rematchA = await peerA.nextMessage((m) => m.type === 'random:matched');
      const rematchB = await peerBReconnected.nextMessage((m) => m.type === 'random:matched');
      assert.equal(rematchA.room.id, rematchB.room.id, 'Expired repeat-partner cooldown should auto-expire and allow rematching');

      // 7e: Abrupt disconnect also triggers cooldown across Workers (peerC & peerD left earlier without matching each other; match & abrupt close!)
      await peerC.nextMessage(() => false, 10).catch(() => {}); // drain nothing
      peerC.send({ type: 'room:leave' });
      await peerC.nextMessage((m) => m.type === 'room:left');
      peerD.send({ type: 'room:leave' });
      await peerD.nextMessage((m) => m.type === 'room:left');

      peerC.send({ type: 'random:join' });
      await peerC.nextMessage((m) => m.type === 'random:queued');
      peerD.send({ type: 'random:join' });
      const cdMatchC = await peerC.nextMessage((m) => m.type === 'random:matched');
      const cdMatchD = await peerD.nextMessage((m) => m.type === 'random:matched');
      assert.equal(cdMatchC.room.id, cdMatchD.room.id);

      // C abruptly drops WebSocket -> D gets partner-left -> C reconnects on Worker 1 -> neither matches the other during cooldown
      const tokenC = peerC.sessionToken;
      await peerC.close();
      await peerD.nextMessage((m) => m.type === 'random:partner-left');

      const peerCReconnected = await connectClient(cdCoord.wsUrl, { sessionToken: tokenC });
      peerCReconnected.send({ type: 'random:join' });
      await peerCReconnected.nextMessage((m) => m.type === 'random:queued');
      peerD.send({ type: 'random:next' });
      await peerD.nextMessage((m) => m.type === 'random:queued');

      // Verify C and D do NOT match during cooldown even after abrupt disconnect
      const peerE = await connectClient(cdWorker2.wsUrl);
      peerE.send({ type: 'random:join' });
      const matchCWithE = await peerCReconnected.nextMessage((m) => m.type === 'random:matched');
      const matchEWithC = await peerE.nextMessage((m) => m.type === 'random:matched');
      assert.equal(matchCWithE.room.id, matchEWithC.room.id);

      await Promise.all([
        peerA.close(),
        peerBReconnected.close(),
        peerCReconnected.close(),
        peerD.close(),
        peerE.close()
      ]);
    } finally {
      await Promise.allSettled([
        new Promise((r) => { cdCoord.cluster.shutdown(); cdCoord.server.closeAllConnections?.(); cdCoord.server.close(r); }),
        new Promise((r) => { cdWorker2.cluster.shutdown(); cdWorker2.server.closeAllConnections?.(); cdWorker2.server.close(r); })
      ]);
    }

    console.log('8. Testing WORKER_1_URL & WORKER_2_URL automatic env pairing with zero shared secret...');
    const envWorker2 = await startNodeClusterMember({
      workerId: 'env-w2-temp',
      isCoordinator: false,
      allowInsecureLocalDev: true
    });
    const envCoord = await startNodeClusterMember({
      workerId: 'local-primary',
      isCoordinator: true,
      allowInsecureLocalDev: true,
      env: {
        WORKER_2_URL: envWorker2.baseUrl
      }
    });
    try {
      const envIce = await fetch(`${envCoord.baseUrl}/api/discussion/ice-config`).then((r) => r.json());
      assert.equal(envIce.wsMode, 'multi-worker', 'WORKER_2_URL should auto-pair into multi-worker mode without any clusterSecret');
      assert.ok(envIce.wsCandidates.some((c) => c.wsUrl === envWorker2.wsUrl), 'WORKER_2_URL must appear in wsCandidates after zero-secret auto-pairing');
    } finally {
      await Promise.allSettled([
        new Promise((r) => { envCoord.cluster.shutdown(); envCoord.server.closeAllConnections?.(); envCoord.server.close(r); }),
        new Promise((r) => { envWorker2.cluster.shutdown(); envWorker2.server.closeAllConnections?.(); envWorker2.server.close(r); })
      ]);
    }

    console.log('9. Testing real-time Admin Telemetry WebSocket (/ws/discussion-admin), placement counts & strict privacy isolation...');
    const adminWsUrl = `ws://127.0.0.1:${coordNode.port}/ws/discussion-admin`;

    function openAdminTelemetryWs(wsEndpoint, token) {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(wsEndpoint);
        const queue = [];
        const waiters = [];

        ws.on('message', (raw) => {
          const msg = JSON.parse(raw.toString('utf8'));
          const idx = waiters.findIndex((w) => w.predicate(msg));
          if (idx !== -1) {
            const w = waiters.splice(idx, 1)[0];
            clearTimeout(w.timer);
            w.resolve(msg);
          } else {
            queue.push(msg);
          }
        });

        function nextMessage(predicate, timeoutMs = 5000) {
          const qIdx = queue.findIndex(predicate);
          if (qIdx !== -1) {
            return Promise.resolve(queue.splice(qIdx, 1)[0]);
          }
          return new Promise((res, rej) => {
            const timer = setTimeout(() => {
              const i = waiters.findIndex((w) => w.resolve === res);
              if (i !== -1) waiters.splice(i, 1);
              rej(new Error(`Timed out waiting for Admin WS message (${timeoutMs}ms). Buffered: ${JSON.stringify(queue)}`));
            }, timeoutMs);
            waiters.push({ predicate, resolve: res, reject: rej, timer });
          });
        }

        ws.once('error', reject);
        ws.once('open', () => {
          ws.send(JSON.stringify({ type: 'auth', token }));
          resolve({
            ws,
            nextMessage,
            send: (payload) => ws.send(JSON.stringify(payload)),
            close: () => new Promise((res) => {
              if (ws.readyState === WebSocket.CLOSED) return res();
              ws.once('close', () => res());
              ws.close();
            })
          });
        });
      });
    }

    // 9a: Invalid token must be rejected via auth:error and closed
    const badAdminWs = await openAdminTelemetryWs(adminWsUrl, 'invalid.admin.jwt.token');
    const badAuthMsg = await badAdminWs.nextMessage((m) => m.type === 'auth:error');
    assert.equal(badAuthMsg.type, 'auth:error');
    await badAdminWs.close();

    // 9b: Valid admin token authenticates, activates cluster watch, and sends initial admin:telemetry
    const adminWs = await openAdminTelemetryWs(adminWsUrl, bootData.token);
    const okAuth = await adminWs.nextMessage((m) => m.type === 'auth:ok');
    assert.equal(okAuth.type, 'auth:ok');
    const initialTelemetry = await adminWs.nextMessage((m) => m.type === 'admin:telemetry');
    assert.equal(initialTelemetry.summary.totalOnlineUsers, 0);

    adminWs.send({ type: 'watch:keepalive', refresh: false });
    const pongMsg = await adminWs.nextMessage((m) => m.type === 'pong');
    assert.equal(pongMsg.type, 'pong');

    // 9c: Populate all user states across Coord, W2, and W3 simultaneously
    const tLobby = await connectClient(coordNode.wsUrl, { headers: { 'CF-IPCountry': 'GH' } });
    tLobby.send({ type: 'set-username', username: 'AliceLobby' });
    await tLobby.nextMessage((m) => m.type === 'username:accepted');

    // Match two Random Connect users (one on W2, one on W3) with voice active + SDP traffic
    const tMatch1 = await connectClient(w2Node.wsUrl, { headers: { 'CF-IPCountry': 'KE' } });
    tMatch1.send({ type: 'set-username', username: 'CarolMatch' });
    await tMatch1.nextMessage((m) => m.type === 'username:accepted');
    tMatch1.send({ type: 'random:join' });
    await tMatch1.nextMessage((m) => m.type === 'random:queued');

    const tMatch2 = await connectClient(w3Node.wsUrl, { headers: { 'CF-IPCountry': 'ZA' } });
    tMatch2.send({ type: 'set-username', username: 'DaveMatch' });
    await tMatch2.nextMessage((m) => m.type === 'username:accepted');
    tMatch2.send({ type: 'random:join' });

    const matchedM1 = await tMatch1.nextMessage((m) => m.type === 'random:matched');
    const matchedM2 = await tMatch2.nextMessage((m) => m.type === 'random:matched');
    assert.equal(matchedM1.room.id, matchedM2.room.id);
    const randRoomId = matchedM1.room.id;
    const randPeerA = tMatch1;
    const randPeerB = tMatch2;

    // Enqueue a waiting user on W2 (stays in Random Queue)
    const tQueue = await connectClient(w2Node.wsUrl, { headers: { 'CF-IPCountry': 'NG' } });
    tQueue.send({ type: 'set-username', username: 'BobQueue' });
    await tQueue.nextMessage((m) => m.type === 'username:accepted');
    tQueue.send({ type: 'random:join' });
    await tQueue.nextMessage((m) => m.type === 'random:queued');

    // Exchange an SDP offer with secret token & toggle voiceJoined on one matched peer
    randPeerA.send({
      type: 'rtc:offer',
      toId: randPeerB.clientId,
      sdp: { type: 'offer', sdp: 'v=0\r\no=- 999 2 IN IP4 127.0.0.1\r\ns=SECRET_SDP_TOKEN_XYZ\r\n' }
    });
    await randPeerB.nextMessage((m) => m.type === 'rtc:offer');
    randPeerA.send({ type: 'voice:state', voiceJoined: true, micActive: true, muted: false });

    // Join Public Lounge on W3
    const tLounge = await connectClient(w3Node.wsUrl);
    tLounge.send({ type: 'set-username', username: 'EveLounge' });
    await tLounge.nextMessage((m) => m.type === 'username:accepted');
    tLounge.send({ type: 'room:join', roomId: 'public-lounge' });
    await tLounge.nextMessage((m) => m.type === 'room:joined');

    // Create a Public Custom Room on Coord
    const tPubHost = await connectClient(coordNode.wsUrl);
    tPubHost.send({ type: 'set-username', username: 'FrankPublic' });
    await tPubHost.nextMessage((m) => m.type === 'username:accepted');
    tPubHost.send({ type: 'room:create', name: 'Tech Creators Hub', access: 'public', topic: 'Open Source' });
    const pubCreated = await tPubHost.nextMessage((m) => m.type === 'room:joined');
    const pubRoomId = pubCreated.room.id;

    // Create & join a Private Custom Room on W2 + W3 with voice active (must stay strictly hidden from Admin!)
    const tPrivHost = await connectClient(w2Node.wsUrl);
    tPrivHost.send({ type: 'set-username', username: 'AlicePriv' });
    await tPrivHost.nextMessage((m) => m.type === 'username:accepted');
    tPrivHost.send({ type: 'room:create', name: 'SecretPrivateBoard', access: 'private', topic: 'ConfidentialSalaryTopic' });
    const privCreated = await tPrivHost.nextMessage((m) => m.type === 'room:joined');
    const privRoomId = privCreated.room.id;

    const tPrivGuest = await connectClient(w3Node.wsUrl);
    tPrivGuest.send({ type: 'set-username', username: 'BobPrivGuest' });
    await tPrivGuest.nextMessage((m) => m.type === 'username:accepted');
    tPrivGuest.send({ type: 'room:join', roomId: privRoomId });
    await tPrivGuest.nextMessage((m) => m.type === 'room:joined');
    tPrivGuest.send({ type: 'voice:state', voiceJoined: true, micActive: true, muted: false });

    // Wait for live pushed admin:telemetry frame reflecting full multi-worker state
    const liveTelemetry = await adminWs.nextMessage(
      (m) =>
        m.type === 'admin:telemetry' &&
        m.summary &&
        m.summary.totalOnlineUsers === 8 &&
        m.summary.lobbyUsersCount >= 1 &&
        m.summary.queuedUsersCount >= 1 &&
        m.summary.randomSessionUsersCount >= 2 &&
        m.summary.publicRoomCount >= 1 &&
        m.summary.customPublicRoomsCount >= 1 &&
        m.summary.customPublicUsersCount >= 1 &&
        m.summary.customPrivateRoomsCount >= 1 &&
        m.summary.customPrivateUsersCount >= 2 &&
        m.summary.voiceJoinedCount >= 2 &&
        Array.isArray(m.activePublicRooms) &&
        m.activePublicRooms.some((r) => r.id === pubRoomId),
      7000
    );

    assert.equal(liveTelemetry.summary.totalOnlineUsers, 8);
    assert.equal(liveTelemetry.summary.lobbyUsersCount, 1);
    assert.equal(liveTelemetry.summary.queuedUsersCount, 1);
    assert.equal(liveTelemetry.summary.randomSessionUsersCount, 2);
    assert.equal(liveTelemetry.summary.publicRoomCount, 1);
    assert.equal(liveTelemetry.summary.customPublicRoomsCount, 1);
    assert.equal(liveTelemetry.summary.customPublicUsersCount, 1);
    assert.equal(liveTelemetry.summary.customPrivateRoomsCount, 1);
    assert.equal(liveTelemetry.summary.customPrivateUsersCount, 2);
    assert.equal(liveTelemetry.summary.voiceJoinedCount, 2);

    const publicEntry = liveTelemetry.activePublicRooms.find((r) => r.id === pubRoomId);
    assert.ok(publicEntry, 'Public custom room must appear in activePublicRooms');
    assert.equal(publicEntry.name, 'Tech Creators Hub');
    assert.equal(publicEntry.topic, 'Open Source');
    assert.equal(publicEntry.participantCount, 1);
    assert.equal('hostName' in publicEntry, false, 'Public room listing must not expose hostName');
    assert.equal('workerUrl' in publicEntry, false, 'Public room listing must not expose internal workerUrl');

    // Also verify HTTP polling endpoint matches live telemetry & respects privacy
    const httpWorkers = await fetch(`${coordNode.baseUrl}/api/discussion/workers`, { headers: adminHeaders }).then((r) => r.json());
    assert.equal(httpWorkers.summary.totalOnlineUsers, 8);
    assert.equal(httpWorkers.summary.customPrivateUsersCount, 2);

    const serializedChecks = [JSON.stringify(liveTelemetry), JSON.stringify(httpWorkers)];
    const forbiddenTerms = [
      'SecretPrivateBoard',
      'ConfidentialSalaryTopic',
      privRoomId,
      randRoomId,
      'SECRET_SDP_TOKEN_XYZ',
      'AliceLobby',
      'BobQueue',
      'CarolMatch',
      'DaveMatch',
      'EveLounge',
      'FrankPublic',
      'AlicePriv',
      'BobPrivGuest',
      tLobby.participantKey,
      tPrivHost.participantKey,
      tMatch1.participantKey,
      tLobby.clientId,
      tPrivHost.clientId,
      tPrivGuest.clientId,
      'Ghana',
      'Nigeria'
    ];
    for (const payloadStr of serializedChecks) {
      for (const term of forbiddenTerms) {
        assert.equal(payloadStr.includes(term), false, `Admin telemetry must NEVER expose private term "${term}"`);
      }
    }

    // Verify explicit watch:keepalive refresh returns a fresh admin:telemetry snapshot
    adminWs.send({ type: 'watch:keepalive', refresh: true });
    const refreshedTelemetry = await adminWs.nextMessage(
      (m) => m.type === 'admin:telemetry' && m.summary && m.summary.totalOnlineUsers === 8,
      5000
    );
    assert.equal(refreshedTelemetry.summary.totalOnlineUsers, 8);

    await adminWs.close();
    await Promise.all([
      tLobby.close(),
      tQueue.close(),
      tMatch1.close(),
      tMatch2.close(),
      tLounge.close(),
      tPubHost.close(),
      tPrivHost.close(),
      tPrivGuest.close()
    ]);

    // 9d: Single-worker standalone telemetry (no external Workers configured)
    const soloNode = await startNodeClusterMember({
      workerId: 'local-primary',
      isCoordinator: true,
      allowInsecureLocalDev: true
    });
    try {
      const soloBoot = await fetch(`${soloNode.baseUrl}/api/discussion/admin/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'SoloAdminPassword!123' })
      }).then((r) => r.json());
      const soloAdminWs = await openAdminTelemetryWs(`ws://127.0.0.1:${soloNode.port}/ws/discussion-admin`, soloBoot.token);
      await soloAdminWs.nextMessage((m) => m.type === 'auth:ok');
      const soloInit = await soloAdminWs.nextMessage((m) => m.type === 'admin:telemetry');
      assert.equal(soloInit.summary.clusterActive, false);
      assert.equal(soloInit.summary.totalWorkers, 1);

      const s1 = await connectClient(soloNode.wsUrl);
      s1.send({ type: 'set-username', username: 'SoloPublicUser' });
      await s1.nextMessage((m) => m.type === 'username:accepted');
      s1.send({ type: 'room:create', name: 'Solo Public Cafe', access: 'public', topic: 'Books' });
      await s1.nextMessage((m) => m.type === 'room:joined');
      s1.send({ type: 'voice:state', voiceJoined: true, micActive: true, muted: false });

      const s2 = await connectClient(soloNode.wsUrl);
      s2.send({ type: 'set-username', username: 'SoloPrivateUser' });
      await s2.nextMessage((m) => m.type === 'username:accepted');
      s2.send({ type: 'room:create', name: 'SoloHiddenRoom', access: 'private', topic: 'SecretSolo' });
      await s2.nextMessage((m) => m.type === 'room:joined');

      const soloLive = await soloAdminWs.nextMessage(
        (m) =>
          m.type === 'admin:telemetry' &&
          m.summary &&
          m.summary.totalOnlineUsers === 2 &&
          m.summary.customPublicRoomsCount === 1 &&
          m.summary.customPrivateRoomsCount === 1 &&
          m.summary.voiceJoinedCount === 1,
        5000
      );
      assert.equal(soloLive.activePublicRooms.length, 1);
      assert.equal(soloLive.activePublicRooms[0].name, 'Solo Public Cafe');
      const soloJson = JSON.stringify(soloLive);
      assert.equal(soloJson.includes('SoloHiddenRoom'), false);
      assert.equal(soloJson.includes('SecretSolo'), false);
      assert.equal(soloJson.includes('SoloPublicUser'), false);
      assert.equal(soloJson.includes('SoloPrivateUser'), false);

      await soloAdminWs.close();
      await s1.close();
      await s2.close();
    } finally {
      await new Promise((r) => { soloNode.cluster.shutdown(); soloNode.server.closeAllConnections?.(); soloNode.server.close(r); });
    }

    console.log('10. Testing real-time worker monitoring, deduplication, attribution, disconnect detection & recovery...');
    const monCoord = await startNodeClusterMember({
      workerId: 'local-primary',
      isCoordinator: true,
      allowInsecureLocalDev: true,
      heartbeatStaleMs: 1200,
      edgeHeartbeatIntervalMs: 300,
      healthMonitorIntervalMs: 350
    });
    const monW2 = await startNodeClusterMember({
      workerId: 'mon-w2',
      isCoordinator: false,
      allowInsecureLocalDev: true,
      heartbeatStaleMs: 1200,
      edgeHeartbeatIntervalMs: 300,
      healthMonitorIntervalMs: 350
    });
    let monW3 = await startNodeClusterMember({
      workerId: 'mon-w3',
      isCoordinator: false,
      allowInsecureLocalDev: true,
      heartbeatStaleMs: 1200,
      edgeHeartbeatIntervalMs: 300,
      healthMonitorIntervalMs: 350
    });
    let monW3Restarted = null;
    try {
      const monBoot = await fetch(`${monCoord.baseUrl}/api/discussion/admin/bootstrap`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: 'MonitorClusterPassword!123' })
      }).then((r) => r.json());
      const monAdminHeaders = {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${monBoot.token}`
      };

      const addMonW2 = await fetch(`${monCoord.baseUrl}/api/discussion/workers`, {
        method: 'POST',
        headers: monAdminHeaders,
        body: JSON.stringify({ url: monW2.baseUrl, label: 'Monitor Node 2', maxConnections: 250 })
      });
      assert.equal(addMonW2.status, 201);
      const monW2Info = (await addMonW2.json()).worker;

      const addMonW3 = await fetch(`${monCoord.baseUrl}/api/discussion/workers`, {
        method: 'POST',
        headers: monAdminHeaders,
        body: JSON.stringify({ url: monW3.baseUrl, label: 'Monitor Node 3', maxConnections: 250 })
      });
      assert.equal(addMonW3.status, 201);
      const monW3Info = (await addMonW3.json()).worker;

      const monAdminWs = await openAdminTelemetryWs(`ws://127.0.0.1:${monCoord.port}/ws/discussion-admin`, monBoot.token);
      await monAdminWs.nextMessage((m) => m.type === 'auth:ok');
      const initMon = await monAdminWs.nextMessage((m) => m.type === 'admin:telemetry');
      assert.equal(initMon.summary.monitoringAvailable, true);
      assert.equal(initMon.summary.monitoringStatus, 'live');
      assert.equal(initMon.summary.totalOnlineUsers, 0);
      assert.equal(initMon.summary.onlineWorkers, 3);

      // Step 1: Connect a user to W2 -> online count & lobby count increase
      const mu1 = await connectClient(monW2.wsUrl);
      const step1 = await monAdminWs.nextMessage(
        (m) => m.type === 'admin:telemetry' && m.summary?.totalOnlineUsers === 1 && m.summary?.lobbyUsersCount === 1,
        5000
      );
      const w2After1 = step1.workers.find((w) => w.id === monW2Info.id);
      assert.equal(w2After1.activeConnections, 1);
      assert.equal(w2After1.lobbyCount, 1);
      assert.ok(w2After1.requestsHandled >= 1);
      assert.equal(w2After1.monitoringAvailable, true);

      // Step 2: Put a user in Random Connect on W3 -> queue updates
      const mu2 = await connectClient(monW3.wsUrl);
      mu2.send({ type: 'random:join' });
      await mu2.nextMessage((m) => m.type === 'random:queued');
      const step2 = await monAdminWs.nextMessage(
        (m) => m.type === 'admin:telemetry' && m.summary?.queuedUsersCount === 1 && m.summary?.totalOnlineUsers === 2,
        5000
      );
      assert.equal(step2.workers.find((w) => w.id === monW3Info.id)?.queueLength, 1);

      // Step 3: Match 1-on-1 session across W2 and W3 -> deduplicated activeRandomSessions === 1, randomSessionUsersCount === 2
      const mu3 = await connectClient(monW2.wsUrl);
      mu3.send({ type: 'random:join' });
      const matched2 = await mu2.nextMessage((m) => m.type === 'random:matched');
      const matched3 = await mu3.nextMessage((m) => m.type === 'random:matched');
      assert.equal(matched2.room.id, matched3.room.id);

      const step3 = await monAdminWs.nextMessage(
        (m) =>
          m.type === 'admin:telemetry' &&
          m.summary?.activeRandomSessions === 1 &&
          m.summary?.randomSessionUsersCount === 2 &&
          m.summary?.queuedUsersCount === 0,
        5000
      );
      assert.equal(step3.summary.activeRandomSessions, 1, 'Cross-worker 1-on-1 session must not be double counted');
      assert.equal(step3.summary.randomSessionUsersCount, 2);

      // Step 4: Create a public room on W2 and join from W3 -> participant count & host worker attribution update
      const mu4 = await connectClient(monW2.wsUrl);
      mu4.send({ type: 'set-username', username: 'MonitorHost' });
      await mu4.nextMessage((m) => m.type === 'username:accepted');
      mu4.send({ type: 'room:create', name: 'Live Telemetry Space', access: 'public', topic: 'Observability' });
      const pubCreatedMon = await mu4.nextMessage((m) => m.type === 'room:joined');

      const mu5 = await connectClient(monW3.wsUrl);
      mu5.send({ type: 'set-username', username: 'MonitorGuest' });
      await mu5.nextMessage((m) => m.type === 'username:accepted');
      mu5.send({ type: 'room:join', roomId: pubCreatedMon.room.id });
      await mu5.nextMessage((m) => m.type === 'room:joined');

      const step4 = await monAdminWs.nextMessage(
        (m) =>
          m.type === 'admin:telemetry' &&
          m.summary?.customPublicRoomsCount === 1 &&
          m.summary?.customPublicUsersCount === 2 &&
          m.activePublicRooms?.some((r) => r.id === pubCreatedMon.room.id && r.participantCount === 2),
        5000
      );
      const trackedPub = step4.activePublicRooms.find((r) => r.id === pubCreatedMon.room.id);
      assert.equal(trackedPub.workerId, monW2Info.id);
      assert.equal(trackedPub.workerLabel, 'Monitor Node 2');

      // Step 5: Connect voice and text conversations -> voiceJoinedCount & deduplicated activeTextConversations update
      mu2.send({ type: 'voice:state', voiceJoined: true, micActive: true, muted: false });
      mu4.send({ type: 'voice:state', voiceJoined: true, micActive: true, muted: false });
      mu2.send({ type: 'chat:active' });
      mu3.send({ type: 'chat:active' });
      mu4.send({ type: 'chat:active' });

      const step5 = await monAdminWs.nextMessage(
        (m) =>
          m.type === 'admin:telemetry' &&
          m.summary?.voiceJoinedCount === 2 &&
          m.summary?.activeTextConversations === 2,
        5000
      );
      assert.equal(step5.summary.voiceJoinedCount, 2);
      assert.equal(step5.summary.activeTextConversations, 2, 'Two peers chatting in one 1-on-1 room + 1 public room = 2 text sessions');
      const step5Json = JSON.stringify(step5);
      assert.equal(step5Json.includes(matched2.room.id), false, 'Admin telemetry must not leak raw Random Connect room ID');
      assert.equal(step5Json.includes('MonitorHost'), false, 'Admin telemetry must not leak usernames');
      assert.equal(step5Json.includes('randomRoomHashes'), false, 'Admin telemetry must not expose raw session hashes');

      // Step 6: Disconnect all clients -> all counts return to 0 with live monitoring verified
      await Promise.all([mu1.close(), mu2.close(), mu3.close(), mu4.close(), mu5.close()]);
      const step6 = await monAdminWs.nextMessage(
        (m) =>
          m.type === 'admin:telemetry' &&
          m.summary?.totalOnlineUsers === 0 &&
          m.summary?.activeRandomSessions === 0 &&
          m.summary?.customPublicRoomsCount === 0 &&
          m.summary?.voiceJoinedCount === 0 &&
          m.summary?.activeTextConversations === 0,
        5000
      );
      assert.equal(step6.summary.monitoringStatus, 'live');
      assert.equal(step6.summary.monitoringAvailable, true);

      // Step 7: Connect user on W3, then disconnect W3 server -> automatic detection marks W3 offline & clears stale counts
      const w3Port = monW3.port;
      const muDrop = await connectClient(monW3.wsUrl);
      await monAdminWs.nextMessage(
        (m) => m.type === 'admin:telemetry' && m.summary?.totalOnlineUsers === 1,
        5000
      );

      await new Promise((r) => {
        monW3.cluster.shutdown();
        monW3.server.closeAllConnections?.();
        monW3.server.close(r);
      });
      await muDrop.close().catch(() => {});

      const step7 = await monAdminWs.nextMessage(
        (m) => {
          const w3Row = Array.isArray(m.workers) ? m.workers.find((w) => w.id === monW3Info.id) : null;
          return (
            m.type === 'admin:telemetry' &&
            w3Row &&
            w3Row.status === 'offline' &&
            w3Row.monitoringAvailable === false &&
            w3Row.activeConnections === 0 &&
            m.summary?.totalOnlineUsers === 0
          );
        },
        8000
      );
      const w3OfflineRow = step7.workers.find((w) => w.id === monW3Info.id);
      assert.equal(w3OfflineRow.status, 'offline');
      assert.equal(w3OfflineRow.monitoringAvailable, false);
      assert.equal(w3OfflineRow.monitoringState, 'unavailable');
      assert.equal(w3OfflineRow.activeConnections, 0);
      assert.ok(w3OfflineRow.errorCount >= 1);
      assert.ok(w3OfflineRow.failedConnections >= 1);
      assert.ok(w3OfflineRow.lastError);
      assert.equal(step7.summary.offlineWorkers, 1);
      assert.equal(step7.summary.monitoringStatus, 'partial');
      assert.equal(step7.summary.totalOnlineUsers, 0);

      // Step 8: Restart W3 on the same port -> background health monitor automatically detects recovery and live telemetry resumes
      monW3Restarted = await startNodeClusterMember({
        workerId: 'mon-w3',
        isCoordinator: false,
        allowInsecureLocalDev: true,
        listenPort: w3Port,
        heartbeatStaleMs: 1200,
        edgeHeartbeatIntervalMs: 300,
        healthMonitorIntervalMs: 350
      });

      const recoveredSnap = await monAdminWs.nextMessage(
        (m) => {
          const w3Row = Array.isArray(m.workers) ? m.workers.find((w) => w.id === monW3Info.id) : null;
          return (
            m.type === 'admin:telemetry' &&
            w3Row &&
            w3Row.status === 'online' &&
            w3Row.monitoringAvailable === true &&
            m.summary?.monitoringStatus === 'live'
          );
        },
        6000
      );
      const w3Recovered = recoveredSnap.workers.find((w) => w.id === monW3Info.id);
      assert.equal(w3Recovered.status, 'online');
      assert.equal(w3Recovered.monitoringAvailable, true);
      assert.equal(recoveredSnap.summary.monitoringStatus, 'live');

      const muRecovered = await connectClient(monW3Restarted.wsUrl);
      const step8 = await monAdminWs.nextMessage(
        (m) => {
          const w3Row = Array.isArray(m.workers) ? m.workers.find((w) => w.id === monW3Info.id) : null;
          return (
            m.type === 'admin:telemetry' &&
            w3Row &&
            w3Row.status === 'online' &&
            w3Row.activeConnections === 1 &&
            m.summary?.totalOnlineUsers === 1
          );
        },
        5000
      );
      assert.equal(step8.summary.totalOnlineUsers, 1);
      assert.equal(step8.summary.monitoringStatus, 'live');

      await muRecovered.close();
      await monAdminWs.close();
    } finally {
      await Promise.allSettled([
        new Promise((r) => { monCoord.cluster.shutdown(); monCoord.server.closeAllConnections?.(); monCoord.server.close(r); }),
        new Promise((r) => { monW2.cluster.shutdown(); monW2.server.closeAllConnections?.(); monW2.server.close(r); }),
        new Promise((r) => { monW3.cluster.shutdown(); monW3.server.closeAllConnections?.(); monW3.server.close(r); }),
        monW3Restarted
          ? new Promise((r) => { monW3Restarted.cluster.shutdown(); monW3Restarted.server.closeAllConnections?.(); monW3Restarted.server.close(r); })
          : Promise.resolve()
      ]);
    }

    console.log('ALL MULTI-WORKER CLUSTER INTEGRATION TESTS PASSED!');
  } finally {
    await Promise.allSettled([
      new Promise((r) => { coordNode.cluster.shutdown(); coordNode.server.closeAllConnections?.(); coordNode.server.close(r); }),
      new Promise((r) => { w2Node.cluster.shutdown(); w2Node.server.closeAllConnections?.(); w2Node.server.close(r); }),
      new Promise((r) => { w3Node.cluster.shutdown(); w3Node.server.closeAllConnections?.(); w3Node.server.close(r); }),
      new Promise((r) => { rogueNode.cluster.shutdown(); rogueNode.server.closeAllConnections?.(); rogueNode.server.close(r); })
    ]);
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
