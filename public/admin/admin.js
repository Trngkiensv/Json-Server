(() => {
  'use strict';
  const INFO = {
    products: { label: 'Sản phẩm', icon: 'glasses', description: 'Quản lý bộ sưu tập kính mắt và thông tin sản phẩm.' },
    categories: { label: 'Danh mục', icon: 'layers', description: 'Sắp xếp sản phẩm thành các danh mục dễ tìm kiếm.' },
    banners: { label: 'Banner', icon: 'image', description: 'Quản lý nội dung và hình ảnh nổi bật của cửa hàng.' },
    reviews: { label: 'Đánh giá', icon: 'star', description: 'Xem và chỉnh sửa các đánh giá về sản phẩm.' },
    orders: { label: 'Đơn hàng', icon: 'bag', description: 'Quản lý trạng thái và các mặt hàng trong đơn demo.' }
  };
  const LABELS = { id: 'ID', name: 'Tên', title: 'Tiêu đề', slug: 'Đường dẫn', price: 'Giá (VND)', categoryId: 'Danh mục', productId: 'Sản phẩm', description: 'Mô tả', status: 'Trạng thái', rating: 'Số sao', author: 'Người đánh giá', total: 'Tổng tiền', order: 'Thứ tự', isActive: 'Hiển thị', comment: 'Nội dung', link: 'Liên kết', image: 'Hình ảnh', createdAt: 'Ngày tạo', isFeatured: 'Nổi bật', isBestSeller: 'Bán chạy', isNew: 'Mới', shortDescription: 'Mô tả ngắn', colors: 'Màu sắc', sizes: 'Kích cỡ', variants: 'Phiên bản', items: 'Mặt hàng', descriptionSections: 'Mô tả chi tiết', brand: 'Thương hiệu' };
  const COLUMNS = { products: ['name', 'price', 'categoryId', 'isFeatured'], categories: ['name', 'slug', 'description'], banners: ['title', 'order', 'isActive', 'link'], reviews: ['productId', 'author', 'rating', 'comment'], orders: ['total', 'status', 'createdAt', 'items'] };
  const TYPES = { string: 'Chuỗi · string', number: 'Số · number', integer: 'Số nguyên · integer', boolean: 'Đúng / sai · boolean', array: 'Mảng · array', object: 'Đối tượng · object', datetime: 'Ngày giờ · datetime' };
  const $ = (id) => document.getElementById(id);
  const own = (object, key) => Object.hasOwn(object, key);
  const label = (name) => own(LABELS, name) ? LABELS[name] : name;
  const initial = new URL(location.href);
  const state = {
    resources: Object.entries(INFO).map(([name, info]) => ({ name, label: info.label, count: null })),
    resource: own(INFO, initial.searchParams.get('resource')) ? initial.searchParams.get('resource') : 'products',
    tab: initial.searchParams.get('tab') === 'schema' ? 'schema' : 'records',
    records: [], schema: null, fields: [], dirty: false, savingSchema: false,
    search: '', sort: 'id:asc', page: 1, size: 10, loading: true, failed: false,
    sequence: 0, controller: null, record: null
  };
  let fieldKey = 0, confirming = false;

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
  }
  function icon(name) {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    svg.setAttribute('class', 'icon'); svg.setAttribute('aria-hidden', 'true');
    use.setAttribute('href', '#i-' + name); svg.append(use); return svg;
  }
  function toast(text, error = false) {
    const node = el('div', 'toast' + (error ? ' error' : ''));
    node.append(icon(error ? 'alert' : 'check'), el('span', '', text));
    const region = $('toast-region'); region.append(node);
    const limit = matchMedia('(max-width:700px)').matches ? 2 : 3;
    while (region.children.length > limit) region.firstElementChild.remove();
    setTimeout(() => node.remove(), error ? 8000 : 4500);
  }
  function showError(node, error, message) {
    node.replaceChildren(el('p', '', message || error.message || 'Không thể hoàn tất thao tác.'));
    const details = Array.isArray(error.details) ? error.details : [];
    if (details.length) {
      const list = el('ul');
      details.forEach((detail) => list.append(el('li', '', typeof detail === 'string' ? detail : JSON.stringify(detail))));
      node.append(list);
    }
    node.hidden = false;
  }
  async function request(url, options = {}) {
    if (/^\/(?:products|categories|banners|reviews|orders)(?:\/|$|\?)/.test(url)) url = '/admin-api/data' + url;
    const config = { ...options, headers: { Accept: 'application/json', ...options.headers } };
    if (options.body !== undefined) {
      config.headers['Content-Type'] = 'application/json'; config.body = JSON.stringify(options.body);
    }
    const response = await fetch(url, config); const text = await response.text();
    let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
    if (!response.ok) {
      const error = new Error(typeof data?.error === 'string' ? data.error : 'Yêu cầu thất bại (' + response.status + ').');
      error.status = response.status; error.details = data?.details || []; throw error;
    }
    return data;
  }
  function connection(online) {
    $('connection-status').classList.toggle('offline', !online);
    $('connection-status').lastElementChild.textContent = online ? 'API đang hoạt động' : 'Chưa kết nối API';
  }
  function modalBody() { document.body.classList.toggle('modal-open', Boolean(document.querySelector('dialog[open]'))); }
  function confirmAction(title, description, accept = 'Xác nhận', danger = true) {
    if (confirming) return Promise.resolve(false);
    confirming = true;
    $('confirm-title').textContent = title; $('confirm-description').textContent = description;
    $('confirm-accept').textContent = accept;
    $('confirm-accept').className = 'button ' + (danger ? 'button-danger' : 'button-primary');
    const dialog = $('confirm-dialog'); dialog.returnValue = 'cancel';
    return new Promise((resolve) => {
      dialog.addEventListener('close', () => { confirming = false; modalBody(); resolve(dialog.returnValue === 'confirm'); }, { once: true });
      dialog.showModal(); modalBody();
    });
  }
  function updateURL() {
    const url = new URL(location.href);
    url.searchParams.set('resource', state.resource); url.searchParams.set('tab', state.tab);
    history.replaceState(null, '', url);
  }
  function sidebar() {
    const nodes = document.createDocumentFragment();
    for (const resource of state.resources) {
      const button = el('button', 'resource-button' + (resource.name === state.resource ? ' active' : ''));
      button.type = 'button'; button.dataset.resource = resource.name; button.disabled = state.savingSchema;
      if (resource.name === state.resource) button.setAttribute('aria-current', 'page');
      button.append(icon(INFO[resource.name]?.icon || 'database'), el('span', 'resource-label', resource.label), el('span', 'resource-count', resource.count ?? '—'));
      button.addEventListener('click', () => selectResource(resource.name)); nodes.append(button);
    }
    $('resources-list').replaceChildren(nodes); $('sidebar-total').textContent = state.resources.length;
  }
  function header() {
    $('resource-title').textContent = INFO[state.resource].label;
    $('resource-description').textContent = INFO[state.resource].description;
    $('endpoint-text').textContent = location.origin + '/' + state.resource;
    $('endpoint-text').title = $('endpoint-text').textContent;
    $('resource-count').textContent = state.loading ? '—' : state.records.length.toLocaleString('vi-VN');
    $('schema-count').textContent = state.schema ? state.schema.fields.length : '—';
    $('add-record').disabled = state.loading || state.failed || state.savingSchema || !state.schema;
    $('export-records').disabled = state.loading || state.failed;
    $('refresh-records').disabled = state.loading || state.savingSchema;
    $('search-input').disabled = state.loading || state.failed;
    $('sort-select').disabled = state.loading || state.failed;
  }
  function tab(name) {
    state.tab = name;
    for (const value of ['records', 'schema']) {
      const selected = name === value; const button = $('tab-' + value);
      button.classList.toggle('active', selected); button.setAttribute('aria-selected', selected);
      button.tabIndex = selected ? 0 : -1; $(value + '-panel').hidden = !selected;
    }
    updateURL();
  }
  async function resourceCounts() {
    const result = await request('/admin-api/resources');
    if (!Array.isArray(result?.resources)) throw new Error('Danh sách tài nguyên không hợp lệ.');
    state.resources = result.resources; sidebar(); connection(true);
  }
  function fieldDraft(fields) {
    return fields.map((field) => ({ ...structuredClone(field), key: ++fieldKey, original: field.name, rawDefault: own(field, 'default') ? JSON.stringify(field.default) : '' }));
  }
  async function selectResource(name) {
    if (state.savingSchema || (name === state.resource && !state.failed)) return;
    if (state.dirty && !await confirmAction('Rời cấu trúc đang sửa?', 'Các thay đổi cấu trúc chưa lưu sẽ bị hủy.', 'Hủy thay đổi', false)) return;
    state.search = ''; $('search-input').value = ''; state.page = 1; state.sort = 'id:asc';
    await load(name);
  }
  async function load(name = state.resource) {
    state.controller?.abort();
    const controller = new AbortController(); state.controller = controller; const sequence = ++state.sequence;
    state.resource = name; state.loading = true; state.failed = false;
    state.records = []; state.schema = null; state.fields = []; state.dirty = false;
    $('main-error').hidden = true; $('schema-error').hidden = true;
    sidebar(); header(); renderSchema(); renderRecords(); updateURL();
    try {
      const [records, schema] = await Promise.all([
        request('/' + name, { signal: controller.signal }),
        request('/admin-api/schema/' + name, { signal: controller.signal })
      ]);
      if (sequence !== state.sequence) return;
      if (!Array.isArray(records) || !Array.isArray(schema?.fields)) throw new Error('Dữ liệu trả về không đúng định dạng.');
      state.records = records; state.schema = schema; state.fields = fieldDraft(schema.fields); state.loading = false;
      const resource = state.resources.find((item) => item.name === name); if (resource) resource.count = records.length;
      connection(true); sidebar(); renderSort(); header(); renderSchema(); renderRecords();
    } catch (error) {
      if (error.name === 'AbortError' || sequence !== state.sequence) return;
      state.loading = false; state.failed = true; connection(false);
      $('main-error').querySelector('[data-error-body]').textContent = 'Không tải được dữ liệu. ' + error.message;
      $('main-error').hidden = false; header(); renderSchema(); renderRecords();
    }
  }
  async function reload() {
    if (state.dirty && !await confirmAction('Nạp lại dữ liệu?', 'Cấu trúc chưa lưu sẽ bị hủy.', 'Nạp lại', false)) return;
    await load(); resourceCounts().catch(() => {});
  }
  async function refreshRecords() {
    const resource = state.resource;
    try {
      const records = await request('/' + resource);
      if (state.resource !== resource) return;
      state.records = records;
      const info = state.resources.find((item) => item.name === resource); if (info) info.count = records.length;
      header(); sidebar(); renderRecords();
    } catch (error) { toast('Đã lưu nhưng chưa nạp lại được danh sách: ' + error.message, true); }
    resourceCounts().catch(() => {});
  }
  function renderSort() {
    const select = $('sort-select'); select.replaceChildren(); const values = [];
    for (const field of state.schema.fields.filter((f) => !['array', 'object', 'boolean'].includes(f.type))) {
      for (const direction of ['asc', 'desc']) {
        const option = el('option', '', label(field.name) + ' · ' + (direction === 'asc' ? 'tăng dần' : 'giảm dần'));
        option.value = field.name + ':' + direction; values.push(option.value); select.append(option);
      }
    }
    if (!values.includes(state.sort)) state.sort = values.includes('id:asc') ? 'id:asc' : values[0] || '';
    select.value = state.sort;
  }
  function normalized(text) { return String(text).toLocaleLowerCase('vi-VN').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd'); }
  function filtered() {
    const search = normalized(state.search.trim());
    const records = state.records.filter((record) => !search || normalized(JSON.stringify(record)).includes(search));
    const [key, order] = state.sort.split(':'); const direction = order === 'desc' ? -1 : 1;
    return records.sort((a, b) => {
      if (a[key] == null) return b[key] == null ? 0 : 1;
      if (b[key] == null) return -1;
      if (typeof a[key] === 'number' && typeof b[key] === 'number') return (a[key] - b[key]) * direction;
      return String(a[key]).localeCompare(String(b[key]), 'vi', { numeric: true, sensitivity: 'base' }) * direction;
    });
  }
  function action(symbol, text, handler, danger = false) {
    const button = el('button', 'icon-button' + (danger ? ' danger' : ''));
    button.type = 'button'; button.title = text; button.setAttribute('aria-label', text);
    button.append(icon(symbol)); button.addEventListener('click', handler); return button;
  }
  function cell(record, name) {
    const node = el('td'); const value = record[name];
    if (value == null) { node.append(el('span', 'cell-null', '—')); return node; }
    if (typeof value === 'boolean') { node.append(el('span', 'data-badge ' + (value ? 'positive' : ''), value ? 'Có' : 'Không')); return node; }
    if (name === 'status') {
      const style = ['confirmed', 'completed', 'shipped'].includes(value) ? 'positive' : value === 'pending' ? 'pending' : value === 'cancelled' ? 'negative' : '';
      node.append(el('span', 'data-badge ' + style, value)); return node;
    }
    const text = typeof value === 'object' ? JSON.stringify(value) : typeof value === 'number' ? value.toLocaleString('vi-VN') : String(value);
    const content = el('span', 'cell-text ' + (name === 'id' ? 'cell-id' : ['name', 'title'].includes(name) ? 'cell-primary' : typeof value === 'object' ? 'cell-json' : ''), text);
    content.title = text; node.append(content); return node;
  }
  function renderRecords() {
    $('records-loading').hidden = !state.loading; $('table-wrap').hidden = true; $('records-empty').hidden = true;
    if (state.loading || state.failed) {
      $('page-summary').textContent = state.loading ? 'Đang tải...' : 'Không thể tải dữ liệu';
      $('page-prev').disabled = true; $('page-next').disabled = true; return;
    }
    const records = filtered(); const pages = Math.max(1, Math.ceil(records.length / state.size));
    state.page = Math.min(Math.max(1, state.page), pages); const start = (state.page - 1) * state.size;
    const page = records.slice(start, start + state.size);
    $('page-summary').textContent = records.length ? (start + 1) + '–' + (start + page.length) + ' trên ' + records.length + ' bản ghi' + (state.search ? ' (tổng ' + state.records.length + ')' : '') : '0 bản ghi';
    $('page-label').textContent = state.page + ' / ' + pages;
    $('page-prev').disabled = state.page <= 1; $('page-next').disabled = state.page >= pages;
    if (!records.length) {
      $('empty-title').textContent = state.search ? 'Không tìm thấy bản ghi' : 'Tài nguyên chưa có dữ liệu';
      $('empty-description').textContent = state.search ? 'Thử tìm bằng một từ khóa khác.' : 'Thêm bản ghi đầu tiên để bắt đầu.';
      $('empty-create').hidden = Boolean(state.search); $('records-empty').hidden = false; return;
    }
    const known = state.schema.fields.map((field) => field.name);
    const columns = ['id', ...new Set([...(COLUMNS[state.resource] || []), ...known].filter((name) => name !== 'id' && known.includes(name)))].slice(0, 5);
    const heading = el('tr'); columns.forEach((name) => heading.append(el('th', '', label(name)))); heading.append(el('th', '', 'Thao tác'));
    $('table-head').replaceChildren(heading); const rows = document.createDocumentFragment();
    for (const record of page) {
      const row = el('tr'); row.dataset.recordId = record.id; columns.forEach((name) => row.append(cell(record, name)));
      const buttons = el('div', 'row-actions'); const suffix = ' #' + record.id;
      buttons.append(action('edit', 'Sửa bản ghi' + suffix, () => openRecord('edit', record)), action('copy', 'Nhân bản bản ghi' + suffix, () => openRecord('clone', record)), action('trash', 'Xóa bản ghi' + suffix, () => deleteRecord(record), true));
      const last = el('td'); last.append(buttons); row.append(last); rows.append(row);
    }
    $('table-body').replaceChildren(rows); $('table-wrap').hidden = false;
  }
  async function createRecord() {
    if (state.loading || state.savingSchema || !state.schema) return;
    const resource = state.resource; $('add-record').disabled = true; $('empty-create').disabled = true;
    try { const record = await request('/admin-api/template/' + resource); if (state.resource === resource) openRecord('create', record); }
    catch (error) { toast('Không tạo được bản ghi: ' + error.message, true); }
    finally { header(); $('empty-create').disabled = false; }
  }
  function openRecord(mode, source) {
    const draft = structuredClone(source); if (mode !== 'edit') delete draft.id;
    state.record = { mode: mode === 'edit' ? 'edit' : 'create', id: mode === 'edit' ? source.id : undefined, draft, editor: 'fields', controls: new Map(), dirty: false, saving: false };
    $('record-title').textContent = mode === 'edit' ? 'Chỉnh sửa bản ghi' : mode === 'clone' ? 'Nhân bản bản ghi' : 'Thêm bản ghi';
    $('record-subtitle').textContent = INFO[state.resource].label + (mode === 'edit' ? ' · ID ' + source.id : ' · ID được tạo tự động');
    $('record-error').hidden = true; renderEditor(); $('record-dialog').showModal(); modalBody();
    setTimeout(() => $('record-fields-panel').querySelector('input:not([readonly]),select,textarea')?.focus(), 0);
  }
  function renderEditor() {
    const record = state.record;
    for (const mode of ['fields', 'json']) {
      const active = mode === record.editor; const button = $('record-' + mode + '-tab');
      button.classList.toggle('active', active); button.setAttribute('aria-selected', active); button.tabIndex = active ? 0 : -1;
      $('record-' + mode + '-panel').hidden = !active;
    }
    if (record.editor === 'json') { $('record-json').value = JSON.stringify(record.draft, null, 2); return; }
    record.controls = new Map(); const fields = document.createDocumentFragment();
    state.schema.fields.forEach((field, index) => {
      if (field.name === 'id' && record.mode === 'create') return;
      const nested = ['array', 'object'].includes(field.type);
      const wrapper = el('div', 'field' + (nested ? ' field-wide' : '')); const caption = el('label', 'field-label', label(field.name));
      caption.htmlFor = 'record-field-' + index;
      if (field.required && field.name !== 'id') caption.append(el('span', 'required-star', '*'));
      caption.append(el('span', 'field-type', field.name + ' · ' + field.type));
      const value = record.draft[field.name]; let control;
      if (field.type === 'boolean') {
        control = el('select', 'field-control');
        for (const [key, text] of [['', 'Không đặt giá trị'], ['true', 'Có · true'], ['false', 'Không · false']]) {
          const option = el('option', '', text); option.value = key; control.append(option);
        }
        control.value = value === undefined ? '' : String(value);
      } else if (nested) {
        control = el('textarea', 'field-control json-field'); control.spellcheck = false; control.rows = 5;
        control.value = value === undefined ? '' : JSON.stringify(value, null, 2);
      } else {
        control = el('input', 'field-control');
        control.type = ['number', 'integer'].includes(field.type) ? 'number' : 'text';
        if (control.type === 'number') control.step = field.type === 'integer' ? '1' : 'any';
        control.value = value == null ? '' : String(value);
        if (field.type === 'datetime') control.placeholder = '2026-11-30T08:00:00.000Z';
        if (field.name === 'id') control.readOnly = true;
      }
      control.id = caption.htmlFor; control.name = field.name; control.setAttribute('aria-required', Boolean(field.required));
      control.addEventListener('input', () => { if (state.record) state.record.dirty = true; });
      wrapper.append(caption, control);
      if (nested) wrapper.append(el('p', 'field-help', 'Nhập ' + (field.type === 'array' ? 'mảng' : 'đối tượng') + ' JSON hợp lệ.'));
      if (field.type === 'datetime') wrapper.append(el('p', 'field-help', 'Ngày giờ theo định dạng ISO 8601.'));
      record.controls.set(field.name, { field, control }); fields.append(wrapper);
    });
    $('record-fields-panel').replaceChildren(fields);
  }
  function readDraft() {
    const record = state.record; let draft;
    if (record.editor === 'json') {
      try { draft = JSON.parse($('record-json').value); } catch { throw new Error('JSON chưa hợp lệ. Kiểm tra dấu ngoặc, dấu phẩy và dấu nháy kép.'); }
    } else {
      draft = structuredClone(record.draft);
      for (const [name, { field, control }] of record.controls) {
        if (name === 'id') continue;
        const raw = control.value;
        if (!raw.trim() && (field.type !== 'string' || (!field.required && (!own(record.draft, name) || name === 'mobileImage')))) { delete draft[name]; continue; }
        if (field.type === 'boolean') draft[name] = raw === 'true';
        else if (['number', 'integer'].includes(field.type)) {
          const number = Number(raw);
          if (!Number.isFinite(number) || (field.type === 'integer' && !Number.isSafeInteger(number))) throw new Error(name + ': nhập số hợp lệ.');
          draft[name] = number;
        } else if (['array', 'object'].includes(field.type)) {
          try { draft[name] = JSON.parse(raw); } catch { throw new Error(name + ': JSON chưa hợp lệ.'); }
          if (field.type === 'array' ? !Array.isArray(draft[name]) : !draft[name] || typeof draft[name] !== 'object' || Array.isArray(draft[name])) throw new Error(name + ': cần ' + field.type + ' hợp lệ.');
        } else draft[name] = raw;
      }
    }
    if (!draft || typeof draft !== 'object' || Array.isArray(draft)) throw new Error('Bản ghi phải là một đối tượng JSON.');
    if (record.mode === 'edit' && draft.id !== record.id) throw new Error('Không thể thay đổi ID của bản ghi.');
    if (record.mode === 'create' && own(draft, 'id')) throw new Error('Xóa trường id khi tạo bản ghi. API sẽ tự tạo ID.');
    return draft;
  }
  function editorTab(mode) {
    if (!state.record || state.record.saving || state.record.editor === mode) return;
    try { state.record.draft = readDraft(); state.record.editor = mode; $('record-error').hidden = true; renderEditor(); }
    catch (error) { showError($('record-error'), error); }
  }
  async function closeRecord() {
    if (!state.record || state.record.saving) return;
    if (state.record.dirty && !await confirmAction('Hủy thay đổi bản ghi?', 'Nội dung đang sửa chưa được lưu vào API.', 'Hủy thay đổi', false)) return;
    state.record = null; $('record-dialog').close(); modalBody();
  }
  function recordSaving(saving) {
    state.record.saving = saving; $('record-submit').disabled = saving;
    $('record-submit').lastElementChild.textContent = saving ? 'Đang lưu...' : 'Lưu bản ghi';
    $('record-dialog').querySelectorAll('button,input,select,textarea').forEach((control) => { control.disabled = saving; });
  }
  async function saveRecord(event) {
    event.preventDefault(); if (!state.record || state.record.saving) return;
    let draft; try { draft = readDraft(); } catch (error) { showError($('record-error'), error); return; }
    const editing = state.record.mode === 'edit', id = state.record.id;
    recordSaving(true); $('record-error').hidden = true;
    try {
      await request('/' + state.resource + (editing ? '/' + id : ''), { method: editing ? 'PUT' : 'POST', body: draft });
      recordSaving(false); state.record = null; $('record-dialog').close(); modalBody(); toast(editing ? 'Đã lưu thay đổi bản ghi.' : 'Đã thêm bản ghi mới.');
      await refreshRecords();
    } catch (error) { recordSaving(false); showError($('record-error'), error); }
  }
  async function deleteRecord(record) {
    if (!await confirmAction('Xóa bản ghi?', 'Bản ghi ID ' + record.id + ' sẽ bị xóa khỏi ' + INFO[state.resource].label.toLowerCase() + '. Thao tác này không thể hoàn tác.', 'Xóa bản ghi')) return;
    try { await request('/' + state.resource + '/' + record.id, { method: 'DELETE' }); toast('Đã xóa bản ghi ID ' + record.id + '.'); await refreshRecords(); }
    catch (error) { toast('Không thể xóa: ' + error.message, true); }
  }
  function dirtySchema() { state.dirty = true; schemaStatus(); }
  function schemaStatus() {
    $('schema-dirty').classList.toggle('dirty', state.dirty);
    $('schema-dirty').textContent = state.savingSchema ? 'Đang lưu cấu trúc...' : state.dirty ? 'Có thay đổi chưa lưu' : 'Cấu trúc đã được lưu';
    $('schema-save').disabled = !state.dirty || state.savingSchema || state.loading || state.failed;
    $('schema-save').lastElementChild.textContent = state.savingSchema ? 'Đang lưu...' : 'Lưu cấu trúc';
    $('schema-discard').disabled = !state.dirty || state.savingSchema;
    $('schema-add').disabled = !state.schema || state.savingSchema || state.loading || state.failed;
  }
  function renderSchema() {
    const rows = document.createDocumentFragment();
    for (const field of state.fields) {
      const disabled = field.locked || state.savingSchema;
      const row = el('tr'); row.dataset.field = field.name;
      const nameCell = el('td'), wrap = el('div', 'schema-name-wrap'), name = el('input', 'schema-name');
      name.type = 'text'; name.value = field.name; name.disabled = disabled; name.spellcheck = false;
      name.dataset.fieldKey = field.key; name.setAttribute('aria-label', 'Tên trường ' + field.name);
      name.addEventListener('input', () => { field.name = name.value; dirtySchema(); }); wrap.append(name);
      if (field.locked) { const badge = el('span', 'locked-badge'); badge.append(icon('lock'), el('span', '', 'Gốc')); wrap.append(badge); }
      nameCell.append(wrap);
      const typeCell = el('td'), type = el('select', 'schema-type'); type.disabled = disabled; type.setAttribute('aria-label', 'Kiểu dữ liệu ' + field.name);
      for (const [key, text] of Object.entries(TYPES)) { const option = el('option', '', text); option.value = key; type.append(option); }
      type.value = field.type; type.addEventListener('change', () => { field.type = type.value; dirtySchema(); }); typeCell.append(type);
      const requiredCell = el('td', 'center'), required = el('input', 'schema-checkbox');
      required.type = 'checkbox'; required.checked = field.required; required.disabled = disabled; required.setAttribute('aria-label', 'Bắt buộc trường ' + field.name);
      required.addEventListener('change', () => { field.required = required.checked; dirtySchema(); }); requiredCell.append(required);
      const defaultCell = el('td'), value = el('input', 'schema-default');
      value.value = field.rawDefault; value.disabled = disabled; value.spellcheck = false;
      value.placeholder = field.locked ? 'Không đặt' : '"Ví dụ", 0, false, []'; value.setAttribute('aria-label', 'Mặc định JSON ' + field.name);
      value.addEventListener('input', () => { field.rawDefault = value.value; dirtySchema(); }); defaultCell.append(value);
      const actions = el('td');
      if (!field.locked) {
        const remove = action('trash', 'Xóa trường ' + field.name, async () => {
          if (state.savingSchema) return;
          if (field.original && !await confirmAction('Xóa trường dữ liệu?', 'Khi lưu cấu trúc, trường "' + field.original + '" và giá trị của nó sẽ bị xóa khỏi tất cả bản ghi. Có thể hủy thay đổi trước khi lưu.', 'Đánh dấu xóa')) return;
          state.fields = state.fields.filter((item) => item.key !== field.key); dirtySchema(); renderSchema();
        }, true);
        remove.disabled = state.savingSchema; actions.append(remove);
      }
      row.append(nameCell, typeCell, requiredCell, defaultCell, actions); rows.append(row);
    }
    $('schema-body').replaceChildren(rows); schemaStatus();
  }
  function addField() {
    const names = new Set(state.fields.map((field) => field.name)); let name = 'newField', index = 2;
    while (names.has(name)) name = 'newField' + index++;
    state.fields.push({ name, type: 'string', required: false, locked: false, key: ++fieldKey, original: null, rawDefault: '' });
    dirtySchema(); renderSchema(); const control = $('schema-body').querySelector('tr:last-child .schema-name'); control.focus(); control.select();
  }
  function collectFields() {
    const seen = new Set();
    return state.fields.map((field) => {
      const name = field.name.trim();
      if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(name) || ['constructor', 'prototype', '__proto__'].includes(name)) throw new Error('Tên trường "' + name + '" chưa hợp lệ. Dùng camelCase, bắt đầu bằng chữ thường, tối đa 64 ký tự.');
      if (seen.has(name)) throw new Error('Trùng tên trường "' + name + '".'); seen.add(name);
      const result = { name, type: field.type, required: Boolean(field.required) };
      if (field.rawDefault.trim()) {
        try { result.default = JSON.parse(field.rawDefault); } catch { throw new Error('Mặc định của "' + name + '" phải là JSON hợp lệ. Chuỗi cần có dấu nháy kép.'); }
      }
      if (!field.locked && field.original && field.original !== name) result.previousName = field.original;
      return result;
    });
  }
  async function saveSchema() {
    if (!state.schema || state.savingSchema || !state.dirty) return;
    let fields; try { fields = collectFields(); } catch (error) { showError($('schema-error'), error); return; }
    state.savingSchema = true; $('schema-error').hidden = true; renderSchema(); sidebar(); header();
    try {
      await request('/admin-api/schema/' + state.resource, { method: 'PUT', body: { fields, revision: state.schema.revision } });
      state.dirty = false; toast('Đã lưu cấu trúc và cập nhật dữ liệu bản ghi.'); await load(); resourceCounts().catch(() => {});
    } catch (error) { showError($('schema-error'), error, error.status === 409 ? 'Cấu trúc đã được thay đổi ở nơi khác. Nạp lại dữ liệu rồi thử lại.' : undefined); }
    finally { state.savingSchema = false; renderSchema(); sidebar(); header(); }
  }
  function exportRecords() {
    const url = URL.createObjectURL(new Blob([JSON.stringify(state.records, null, 2) + '\n'], { type: 'application/json;charset=utf-8' }));
    const link = el('a'); link.href = url; link.download = state.resource + '.json'; document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); toast('Đã xuất ' + state.records.length + ' bản ghi.');
  }
  async function copyEndpoint() {
    const text = location.origin + '/' + state.resource;
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
      else { const input = el('textarea'); input.value = text; input.style.position = 'fixed'; input.style.opacity = '0'; document.body.append(input); input.select(); const copied = document.execCommand('copy'); input.remove(); if (!copied) throw new Error(); }
      toast('Đã sao chép endpoint.');
    } catch { toast('Có thể chọn địa chỉ endpoint để sao chép thủ công.', true); }
  }

  $('add-record').addEventListener('click', createRecord); $('empty-create').addEventListener('click', createRecord);
  $('copy-endpoint').addEventListener('click', copyEndpoint); $('export-records').addEventListener('click', exportRecords);
  $('refresh-records').addEventListener('click', reload); $('retry-load').addEventListener('click', reload);
  $('tab-records').addEventListener('click', () => tab('records')); $('tab-schema').addEventListener('click', () => tab('schema'));
  $('search-input').addEventListener('input', (event) => { state.search = event.target.value; state.page = 1; renderRecords(); });
  $('sort-select').addEventListener('change', (event) => { state.sort = event.target.value; state.page = 1; renderRecords(); });
  $('page-size').addEventListener('change', (event) => { state.size = Number(event.target.value); state.page = 1; renderRecords(); });
  $('page-prev').addEventListener('click', () => { state.page--; renderRecords(); }); $('page-next').addEventListener('click', () => { state.page++; renderRecords(); });
  $('schema-add').addEventListener('click', addField); $('schema-save').addEventListener('click', saveSchema);
  $('schema-discard').addEventListener('click', () => { state.fields = fieldDraft(state.schema.fields); state.dirty = false; $('schema-error').hidden = true; renderSchema(); });
  $('record-fields-tab').addEventListener('click', () => editorTab('fields')); $('record-json-tab').addEventListener('click', () => editorTab('json'));
  $('record-json').addEventListener('input', () => { if (state.record) state.record.dirty = true; });
  $('record-form').addEventListener('submit', saveRecord);
  document.querySelectorAll('[data-close-record]').forEach((button) => button.addEventListener('click', closeRecord));
  $('record-dialog').addEventListener('cancel', (event) => { event.preventDefault(); closeRecord(); });
  $('record-json').addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return; event.preventDefault();
    const control = event.currentTarget; control.setRangeText('  ', control.selectionStart, control.selectionEnd, 'end');
    if (state.record) state.record.dirty = true;
  });
  function tabKeys(ids, activate) {
    ids.forEach((id, index) => $(id).addEventListener('keydown', (event) => {
      const next = ['ArrowRight', 'ArrowLeft'].includes(event.key) ? ids[(index + 1) % ids.length] : event.key === 'Home' ? ids[0] : event.key === 'End' ? ids[ids.length - 1] : null;
      if (!next) return; event.preventDefault(); activate(next); $(next).focus();
    }));
  }
  tabKeys(['tab-records', 'tab-schema'], (id) => tab(id === 'tab-records' ? 'records' : 'schema'));
  tabKeys(['record-fields-tab', 'record-json-tab'], (id) => editorTab(id === 'record-fields-tab' ? 'fields' : 'json'));
  document.addEventListener('keydown', (event) => {
    const editing = event.target instanceof HTMLElement && (event.target.matches('input,textarea,select') || event.target.isContentEditable);
    if (event.key === '/' && !editing && !document.querySelector('dialog[open]')) { event.preventDefault(); tab('records'); $('search-input').focus(); }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && $('record-dialog').open && !$('confirm-dialog').open) { event.preventDefault(); $('record-form').requestSubmit(); }
  });
  window.addEventListener('beforeunload', (event) => {
    if (!state.dirty && !state.record?.dirty) return; event.preventDefault(); event.returnValue = '';
  });
  async function bootstrap() {
    sidebar(); header(); tab(state.tab);
    try { await resourceCounts(); } catch (error) { connection(false); toast('Chưa tải được danh sách tài nguyên: ' + error.message, true); }
    await load();
  }
  bootstrap();
})();
