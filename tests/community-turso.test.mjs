import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { handleCommunityRequest } from '../lib/community-service.js';
import { extractTursoEnvConfigs, getCommunityClusterManager } from '../lib/turso-cluster.js';

function encodeResultCell(val) {
  if (val === null || val === undefined) return { type: 'null' };
  if (typeof val === 'number') {
    if (Number.isInteger(val)) return { type: 'integer', value: String(val) };
    return { type: 'float', value: val };
  }
  if (typeof val === 'bigint') return { type: 'integer', value: val.toString() };
  return { type: 'text', value: String(val) };
}

function decodeArg(arg) {
  if (!arg || arg.type === 'null') return null;
  if (arg.type === 'integer') return Number(arg.value);
  if (arg.type === 'float') return Number(arg.value);
  return arg.value !== undefined ? String(arg.value) : null;
}

// Lightweight Turso /v2/pipeline HTTP Hrana compatible test server backed by an isolated SQLite DB
async function startMockTursoServer(label, token) {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA journal_mode = WAL;');
  let offline = false;

  const server = http.createServer(async (req, res) => {
    if (offline) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Turso database temporarily unavailable' }));
      return;
    }

    const auth = req.headers.authorization || '';
    if (auth !== `Bearer ${token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Unauthorized Turso token' }));
      return;
    }

    if (req.url !== '/v2/pipeline' || req.method !== 'POST') {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Not found' }));
      return;
    }

    const chunks = [];
    for await (const ch of req) chunks.push(ch);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    const results = [];

    for (const r of body.requests || []) {
      if (r.type === 'close') {
        results.push({ type: 'ok', response: { type: 'close' } });
        continue;
      }
      if (r.type === 'execute') {
        const sql = r.stmt.sql;
        const args = (r.stmt.args || []).map(decodeArg);
        try {
          if (/^\s*(SELECT|PRAGMA|WITH)\b/i.test(sql)) {
            const stmt = db.prepare(sql);
            const rawRows = stmt.all(...args);
            const colNames = rawRows.length > 0
              ? Object.keys(rawRows[0])
              : stmt.columns().map((c) => c.name);
            results.push({
              type: 'ok',
              response: {
                type: 'execute',
                result: {
                  cols: colNames.map((name) => ({ name })),
                  rows: rawRows.map((row) => colNames.map((c) => encodeResultCell(row[c]))),
                  affected_row_count: 0,
                  last_insert_rowid: null
                }
              }
            });
          } else {
            const stmt = db.prepare(sql);
            const info = stmt.run(...args);
            results.push({
              type: 'ok',
              response: {
                type: 'execute',
                result: {
                  cols: [],
                  rows: [],
                  affected_row_count: Number(info && info.changes ? info.changes : 0),
                  last_insert_rowid: info && info.lastInsertRowid !== undefined ? String(info.lastInsertRowid) : null
                }
              }
            });
          }
        } catch (err) {
          results.push({
            type: 'error',
            error: { message: err.message, code: 'SQLITE_ERROR' }
          });
        }
      }
    }

    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ results }));
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    label,
    token,
    url: `http://127.0.0.1:${addr.port}`,
    db,
    setOffline: (val) => { offline = val; },
    close: () => new Promise((resolve) => {
      try { db.close(); } catch { /* ignore */ }
      server.close(resolve);
    })
  };
}

async function callApi(cluster, env, method, pathStr, body = null, player = null, extraHeaders = {}) {
  const headers = { 'Content-Type': 'application/json', ...extraHeaders };
  if (player) {
    headers['X-Afri-Player-Id'] = player.playerId;
    headers['X-Afri-Player-Key'] = player.playerKey;
  }
  const req = new Request(`http://localhost:3000/api/community${pathStr}`, {
    method,
    headers,
    body: body !== null ? JSON.stringify(body) : undefined
  });
  const res = await handleCommunityRequest(req, env, { cluster });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function runTests() {
  const servers = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'afri-turso-test-'));

  try {
    console.log('1. Testing multi-account Turso env discovery (TURSO_DB_1..N)...');
    const discovered = extractTursoEnvConfigs({
      TURSO_DB_1_URL: 'libsql://acct1-db.turso.io',
      TURSO_DB_1_TOKEN: 'tok-1-secret',
      TURSO_DB_2_URL: 'https://acct2-db.turso.io',
      TURSO_DB_2_TOKEN: 'tok-2-secret',
      TURSO_DB_10_URL: 'libsql://acct10-db.turso.io',
      TURSO_DB_10_TOKEN: 'tok-10-secret'
    });
    assert.equal(discovered.length, 3);
    assert.equal(discovered[0].url, 'https://acct1-db.turso.io');
    assert.equal(discovered[0].role, 'coordinator');
    assert.equal(discovered[2].accountNumber, 10);

    console.log('2. Starting 4 isolated Turso /v2/pipeline database accounts...');
    const t1 = await startMockTursoServer('Turso Acct 1', 'tok-acct-1-123456');
    const t2 = await startMockTursoServer('Turso Acct 2', 'tok-acct-2-123456');
    const t3 = await startMockTursoServer('Turso Acct 3', 'tok-acct-3-123456');
    const t4 = await startMockTursoServer('Turso Acct 4 Runtime', 'tok-acct-4-123456');
    servers.push(t1, t2, t3, t4);

    const env = {
      TURSO_ALLOW_INSECURE_LOCAL: '1',
      COMMUNITY_ADMIN_PASSWORD: 'test-admin-password-999',
      TURSO_DB_1_URL: t1.url,
      TURSO_DB_1_TOKEN: t1.token,
      TURSO_DB_1_LABEL: 'Turso Account 1',
      TURSO_DB_2_URL: t2.url,
      TURSO_DB_2_TOKEN: t2.token,
      TURSO_DB_2_LABEL: 'Turso Account 2',
      TURSO_DB_3_URL: t3.url,
      TURSO_DB_3_TOKEN: t3.token,
      TURSO_DB_3_LABEL: 'Turso Account 3'
    };

    const cluster = getCommunityClusterManager(env, { fresh: true });
    await cluster.init();
    assert.equal(cluster.mode, 'turso-cloud');
    assert.equal(cluster.listShards().length, 3);

    console.log('3. Testing runtime registration of 4th Turso account without rebuild...');
    const regBad = await callApi(cluster, env, 'POST', '/admin/shards', {
      url: t4.url,
      authToken: t4.token,
      label: 'Turso Account 4'
    });
    assert.equal(regBad.status, 401, 'Unauthenticated shard registration must be rejected');

    const regOk = await callApi(
      cluster,
      env,
      'POST',
      '/admin/shards',
      { url: t4.url, authToken: t4.token, label: 'Turso Account 4' },
      null,
      { Authorization: `Bearer ${env.COMMUNITY_ADMIN_PASSWORD}` }
    );
    assert.equal(regOk.status, 201);
    assert.equal(cluster.listShards().length, 4);

    const healthCheck = await callApi(
      cluster,
      env,
      'GET',
      '/cluster-health?detailed=1&probe=1',
      null,
      null,
      { Authorization: `Bearer ${env.COMMUNITY_ADMIN_PASSWORD}` }
    );
    assert.equal(healthCheck.status, 200);
    assert.equal(healthCheck.data.totalShards, 4);
    assert.equal(healthCheck.data.healthyShards, 4);
    assert.ok(!JSON.stringify(healthCheck.data).includes(t1.token), 'Tokens must NEVER leak in cluster health responses');

    console.log('4. Testing anonymous player bootstrap, display name update & token enforcement...');
    const p1Res = await callApi(cluster, env, 'POST', '/player/init', {});
    assert.equal(p1Res.status, 201);
    const playerA = p1Res.data.player;
    assert.ok(playerA.playerId.startsWith('ply_'));
    assert.ok(playerA.displayName.startsWith('Learner_'));

    const p2Res = await callApi(cluster, env, 'POST', '/player/init', { displayName: 'BrightLearner' });
    assert.equal(p2Res.status, 201);
    const playerB = p2Res.data.player;
    assert.equal(playerB.displayName, 'BrightLearner');

    const spoofAttempt = await callApi(
      cluster,
      env,
      'POST',
      '/player/profile',
      { displayName: 'Hacker' },
      { playerId: playerB.playerId, playerKey: 'deadbeef'.repeat(6) }
    );
    assert.equal(spoofAttempt.status, 401, 'Spoofed browser playerKey must be rejected');

    const renameOk = await callApi(cluster, env, 'POST', '/player/profile', { displayName: 'TechSavvy' }, playerA);
    assert.equal(renameOk.status, 200);
    assert.equal(renameOk.data.player.displayName, 'TechSavvy');
    playerA.displayName = 'TechSavvy';

    console.log('5. Testing structured quiz publishing, difficulty point ranges & shard distribution...');
    const badQuiz = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Ok',
      category: 'Mathematics',
      difficulty: 'Medium',
      questions: []
    }, playerA);
    assert.equal(badQuiz.status, 400);

    // Reject out-of-range per-question points for Easy (1-3), Medium (3-6), Hard (6-10)
    const badEasyLow = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Easy Out Low',
      category: 'Science',
      difficulty: 'Easy',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 0 }]
    }, playerA);
    assert.equal(badEasyLow.status, 400);

    const badEasyHigh = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Easy Out High',
      category: 'Science',
      difficulty: 'Easy',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 4 }]
    }, playerA);
    assert.equal(badEasyHigh.status, 400);

    const badMediumLow = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Med Out Low',
      category: 'Science',
      difficulty: 'Medium',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 2 }]
    }, playerA);
    assert.equal(badMediumLow.status, 400);

    const badMediumHigh = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Med Out High',
      category: 'Science',
      difficulty: 'Medium',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 7 }]
    }, playerA);
    assert.equal(badMediumHigh.status, 400);

    const badHardLow = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Hard Out Low',
      category: 'Science',
      difficulty: 'Hard',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 5 }]
    }, playerA);
    assert.equal(badHardLow.status, 400);

    const badHardHigh = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Hard Out High',
      category: 'Science',
      difficulty: 'Hard',
      questions: [{ prompt: 'Sample Q?', options: ['A', 'B'], correctIndex: 0, pointsValue: 11 }]
    }, playerA);
    assert.equal(badHardHigh.status, 400);

    const quizPayload = {
      title: 'Mathematics Challenge',
      description: 'Test your knowledge! Answer all questions correctly and earn points.',
      category: 'Mathematics',
      difficulty: 'Medium',
      expiryDays: 7,
      questions: [
        { prompt: 'What is 12 x 8?', options: ['64', '72', '84', '96'], correctIndex: 3, pointsValue: 4 },
        { prompt: 'What is 15 + 27?', options: ['32', '42', '44', '52'], correctIndex: 1, pointsValue: 6 }
      ]
    };
    const q1Res = await callApi(cluster, env, 'POST', '/quizzes', quizPayload, playerA);
    assert.equal(q1Res.status, 201);
    const quiz1 = q1Res.data.quiz;
    assert.equal(quiz1.pointsReward, 10, 'Posted quiz total pointsReward must equal sum of per-question points (4 + 6 = 10)');
    assert.notEqual(quiz1.hostShardId, cluster.coordinatorId, 'Quizzes should allocate onto data shards when available');

    // Create additional Easy (1-3) and Hard (6-10) quizzes to confirm ranges & shard distribution
    const easyQuizRes = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'Science Challenge',
      category: 'Science',
      difficulty: 'Easy',
      questions: [
        { prompt: 'Water boils at?', options: ['50C', '100C'], correctIndex: 1, pointsValue: 1 },
        { prompt: 'Earth orbits the?', options: ['Sun', 'Moon'], correctIndex: 0, pointsValue: 3 }
      ]
    }, playerA);
    assert.equal(easyQuizRes.status, 201);
    assert.equal(easyQuizRes.data.quiz.pointsReward, 4);

    const hardQuizRes = await callApi(cluster, env, 'POST', '/quizzes', {
      title: 'History Quiz',
      category: 'History & Geography',
      difficulty: 'Hard',
      questions: [
        { prompt: 'Year UN founded?', options: ['1945', '1955'], correctIndex: 0, pointsValue: 6 },
        { prompt: 'Longest African river?', options: ['Congo', 'Nile'], correctIndex: 1, pointsValue: 10 }
      ]
    }, playerB);
    assert.equal(hardQuizRes.status, 201);
    assert.equal(hardQuizRes.data.quiz.pointsReward, 16);

    const qDetail = await callApi(cluster, env, 'GET', `/quizzes/${quiz1.quizId}`, null, playerB);
    assert.equal(qDetail.status, 200);
    assert.equal(qDetail.data.questions.length, 2);
    assert.equal(qDetail.data.questions[0].pointsValue, 4);
    assert.equal(qDetail.data.questions[1].pointsValue, 6);
    assert.equal(qDetail.data.questions[0].correctIndex, undefined, 'correctIndex must never be exposed before submission');

    console.log('6. Testing server-side scoring, -1 wrong penalty, duplicate prevention & creator bonus...');
    // Self-submission check
    const selfSub = await callApi(cluster, env, 'POST', `/quizzes/${quiz1.quizId}/submit`, { answers: [3, 1] }, playerA);
    assert.equal(selfSub.status, 403, 'Creators cannot self-submit their own quiz for points');

    // Player B answers both correctly -> gets full 10 pts; Creator A gets +2 creator bonus
    const subOk = await callApi(cluster, env, 'POST', `/quizzes/${quiz1.quizId}/submit`, { answers: [3, 1] }, playerB);
    assert.equal(subOk.status, 200);
    assert.equal(subOk.data.result.score, 2);
    assert.equal(subOk.data.result.pointsEarned, 10);
    assert.equal(subOk.data.result.updatedTotalPoints, 10);
    assert.equal(subOk.data.result.creatorBonusGiven, 2);

    // Player B gets Q1 right (+1 pt) and Q2 wrong (-1 pt) on Easy quiz -> net 0 pts
    const subMixed = await callApi(cluster, env, 'POST', `/quizzes/${easyQuizRes.data.quiz.quizId}/submit`, { answers: [1, 1] }, playerB);
    assert.equal(subMixed.status, 200);
    assert.equal(subMixed.data.result.score, 1);
    assert.equal(subMixed.data.result.pointsEarned, 0);
    assert.equal(subMixed.data.result.questionResults[0].pointsDelta, 1);
    assert.equal(subMixed.data.result.questionResults[1].pointsDelta, -1);

    // Player A had 4 creator bonus pts (2 from quiz1 + 2 from easyQuizRes), gets both wrong on Hard quiz -> -2 pts (4 + (-2) = 2 total)
    const subWrong = await callApi(cluster, env, 'POST', `/quizzes/${hardQuizRes.data.quiz.quizId}/submit`, { answers: [1, 0] }, playerA);
    assert.equal(subWrong.status, 200);
    assert.equal(subWrong.data.result.score, 0);
    assert.equal(subWrong.data.result.pointsEarned, -2);
    assert.equal(subWrong.data.result.updatedTotalPoints, 2);
    assert.equal(subWrong.data.result.questionResults[0].pointsDelta, -1);
    assert.equal(subWrong.data.result.questionResults[1].pointsDelta, -1);

    // Duplicate submission attempt -> blocked with 409, zero additional points
    const dupSub = await callApi(cluster, env, 'POST', `/quizzes/${quiz1.quizId}/submit`, { answers: [3, 1] }, playerB);
    assert.equal(dupSub.status, 409);
    assert.equal(dupSub.data.alreadySubmitted, true);

    console.log('7. Testing Likes, Comments, Leaderboard & My Activity...');
    const likeRes = await callApi(cluster, env, 'POST', `/quizzes/${quiz1.quizId}/like`, {}, playerB);
    assert.equal(likeRes.status, 200);
    assert.equal(likeRes.data.liked, true);
    assert.equal(likeRes.data.likesCount, 1);

    const cmtRes = await callApi(cluster, env, 'POST', `/quizzes/${quiz1.quizId}/comments`, { body: 'Great math challenge!' }, playerB);
    assert.equal(cmtRes.status, 201);
    assert.equal(cmtRes.data.commentsCount, 1);

    const lbRes = await callApi(cluster, env, 'GET', '/leaderboard?limit=10&offset=0', null, playerB);
    assert.equal(lbRes.status, 200);
    assert.equal(lbRes.data.leaders[0].displayName, 'BrightLearner');
    assert.equal(lbRes.data.leaders[0].totalPoints, 10);
    assert.equal(lbRes.data.myRank, 1);
    assert.equal(lbRes.data.totalPlayers, 2);

    const actRes = await callApi(cluster, env, 'GET', '/activity', null, playerB);
    assert.equal(actRes.status, 200);
    assert.equal(actRes.data.answered.length, 2);
    assert.equal(actRes.data.answered.find((a) => a.quizId === quiz1.quizId).pointsEarned, 10);
    assert.equal(actRes.data.published.length, 1);

    console.log('8. Testing anonymous Recovery Code generation & cross-device restore...');
    const recGen = await callApi(cluster, env, 'POST', '/player/recovery-code', {}, playerB);
    assert.equal(recGen.status, 200);
    assert.match(recGen.data.recoveryCode, /^AFRI-[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/);

    const recRestore = await callApi(cluster, env, 'POST', '/player/recover', {
      recoveryCode: recGen.data.recoveryCode
    });
    assert.equal(recRestore.status, 200);
    assert.equal(recRestore.data.player.playerId, playerB.playerId);
    assert.equal(recRestore.data.player.totalPoints, 10);
    assert.notEqual(recRestore.data.player.playerKey, playerB.playerKey, 'Recovery rotates browser key securely');

    // Old browser key is now invalid
    const oldKeyCheck = await callApi(cluster, env, 'POST', '/player/profile', { displayName: 'OldDevice' }, playerB);
    assert.equal(oldKeyCheck.status, 401);

    console.log('9. Testing shard failure resilience & automatic failover...');
    t3.setOffline(true);
    t4.setOffline(true);
    await cluster.getHealthSummary(true, true);
    const failoverPlayer = await callApi(cluster, env, 'POST', '/player/init', { displayName: 'ResilientUser' });
    assert.equal(failoverPlayer.status, 201, 'New registrations succeed even when secondary shards go offline');

    console.log('10. Testing local multi-shard SQLite preview mode (zero Turso env)...');
    const localCluster = getCommunityClusterManager({}, { fresh: true, localDataDir: tmpDir, localShardCount: 3 });
    await localCluster.init();
    assert.equal(localCluster.mode, 'local-sqlite-cluster');
    assert.equal(localCluster.listShards().length, 3);
    const localInit = await callApi(localCluster, {}, 'POST', '/player/init', { displayName: 'LocalTester' });
    assert.equal(localInit.status, 201);
    localCluster.close();

    console.log('11. Testing single-DB Turso aliases (TURSO_DATABASE_URL + TURSO_TOKEN), quoted values & /v2/pipeline stripping...');
    const aliasExtracted = extractTursoEnvConfigs({
      TURSO_DATABASE_URL: '"libsql://single-db.turso.io/v2/pipeline"',
      TURSO_TOKEN: '"Bearer tok-alias-secret"'
    });
    assert.equal(aliasExtracted.length, 1);
    assert.equal(aliasExtracted[0].url, 'https://single-db.turso.io');
    assert.equal(aliasExtracted[0].authToken, 'tok-alias-secret');

    const tSingle = await startMockTursoServer('Turso Single DB', 'tok-single-123456');
    servers.push(tSingle);
    const singleEnv = {
      TURSO_ALLOW_INSECURE_LOCAL: '1',
      TURSO_DATABASE_URL: `${tSingle.url}/v2/pipeline`,
      TURSO_TOKEN: `Bearer ${tSingle.token}`
    };
    const singleCluster = getCommunityClusterManager(singleEnv, { fresh: true });
    await singleCluster.init();
    assert.equal(singleCluster.mode, 'turso-cloud');
    assert.equal(singleCluster.listShards().length, 1);

    const singlePlayerRes = await callApi(singleCluster, singleEnv, 'POST', '/player/init', { displayName: 'SingleDbUser' });
    assert.equal(singlePlayerRes.status, 201);
    const singlePlayer = singlePlayerRes.data.player;

    // Simulate HTTPS reverse proxy forwarding to HTTP internal Express server with Origin header
    const proxiedPublishReq = new Request('http://internal-host:3000/api/community/quizzes', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Origin': 'https://preview.custom-domain.example',
        'X-Forwarded-Host': 'preview.custom-domain.example',
        'X-Afri-Player-Id': singlePlayer.playerId,
        'X-Afri-Player-Key': singlePlayer.playerKey
      },
      body: JSON.stringify(quizPayload)
    });
    const proxiedPublishRes = await handleCommunityRequest(proxiedPublishReq, singleEnv, { cluster: singleCluster });
    assert.equal(proxiedPublishRes.status, 201, 'Publishing quiz through HTTPS->HTTP reverse proxy to single Turso DB must succeed');
    const proxiedPublishData = await proxiedPublishRes.json();
    assert.ok(proxiedPublishData.quiz && proxiedPublishData.quiz.quizId.startsWith('qz_'));

    console.log('12. Testing Community Admin auth, first-run bootstrap, moderation & shard controls...');
    // First-run bootstrap on singleCluster (no COMMUNITY_ADMIN_PASSWORD in singleEnv)
    const adminUnauth = await callApi(singleCluster, singleEnv, 'GET', '/admin/overview');
    assert.equal(adminUnauth.status, 401, 'Unauthenticated admin overview must be rejected');

    const statusBefore = await callApi(singleCluster, singleEnv, 'GET', '/admin/status');
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.data.adminConfigured, false);

    const bootOk = await callApi(singleCluster, singleEnv, 'POST', '/admin/bootstrap', { password: 'StrongAdminPass!2026' });
    assert.equal(bootOk.status, 201);
    assert.ok(bootOk.data.token && bootOk.data.token.includes('.'));

    const bootAgain = await callApi(singleCluster, singleEnv, 'POST', '/admin/bootstrap', { password: 'AnotherPass!2026' });
    assert.equal(bootAgain.status, 403, 'Second bootstrap attempt must be locked');

    const badLogin = await callApi(singleCluster, singleEnv, 'POST', '/admin/login', { password: 'WrongPassword123' });
    assert.equal(badLogin.status, 401);

    const goodLogin = await callApi(singleCluster, singleEnv, 'POST', '/admin/login', { password: 'StrongAdminPass!2026' });
    assert.equal(goodLogin.status, 200);
    const signedAdminHeader = { Authorization: `Bearer ${goodLogin.data.token}` };

    // Post a comment on proxied quiz and moderate via admin APIs
    const spQuizId = proxiedPublishData.quiz.quizId;
    const spCmt = await callApi(singleCluster, singleEnv, 'POST', `/quizzes/${spQuizId}/comments`, { body: 'Test admin moderation comment' }, singlePlayer);
    assert.equal(spCmt.status, 201);

    const overviewRes = await callApi(singleCluster, singleEnv, 'GET', '/admin/overview', null, null, signedAdminHeader);
    assert.equal(overviewRes.status, 200);
    assert.equal(overviewRes.data.stats.totalQuizzes, 1);
    assert.equal(overviewRes.data.stats.totalComments, 1);

    const inspectRes = await callApi(singleCluster, singleEnv, 'GET', `/admin/quizzes/${spQuizId}`, null, null, signedAdminHeader);
    assert.equal(inspectRes.status, 200);
    assert.equal(inspectRes.data.questions[0].correctIndex, 3);
    assert.equal(inspectRes.data.comments.length, 1);

    const delCmtRes = await callApi(singleCluster, singleEnv, 'DELETE', `/admin/comments/${spQuizId}/${spCmt.data.comment.commentId}`, null, null, signedAdminHeader);
    assert.equal(delCmtRes.status, 200);
    assert.equal(delCmtRes.data.commentsCount, 0);

    const delQuizRes = await callApi(singleCluster, singleEnv, 'DELETE', `/admin/quizzes/${spQuizId}`, null, null, signedAdminHeader);
    assert.equal(delQuizRes.status, 200);
    assert.equal(delQuizRes.data.shardCleaned, true);

    const playersListRes = await callApi(singleCluster, singleEnv, 'GET', '/admin/players', null, null, signedAdminHeader);
    assert.equal(playersListRes.status, 200);
    assert.equal(playersListRes.data.players[0].quizzesPublished, 0);

    const resetPlayerRes = await callApi(singleCluster, singleEnv, 'POST', `/admin/players/${singlePlayer.playerId}/reset-points`, {}, null, signedAdminHeader);
    assert.equal(resetPlayerRes.status, 200);

    const delPlayerRes = await callApi(singleCluster, singleEnv, 'DELETE', `/admin/players/${singlePlayer.playerId}`, null, null, signedAdminHeader);
    assert.equal(delPlayerRes.status, 200);

    console.log('ALL AFRIWIDGET COMMUNITY & MULTI-TURSO TESTS PASSED!');
  } finally {
    for (const s of servers) {
      await s.close().catch(() => {});
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
