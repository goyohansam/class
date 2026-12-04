// 따뜻한 우리반 — 학급 허브
// 링크는 Firebase Realtime Database의 classHub/menus 에 저장되고, 모든 기기에 실시간으로 반영된다.
// 인증번호는 화면 잠금용이고, 실제 쓰기 권한은 classHub/admins 에 등록된 선생님 기기(익명 UID)에만 있다.
(() => {
  'use strict';

  const PIN = '2026';
  const PENDING_NAME = '새로운 공간';

  // 버튼 6개의 기본값. 저장된 값이 없으면 이대로 보인다.
  const BASE = [
    { id: 'book', name: '책숲', url: 'https://goyohansam.github.io/bookreview/', desc: '독서감상문 기록', img: 'images/book.svg' },
    { id: 'heart', name: '마음나눔', url: 'https://goyohansam.github.io/thanks/', desc: '칭찬과 감사 나누기', img: 'images/heart.svg' },
    { id: 'board', name: '보드게임', url: 'https://goyohansam.github.io/boardgame2/', desc: '보드게임 활동 기록', img: 'images/board.svg' },
    { id: 'activity', name: '활동기록', url: '', desc: '학급 활동 모아 보기', img: 'images/activity.svg' },
    { id: 'mini', name: '미니북', url: '', desc: '수업 복습 문제 풀기', img: 'images/mini.svg' },
    { id: 'extra', name: PENDING_NAME, url: '', desc: '새 활동 시작하기', img: 'images/extra.svg' }
  ];
  const info = Object.fromEntries(BASE.map(b => [b.id, b]));

  const $ = id => document.getElementById(id);
  const cfg = window.HUB_FIREBASE || {};
  const configured = !!(cfg.apiKey && cfg.projectId && cfg.databaseURL && cfg.appId && cfg.authDomain);
  const CACHE_KEY = 'warm-class-menus:' + location.pathname;      // 마지막으로 받은 링크(빠른 첫 화면용)
  const PREVIEW_KEY = 'warm-class-preview:' + location.pathname;  // Firebase 미연결 시 이 기기에만 저장

  let items = BASE.map(({ id, name, url }) => ({ id, name, url }));
  let cloud = null, connected = false, loaded = false, readFailed = false, busy = false;
  let editingSnapshot = '', authorizedUid = null;
  let appPromise = null, authPromise = null, dbPromise = null;

  // http(s) 주소만 허용한다. 빈 값은 '준비 중'.
  function safeURL(s) {
    if (typeof s !== 'string') return null;
    if (!s.trim()) return '';
    try {
      const u = new URL(s.trim());
      return ['http:', 'https:'].includes(u.protocol) ? u.href : null;
    } catch { return null; }
  }

  // 저장된 값(객체 또는 배열)을 버튼 6개 목록으로 바꾼다. 이상한 값은 기본값으로 둔다.
  function normalize(raw) {
    return BASE.map(b => {
      const x = Array.isArray(raw) ? raw.find(y => y && y.id === b.id) : raw?.[b.id];
      if (!x || typeof x.name !== 'string' || safeURL(x.url) === null) return { id: b.id, name: b.name, url: b.url };
      return { id: b.id, name: b.id === 'extra' ? (x.name.trim().slice(0, 24) || b.name) : b.name, url: safeURL(x.url) };
    });
  }

  function readStored(key) {
    try { const v = JSON.parse(localStorage.getItem(key) || 'null'); return v ? normalize(v) : null; } catch { return null; }
  }
  function writeStored(key, list) {
    try { localStorage.setItem(key, JSON.stringify(list)); return true; } catch { return false; }
  }

  items = readStored(configured ? CACHE_KEY : PREVIEW_KEY) || items;

  function status() {
    $('syncStatus').textContent =
      !configured ? '미리보기 모드 · Firebase에 연결되지 않았어요'
      : readFailed ? '링크를 새로 불러오지 못했어요 · 저장된 링크로 보여 드려요'
      : '';
  }

  let toastTimer;
  function notify(message) {
    const el = $('toast');
    el.textContent = message;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2900);
  }

  function render() {
    const grid = $('grid');
    grid.replaceChildren();
    for (const item of items) {
      const meta = info[item.id];
      const el = document.createElement(item.url ? 'a' : 'button');
      el.className = 'tile tile--' + item.id + (item.url ? '' : ' pending');
      if (item.url) {
        el.href = item.url;
      } else {
        el.type = 'button';
        el.addEventListener('click', () => notify('아직 준비 중이에요. 조금만 기다려 주세요!'));
      }
      el.setAttribute('aria-label', item.name + (item.url ? '' : ' (준비 중)'));

      const img = document.createElement('img');
      img.className = 'picture';
      img.src = meta.img;
      img.alt = '';
      img.draggable = false;

      const row = document.createElement('span');
      row.className = 'tile-info';
      const name = document.createElement('span');
      name.className = 'tile-name';
      name.textContent = item.name;
      const desc = document.createElement('span');
      desc.className = 'tile-desc';
      desc.textContent = item.url ? meta.desc : (item.id === 'extra' ? '곧 열려요' : meta.desc);
      row.append(name, desc);
      el.append(img, row);

      if (!item.url) {
        const badge = document.createElement('span');
        badge.className = 'badge';
        badge.textContent = '준비 중';
        badge.setAttribute('aria-hidden', 'true');
        el.append(badge);
      }
      grid.append(el);
    }
  }

  // ── 링크 수정 창 ──
  function openEditor() {
    const rows = $('editRows');
    rows.replaceChildren();
    $('editError').textContent = '';
    for (const item of items) {
      const row = document.createElement('div');
      row.className = 'edit-row';
      for (const [field, label, value] of [['name', '메뉴 이름', item.name], ['url', '사이트 주소', item.url]]) {
        const wrap = document.createElement('div');
        wrap.className = 'field';
        const lab = document.createElement('label');
        lab.htmlFor = item.id + '-' + field;
        lab.textContent = field === 'url' ? item.name + ' 주소' : label;
        const input = document.createElement('input');
        input.id = lab.htmlFor;
        input.value = value;
        input.autocomplete = 'off';
        if (field === 'name') {
          input.maxLength = 24;
          input.readOnly = item.id !== 'extra';
        } else {
          input.type = 'text';
          input.inputMode = 'url';
          input.placeholder = 'https://...';
        }
        wrap.append(lab, input);
        row.append(wrap);
      }
      rows.append(row);
    }
    $('editDialog').showModal();
  }

  function collect() {
    const next = [];
    for (const item of items) {
      const name = $(item.id + '-name').value.trim();
      const url = safeURL($(item.id + '-url').value);
      if (url === null) {
        $('editError').textContent = item.name + ': http:// 또는 https://로 시작하는 주소를 넣어 주세요.';
        $(item.id + '-url').focus();
        return null;
      }
      next.push({ id: item.id, name: item.id === 'extra' ? (name || PENDING_NAME) : item.name, url });
    }
    return next;
  }

  function showEditor() {
    editingSnapshot = JSON.stringify(items);
    $('saveButton').textContent = configured ? '모든 기기에 저장' : '이 기기에만 저장 (미리보기)';
    $('editNotice').textContent = configured
      ? '저장하면 모든 학생 화면에 바로 반영돼요.'
      : 'Firebase에 연결되지 않아 이 브라우저에서만 미리 볼 수 있어요.';
    openEditor();
  }

  $('admin').addEventListener('click', () => {
    $('pin').value = '';
    $('pinError').textContent = '';
    $('uidBox').hidden = true;
    authorizedUid = null;
    $('pinDialog').showModal();
    $('pin').focus();
  });

  $('copyUid').addEventListener('click', async () => {
    const field = $('teacherUid');
    try { await navigator.clipboard.writeText(field.value); notify('번호를 복사했어요.'); }
    catch { field.focus(); field.select(); notify('선택된 번호를 복사해 주세요.'); }
  });

  function timeout(p, ms, code) {
    let t;
    return Promise.race([p, new Promise((_, reject) => {
      t = setTimeout(() => { const e = new Error(code); e.code = code; reject(e); }, ms);
    })]).finally(() => clearTimeout(t));
  }

  function errorText(e) {
    const code = e?.code || e?.message || 'unknown';
    const hints = {
      'auth/operation-not-allowed': 'Firebase Authentication에서 익명 로그인을 켜 주세요.',
      'auth/admin-restricted-operation': 'Firebase Authentication에서 익명 로그인을 켜 주세요.',
      'auth/network-request-failed': '인터넷 연결이나 Firebase 접속 차단을 확인해 주세요.',
      'auth/unauthorized-domain': 'Authentication의 승인된 도메인을 확인해 주세요.',
      'auth/invalid-api-key': 'firebase-config.js의 API 키를 확인해 주세요.',
      'PERMISSION_DENIED': 'Realtime Database 규칙을 게시했는지 확인해 주세요.',
      'permission-denied': 'Realtime Database 규칙을 게시했는지 확인해 주세요.',
      'auth-timeout': 'Firebase 인증 서버에 연결하지 못했어요.',
      'db-timeout': '데이터베이스 연결이나 보안 규칙을 확인해 주세요.',
      'anonymous-required': '이 브라우저의 로그인 상태가 익명 계정이 아니에요.'
    };
    return (hints[code] || 'Firebase 설정과 인터넷 연결을 확인해 주세요.') + ' (' + code + ')';
  }

  $('pinForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    if ($('pin').value !== PIN) {
      $('pinError').textContent = '인증번호가 맞지 않아요.';
      $('pin').select();
      return;
    }
    if (!configured) {  // 미리보기 모드: 이 기기에서만 수정
      $('pin').value = '';
      $('pinDialog').close();
      showEditor();
      return;
    }
    busy = true;
    $('loginButton').disabled = true;
    $('pinError').textContent = '선생님 기기인지 확인하는 중…';
    try {
      const c = await timeout(initAuth(), 15000, 'auth-timeout');
      const user = c.auth.currentUser || (await timeout(c.signInAnonymously(c.auth), 15000, 'auth-timeout')).user;
      if (!user.isAnonymous) throw new Error('anonymous-required');
      const uid = user.uid;
      $('teacherUid').value = uid;
      const d = await timeout(initDatabase(), 15000, 'db-timeout');
      const permission = await timeout(d.get(d.ref(d.database, 'classHub/admins/' + uid)), 12000, 'db-timeout');
      if (permission.val() !== true) {
        $('uidBox').hidden = false;
        $('pinError').textContent = '아직 등록되지 않은 기기예요. 아래 번호를 등록한 뒤 다시 확인을 눌러 주세요.';
        return;
      }
      if (!loaded || readFailed || !connected) {
        $('pinError').textContent = '선생님 기기는 확인했지만 링크 데이터 연결이 아직 안 됐어요. 잠시 뒤 다시 눌러 주세요.';
        return;
      }
      authorizedUid = uid;
      $('pin').value = '';
      $('pinDialog').close();
      showEditor();
    } catch (err) {
      $('pinError').textContent = errorText(err);
      console.warn(err);
    } finally {
      busy = false;
      $('loginButton').disabled = false;
    }
  });

  document.querySelectorAll('[data-close]').forEach(b => b.addEventListener('click', () => { if (!busy) $(b.dataset.close).close(); }));
  for (const id of ['pinDialog', 'editDialog']) $(id).addEventListener('cancel', e => { if (busy) e.preventDefault(); });
  $('editDialog').addEventListener('close', () => { authorizedUid = null; });

  $('editForm').addEventListener('submit', async e => {
    e.preventDefault();
    if (busy) return;
    const next = collect();
    if (!next) return;
    $('editError').textContent = '';
    if (!configured) {
      items = next;
      notify(writeStored(PREVIEW_KEY, items) ? '이 기기에만 저장했어요.' : '지금 화면에만 반영했어요.');
      render();
      $('editDialog').close();
      return;
    }
    if (!cloud || !connected || !loaded || readFailed || !authorizedUid || cloud.auth.currentUser?.uid !== authorizedUid) {
      $('editError').textContent = '연결이 끊겼어요. 창을 닫고 다시 시도해 주세요.';
      return;
    }
    if (editingSnapshot !== JSON.stringify(items)) {
      $('editError').textContent = '다른 기기에서 링크가 바뀌었어요. 창을 닫았다가 다시 열어 주세요.';
      return;
    }
    busy = true;
    $('saveButton').disabled = true;
    $('saveButton').textContent = '저장 중…';
    try {
      await cloud.set(cloud.menus, Object.fromEntries(next.map(({ id, name, url }) => [id, { name, url }])));
      $('editDialog').close();
      notify('저장했어요! 모든 기기에 반영돼요.');
    } catch (err) {
      $('editError').textContent = '저장하지 못했어요. 선생님 기기 등록, 보안 규칙, 인터넷 연결을 확인해 주세요.';
      console.warn(err.code);
    } finally {
      busy = false;
      $('saveButton').disabled = false;
      $('saveButton').textContent = '모든 기기에 저장';
    }
  });

  // ── Firebase ──
  // 앱 이름('warm-class-anonymous')은 바꾸지 않는다. 바꾸면 이미 등록해 둔 선생님 기기의 UID가 새로 만들어진다.
  const sdk = 'https://www.gstatic.com/firebasejs/11.10.0/';
  function initApp() {
    if (!appPromise) appPromise = import(sdk + 'firebase-app.js')
      .then(app => app.initializeApp(cfg, 'warm-class-anonymous'))
      .catch(e => { appPromise = null; throw e; });
    return appPromise;
  }
  function initAuth() {
    if (!authPromise) authPromise = (async () => {
      const [instance, auth] = await Promise.all([initApp(), import(sdk + 'firebase-auth.js')]);
      const authentication = auth.getAuth(instance);
      await auth.setPersistence(authentication, auth.browserLocalPersistence);
      await authentication.authStateReady();
      const c = { ...auth, auth: authentication };
      cloud = { ...cloud, ...c };
      return c;
    })().catch(e => { authPromise = null; throw e; });
    return authPromise;
  }
  function initDatabase() {
    if (!dbPromise) dbPromise = (async () => {
      const [instance, db] = await Promise.all([initApp(), import(sdk + 'firebase-database.js')]);
      const database = db.getDatabase(instance);
      const c = { ...db, database, menus: db.ref(database, 'classHub/menus') };
      cloud = { ...cloud, ...c };
      db.onValue(db.ref(database, '.info/connected'), s => { connected = s.val() === true; status(); });
      db.onValue(c.menus, s => {
        items = normalize(s.val());
        loaded = true;
        readFailed = false;
        writeStored(CACHE_KEY, items);
        render();
        status();
      }, err => { readFailed = true; status(); console.warn(err.code); });
      return c;
    })().catch(e => { dbPromise = null; readFailed = true; status(); throw e; });
    return dbPromise;
  }

  render();
  status();
  if (configured) initDatabase().catch(e => console.warn(e));
})();
