'use strict';

(() => {
  const $ = (id) => document.getElementById(id);
  const API = '/admin-api/mock';
  const templates = window.ResponseTemplate;
  const state = { endpoints: [], endpoint: null, responseId: null, dirty: false, version: 0, timer: null, saving: null, loading: false, tab: 'body' };
  const pretty = (value) => JSON.stringify(value, null, 2);
  const node = (tag, className, value) => {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (value !== undefined) item.textContent = value;
    return item;
  };
  const activeResponse = () => state.endpoint?.responses.find((item) => item.id === state.responseId);
  function toast(message, error = false) {
    const item = node('div', 'toast' + (error ? ' error' : ''), message);
    $('toast-region').append(item);
    while ($('toast-region').children.length > 3) $('toast-region').firstChild.remove();
    setTimeout(() => item.remove(), 4500);
  }
  async function request(url, options = {}) {
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } });
    const result = await response.json();
    if (!response.ok) {
      const error = new Error([result.error, ...(result.details || [])].filter(Boolean).join(' '));
      error.status = response.status; throw error;
    }
    return result;
  }
  function error(message = '') {
    $('editor-error').textContent = message;
    $('editor-error').hidden = !message;
  }
  function saveState(message, kind = 'saved') {
    $('save-state').textContent = message; $('save-state').dataset.state = kind;
  }
  function lines() {
    $('line-numbers').textContent = Array.from({ length: $('response-body').value.split('\n').length }, (_, index) => index + 1).join('\n');
    $('line-numbers').scrollTop = $('response-body').scrollTop;
    try {
      const parsed = templates.parse($('response-body').value);
      $('json-validity').textContent = parsed.isTemplate ? '✓ Template hợp lệ' : '✓ JSON hợp lệ';
    } catch { $('json-validity').textContent = 'JSON / template chưa hợp lệ'; }
  }
  function collect() {
    if (!state.endpoint) throw new Error('Chọn một endpoint trước.');
    const endpoint = structuredClone(state.endpoint);
    endpoint.name = $('endpoint-name').value.trim();
    endpoint.method = $('endpoint-method').value;
    endpoint.path = $('endpoint-path').value.trim();
    endpoint.mode = $('endpoint-mode').value;
    endpoint.enabled = $('endpoint-enabled').checked;
    endpoint.delayMs = Number($('endpoint-delay').value);
    const response = endpoint.responses.find((item) => item.id === state.responseId);
    try {
      const source = $('response-body').value;
      const parsed = templates.parse(source);
      response.body = parsed.value;
      if (parsed.hasRawTokens) response.bodyTemplate = source;
      else delete response.bodyTemplate;
    } catch (cause) { throw new Error('Body JSON / template chưa hợp lệ: ' + cause.message); }
    try { response.headers = JSON.parse($('response-headers').value); } catch (cause) { throw new Error('Headers JSON chưa hợp lệ: ' + cause.message); }
    response.status = Number($('response-status').value);
    if (!Number.isInteger(response.status) || response.status < 200 || response.status > 599) throw new Error('Status phải là số nguyên từ 200 đến 599.');
    if (!Number.isInteger(endpoint.delayMs) || endpoint.delayMs < 0 || endpoint.delayMs > 10000) throw new Error('Delay phải từ 0 đến 10000 ms.');
    if (!endpoint.name || !endpoint.path) throw new Error('Tên và đường dẫn endpoint không được để trống.');
    return endpoint;
  }
  function markDirty() {
    if (!state.endpoint) return;
    state.dirty = true; state.version++;
    saveState('● Chưa lưu', 'dirty');
    clearTimeout(state.timer);
    try { collect(); error(); state.timer = setTimeout(() => save(), 800); }
    catch (cause) { error(cause.message); saveState('JSON / cấu hình chưa hợp lệ', 'error'); }
  }
  async function save() {
    clearTimeout(state.timer);
    while (state.saving) await state.saving;
    if (!state.endpoint || !state.dirty) return true;
    let payload;
    try { payload = collect(); } catch (cause) { error(cause.message); saveState('Chưa lưu: kiểm tra JSON', 'error'); return false; }
    const id = state.endpoint.id, version = state.version;
    saveState('Đang lưu…', 'dirty');
    let success = false;
    state.saving = (async () => {
      try {
        const saved = await request(API + '/endpoints/' + encodeURIComponent(id), { method: 'PUT', body: JSON.stringify(payload) });
        if (state.endpoint?.id !== id) return;
        state.endpoint.revision = saved.revision;
        state.endpoint.updatedAt = saved.updatedAt;
        state.endpoint.history = saved.history;
        if (version === state.version) {
          state.endpoint = saved; state.dirty = false;
          saveState('✓ Đã lưu ' + new Date(saved.updatedAt).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' }));
          error();
        } else {
          saveState('● Đang có thay đổi mới', 'dirty');
          state.timer = setTimeout(() => save(), 400);
        }
        const index = state.endpoints.findIndex((item) => item.id === id);
        const { responses, history, ...summary } = saved;
        const updated = { ...summary, responseCount: responses.length, historyCount: history.length };
        if (index < 0) state.endpoints.push(updated); else state.endpoints[index] = updated;
        renderList(); renderHistory(); ruleBuilder.render(); success = true;
      } catch (cause) {
        error(cause.message); saveState(cause.status === 409 ? 'Xung đột — hãy tải lại' : 'Lưu thất bại', 'error');
      }
    })();
    try { await state.saving; } finally { state.saving = null; }
    if (success && state.dirty) return save();
    return success;
  }
  function renderList() {
    const query = $('endpoint-search').value.toLowerCase().trim();
    const filtered = state.endpoints.filter((item) => (item.method + ' ' + item.path + ' ' + item.name).toLowerCase().includes(query));
    $('endpoint-count').textContent = state.endpoints.length;
    $('endpoint-list').replaceChildren();
    for (const endpoint of filtered) {
      const item = node('button', 'endpoint-item' + (endpoint.id === state.endpoint?.id ? ' active' : ''));
      item.dataset.endpointId = endpoint.id;
      item.setAttribute('aria-pressed', String(endpoint.id === state.endpoint?.id));
      item.title = endpoint.method + ' ' + endpoint.path + ' — ' + endpoint.name;
      item.append(node('span', 'method ' + endpoint.method, endpoint.method));
      const details = node('span');
      details.append(node('span', 'endpoint-path', endpoint.path), node('span', 'endpoint-title', (endpoint.enabled ? (endpoint.mode === 'live' ? 'Live' : 'Mock') : 'Tắt') + ' · ' + endpoint.name));
      item.append(details); item.addEventListener('click', () => load(endpoint.id));
      $('endpoint-list').append(item);
    }
    if (!filtered.length) $('endpoint-list').append(node('p', 'empty-state', 'Không tìm thấy endpoint.'));
    $('endpoint-list').querySelector('.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function renderResponses() {
    const endpoint = state.endpoint;
    $('response-select').replaceChildren();
    for (const response of endpoint.responses) {
      const option = node('option', '', response.name + (response.id === endpoint.defaultResponseId ? ' ★' : ''));
      option.value = response.id; $('response-select').append(option);
    }
    $('response-select').value = state.responseId;
    const isDefault = endpoint.defaultResponseId === state.responseId;
    $('set-default').textContent = isDefault ? '✓ Mặc định' : 'Dùng mặc định';
    $('set-default').classList.toggle('is-default', isDefault);
    $('set-default').disabled = isDefault || endpoint.mode === 'live';
    $('remove-response').disabled = endpoint.responses.length === 1 || endpoint.mode === 'live';
    $('add-response').disabled = endpoint.responses.length >= 20 || endpoint.mode === 'live';
  }
  function modeControls() {
    const live = $('endpoint-mode').value === 'live';
    $('live-notice').hidden = !live;
    $('response-body').readOnly = live; $('response-headers').readOnly = live;
    $('response-status').disabled = live; $('endpoint-delay').disabled = live;
    $('request-note').textContent = live && !['GET', 'HEAD'].includes($('endpoint-method').value)
      ? 'Chế độ dữ liệu thật: request này sẽ cập nhật dữ liệu đang lưu.'
      : 'Thay :id trong URL bằng giá trị bạn muốn thử. API xét Rules trước, rồi dùng response mặc định.';
    $('try-body-wrap').hidden = ['GET', 'HEAD'].includes($('endpoint-method').value);
    $('endpoint-enabled').setAttribute('aria-label', state.endpoint?.native ? 'Bật cấu hình endpoint (tắt để dùng JSON Server gốc)' : 'Bật endpoint');
    $('endpoint-enabled').title = state.endpoint?.native ? 'Tắt cấu hình mock sẽ dùng JSON Server gốc.' : 'Tắt endpoint sẽ trả 404.';
    if (state.endpoint) { renderResponses(); ruleBuilder.render(); }
  }
  function renderResponse() {
    const response = activeResponse();
    if (!response) return;
    $('response-body').value = response.bodyTemplate ?? pretty(response.body);
    $('response-headers').value = pretty(response.headers);
    $('response-status').value = response.status;
    $('response-name-caption').textContent = response.name;
    $('response-body').scrollTop = 0; lines(); renderResponses(); ruleBuilder.render();
  }
  function renderHistory() {
    const history = state.endpoint?.history || [];
    $('history-count').textContent = history.length; $('history-list').replaceChildren();
    for (const entry of history) {
      const row = node('div', 'history-item'), description = node('div');
      description.append(node('strong', '', entry.endpoint.name), node('small', '', new Date(entry.savedAt).toLocaleString('vi-VN') + ' · Revision ' + entry.endpoint.revision));
      const button = node('button', 'small-button', 'Khôi phục');
      button.addEventListener('click', async () => {
        if (!await confirmAction('Khôi phục phiên bản?', 'Cấu hình hiện tại sẽ được thay bằng phiên bản đã chọn.')) return;
        clearTimeout(state.timer);
        if (state.saving) await state.saving;
        state.endpoint = { ...structuredClone(entry.endpoint), revision: state.endpoint.revision, history: state.endpoint.history };
        state.responseId = state.endpoint.defaultResponseId;
        renderEditor(); markDirty();
        if (await save()) toast('Đã khôi phục phiên bản.');
      });
      row.append(description, button); $('history-list').append(row);
    }
    if (!history.length) $('history-list').append(node('p', 'empty-state', 'Chưa có phiên bản trước.'));
  }
  async function logs() {
    const id = state.endpoint?.id;
    if (!id) return;
    try {
      const result = await request(API + '/logs/' + encodeURIComponent(id));
      if (state.endpoint?.id !== id) return;
      $('log-count').textContent = result.logs.length; $('logs-list').replaceChildren();
      for (const entry of result.logs) {
        const row = node('div', 'log-item');
        row.append(node('span', 'log-status', entry.status + ' · ' + entry.durationMs + ' ms'), node('strong', '', entry.method + ' ' + entry.path), node('small', '', new Date(entry.createdAt).toLocaleString('vi-VN') + ' · ' + entry.mode + (entry.ruleId ? ' · Rule ' + entry.ruleId : '')));
        $('logs-list').append(row);
      }
      if (!result.logs.length) $('logs-list').append(node('p', 'empty-state', 'Chưa có request. Hãy gọi thử API.'));
    } catch (cause) { toast(cause.message, true); }
  }
  function renderEditor() {
    const endpoint = state.endpoint;
    $('endpoint-name').value = endpoint.name;
    $('endpoint-method').value = endpoint.method; $('endpoint-method').disabled = endpoint.native;
    $('endpoint-path').value = endpoint.path; $('endpoint-path').readOnly = endpoint.native;
    $('endpoint-mode').value = endpoint.mode;
    $('endpoint-mode').querySelector('[value="live"]').disabled = !endpoint.native;
    $('endpoint-enabled').checked = endpoint.enabled;
    $('endpoint-delay').value = endpoint.delayMs;
    $('delete-endpoint').title = endpoint.native ? 'Khôi phục JSON Server gốc' : 'Xóa endpoint';
    renderResponse(); modeControls(); renderHistory(); error();
  }
  async function load(id, discard = false) {
    if (state.loading) return;
    state.loading = true;
    try {
      if (!discard && !await save()) return;
      clearTimeout(state.timer);
      const endpoint = await request(API + '/endpoints/' + encodeURIComponent(id));
      state.endpoint = endpoint; state.responseId = endpoint.defaultResponseId; state.dirty = false; state.version++;
      renderEditor(); renderList(); saveState('✓ Đã đồng bộ');
      $('try-path').value = endpoint.path.replace(/:[A-Za-z][A-Za-z0-9]*/g, '1');
      $('try-body').value = '{}'; $('try-request-headers').value = '{}'; $('try-content-type').value = 'application/json'; $('try-status').textContent = 'Chưa gửi'; delete $('try-status').dataset.kind;
      $('try-time').textContent = ''; $('try-output').textContent = 'Response sẽ xuất hiện ở đây sau khi gửi request.'; $('try-headers').textContent = '—';
      await logs();
    } catch (cause) { error(cause.message); toast(cause.message, true); }
    finally { state.loading = false; }
  }
  function tab(name) {
    state.tab = name;
    for (const current of ['body', 'headers', 'rules', 'history', 'logs']) {
      $('tab-' + current).classList.toggle('active', current === name);
      $('tab-' + current).setAttribute('aria-selected', String(current === name));
      $('tab-' + current).tabIndex = current === name ? 0 : -1;
      $('panel-' + current).hidden = current !== name;
    }
    $('format-json').hidden = !['body', 'headers'].includes(name);
    if (name === 'logs') logs();
  }
  async function confirmAction(title, description) {
    $('confirm-title').textContent = title; $('confirm-text').textContent = description;
    const dialog = $('confirm-dialog'); dialog.returnValue = ''; dialog.showModal();
    return new Promise((resolve) => dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true }));
  }
  const ruleBuilder = window.ResponseRuleBuilder({
    getEndpoint: () => state.endpoint,
    getResponse: activeResponse,
    prepare() {
      try { state.endpoint = collect(); return true; }
      catch (cause) { error(cause.message); toast(cause.message, true); return false; }
    },
    async validate(rules) {
      const candidate = collect();
      candidate.responses.find((item) => item.id === state.responseId).rules = structuredClone(rules);
      await request(API + '/rules/validate', { method: 'POST', body: JSON.stringify({ endpoint: candidate }) });
    },
    update(rules) {
      try {
        state.endpoint = collect();
        activeResponse().rules = structuredClone(rules);
        markDirty();
        return true;
      } catch (cause) { error(cause.message); toast(cause.message, true); return false; }
    },
    confirm: confirmAction,
  });
  let duplicate = null;
  async function openCreate(copy = false) {
    if (!await save()) return;
    duplicate = copy ? collect() : null;
    $('create-title').textContent = copy ? 'Nhân bản endpoint' : 'Endpoint mới';
    $('create-name').value = copy ? duplicate.name + ' (copy)' : '';
    $('create-method').value = copy ? duplicate.method : 'GET';
    $('create-path').value = copy ? duplicate.path.replace(/\/$/, '') + '-copy' : '';
    $('create-error').textContent = ''; $('endpoint-dialog').showModal(); $('create-name').focus();
  }
  $('endpoint-create-form').addEventListener('submit', async (event) => {
    event.preventDefault(); $('create-submit').disabled = true;
    try {
      const responses = duplicate ? structuredClone(duplicate.responses) : [{ id: crypto.randomUUID(), name: 'Default response', status: 200, body: { message: 'Hello from Mock Studio', success: true }, headers: {} }];
      const payload = { name: $('create-name').value.trim(), method: $('create-method').value, path: $('create-path').value.trim(), mode: 'mock', enabled: true, delayMs: duplicate?.delayMs || 0, responses, defaultResponseId: duplicate?.defaultResponseId || responses[0].id };
      const endpoint = await request(API + '/endpoints', { method: 'POST', body: JSON.stringify(payload) });
      state.endpoints.push(endpoint); $('endpoint-search').value = ''; $('endpoint-dialog').close();
      await load(endpoint.id); toast('Đã tạo endpoint.');
    } catch (cause) { $('create-error').textContent = cause.message; }
    finally { $('create-submit').disabled = false; }
  });
  $('response-create-form').addEventListener('submit', (event) => {
    event.preventDefault();
    try {
      state.endpoint = collect();
      const response = { id: crypto.randomUUID(), name: $('create-response-name').value.trim(), status: Number($('create-response-status').value), headers: {}, body: { message: $('create-response-name').value.trim() } };
      state.endpoint.responses.push(response); state.responseId = response.id; renderResponse(); markDirty(); $('response-dialog').close();
    } catch (cause) { toast(cause.message, true); }
  });
  $('response-select').addEventListener('change', () => {
    try { state.endpoint = collect(); state.responseId = $('response-select').value; renderResponse(); }
    catch (cause) { $('response-select').value = state.responseId; error(cause.message); }
  });
  $('set-default').addEventListener('click', () => {
    state.endpoint.defaultResponseId = state.responseId; renderResponses(); ruleBuilder.render(); markDirty();
  });
  $('add-response').addEventListener('click', () => {
    try { collect(); $('create-response-name').value = ''; $('create-response-status').value = 404; $('response-dialog').showModal(); }
    catch (cause) { error(cause.message); }
  });
  $('remove-response').addEventListener('click', async () => {
    if (!await confirmAction('Xóa response?', 'Response đã chọn sẽ bị xóa khỏi endpoint.')) return;
    try {
      state.endpoint = collect();
      state.endpoint.responses = state.endpoint.responses.filter((item) => item.id !== state.responseId);
      if (state.endpoint.defaultResponseId === state.responseId) state.endpoint.defaultResponseId = state.endpoint.responses[0].id;
      state.responseId = state.endpoint.defaultResponseId; renderResponse(); markDirty();
    } catch (cause) { error(cause.message); }
  });
  $('enable-mock').addEventListener('click', () => { $('endpoint-mode').value = 'mock'; state.endpoint.mode = 'mock'; modeControls(); markDirty(); $('response-body').focus(); });
  $('endpoint-mode').addEventListener('change', () => { state.endpoint.mode = $('endpoint-mode').value; modeControls(); markDirty(); });
  for (const id of ['endpoint-name', 'endpoint-path', 'endpoint-enabled', 'response-status', 'endpoint-delay', 'response-headers']) {
    $(id).addEventListener(id === 'endpoint-enabled' ? 'change' : 'input', markDirty);
  }
  $('endpoint-method').addEventListener('change', () => { modeControls(); markDirty(); });
  $('response-body').addEventListener('input', () => { lines(); markDirty(); });
  $('response-body').addEventListener('scroll', () => { $('line-numbers').scrollTop = $('response-body').scrollTop; });
  for (const id of ['response-body', 'response-headers']) $(id).addEventListener('keydown', (event) => {
    if (event.key === 'Tab' && !event.shiftKey && !event.currentTarget.readOnly) {
      event.preventDefault(); const field = event.currentTarget;
      field.setRangeText('  ', field.selectionStart, field.selectionEnd, 'end'); lines(); markDirty();
    }
  });
  $('format-json').addEventListener('click', () => {
    const field = $(state.tab === 'headers' ? 'response-headers' : 'response-body');
    try { field.value = state.tab === 'headers' ? pretty(JSON.parse(field.value)) : templates.format(field.value); lines(); if (!field.readOnly) markDirty(); }
    catch (cause) { error('Không thể định dạng JSON: ' + cause.message); }
  });
  $('save-endpoint').addEventListener('click', () => save());
  $('reload-endpoint').addEventListener('click', async () => {
    if (state.dirty && !await confirmAction('Tải lại endpoint?', 'Các thay đổi chưa lưu sẽ được bỏ.')) return;
    clearTimeout(state.timer); if (state.saving) await state.saving;
    await load(state.endpoint.id, true);
  });
  $('delete-endpoint').addEventListener('click', async () => {
    if (!state.endpoint) return;
    const native = state.endpoint.native;
    if (!await confirmAction(native ? 'Khôi phục endpoint gốc?' : 'Xóa endpoint?', native ? 'Xóa cấu hình mock và lịch sử của endpoint này. API sẽ dùng dữ liệu thật từ JSON Server.' : 'Endpoint và các response của nó sẽ bị xóa.')) return;
    clearTimeout(state.timer); if (state.saving) await state.saving;
    try {
      const id = state.endpoint.id;
      await request(API + '/endpoints/' + encodeURIComponent(id), { method: 'DELETE' });
      state.dirty = false;
      state.endpoints = (await request(API + '/endpoints')).endpoints;
      await load(native ? id : state.endpoints[0].id, true);
      toast(native ? 'Đã khôi phục JSON Server gốc.' : 'Đã xóa endpoint.');
    } catch (cause) { error(cause.message); }
  });
  $('copy-url').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(location.origin + $('endpoint-path').value); toast('Đã sao chép URL.'); }
    catch { toast('URL: ' + location.origin + $('endpoint-path').value); }
  });
  $('new-endpoint').addEventListener('click', () => openCreate());
  $('duplicate-endpoint').addEventListener('click', () => openCreate(true));
  $('create-cancel').addEventListener('click', () => $('endpoint-dialog').close());
  $('response-cancel').addEventListener('click', () => $('response-dialog').close());
  $('endpoint-search').addEventListener('input', renderList);
  $('refresh-logs').addEventListener('click', logs);
  for (const name of ['body', 'headers', 'rules', 'history', 'logs']) {
    $('tab-' + name).addEventListener('click', () => tab(name));
    $('tab-' + name).addEventListener('keydown', (event) => {
      const names = ['body', 'headers', 'rules', 'history', 'logs'];
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
        event.preventDefault(); let index = names.indexOf(name);
        index = event.key === 'Home' ? 0 : event.key === 'End' ? names.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : names.length - 1)) % names.length;
        tab(names[index]); $('tab-' + names[index]).focus();
      }
    });
  }
  $('try-endpoint').addEventListener('click', async () => {
    if (!await save()) return;
    const button = $('try-endpoint'); button.disabled = true;
    try {
      const path = $('try-path').value.trim();
      const target = new URL(path, location.origin);
      if (!path.startsWith('/') || path.startsWith('//') || target.origin !== location.origin || /^\/(?:admin(?:-api)?|health|images|db|mockStudio|adminSchema)(?:\/|$)/.test(target.pathname)) throw new Error('Nhập đường dẫn API cùng máy chủ, ví dụ /products/1.');
      const method = state.endpoint.method;
      let headers;
      try { headers = JSON.parse($('try-request-headers').value); }
      catch { throw new Error('Request headers phải là object JSON hợp lệ.'); }
      if (!headers || Array.isArray(headers) || typeof headers !== 'object' || Object.values(headers).some((value) => typeof value !== 'string')) throw new Error('Request headers phải là object JSON với giá trị chuỗi.');
      const options = { method, headers: new Headers(headers), signal: AbortSignal.timeout(15000) };
      if (!['GET', 'HEAD'].includes(method)) {
        const contentType = $('try-content-type').value;
        options.headers.set('Content-Type', contentType);
        options.body = contentType === 'application/json' ? JSON.stringify(JSON.parse($('try-body').value)) : $('try-body').value;
      }
      const start = performance.now(), response = await fetch(target, options), body = await response.text();
      $('try-time').textContent = Math.round(performance.now() - start) + ' ms';
      $('try-status').textContent = String(response.status); $('try-status').dataset.kind = response.ok ? 'ok' : 'error';
      try { $('try-output').textContent = pretty(JSON.parse(body)); } catch { $('try-output').textContent = body || '(Không có response body)'; }
      $('try-headers').textContent = [...response.headers].map(([key, value]) => key + ': ' + value).join('\n');
      await logs();
    } catch (cause) { $('try-status').textContent = 'Lỗi'; $('try-status').dataset.kind = 'error'; $('try-output').textContent = cause.message; }
    finally { button.disabled = false; }
  });
  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); save(); }
  });
  window.addEventListener('beforeunload', (event) => { if (state.dirty) { event.preventDefault(); event.returnValue = ''; } });
  async function init() {
    $('base-url').textContent = location.origin; tab('body');
    try {
      state.endpoints = (await request(API + '/endpoints')).endpoints;
      $('studio-online').lastChild.textContent = ' API hoạt động';
      await load(state.endpoints[0].id);
    } catch (cause) {
      $('studio-online').lastChild.textContent = ' Mất kết nối'; error(cause.message); saveState('Không thể tải endpoint', 'error');
    }
  }
  init();
})();
