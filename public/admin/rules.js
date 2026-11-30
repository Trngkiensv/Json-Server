'use strict';

(() => {
  const sources = [
    ['body', 'Body', 'user.name'], ['query', 'Query String', 'name'],
    ['params', 'URL parameter', 'id'], ['header', 'Header', 'x-api-key'],
    ['jsonpath', 'JSON path', '$.user.name'], ['xml', 'XML tag', 'name'],
    ['xpath', 'XPath', '/request/user/name'],
  ];
  const comparators = [
    ['Text', [['equal', 'Equal'], ['notEqual', 'Distinct'], ['includes', 'Includes'], ['contains', 'Contains'],
      ['notContains', 'Does not contain'], ['startsWith', 'Starts with'], ['endsWith', 'Ends with'], ['regex', 'Matches regex']]],
    ['Number', [['gt', 'Greater than'], ['gte', 'Greater than or equal'], ['lt', 'Less than'], ['lte', 'Less than or equal']]],
    ['Presence', [['exists', 'Exists'], ['notExists', 'Does not exist']]],
  ];
  const comparatorLabels = Object.fromEntries(comparators.flatMap(([, entries]) => entries));
  const $ = (id) => document.getElementById(id);
  const node = (tag, className, text) => {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (text !== undefined) item.textContent = text;
    return item;
  };
  const button = (text, className, action) => {
    const item = node('button', className, text);
    item.type = 'button';
    if (action) item.dataset.action = action;
    return item;
  };
  const isGroup = (item) => Array.isArray(item.conditions);
  const freshCondition = () => ({ source: 'body', property: '', comparator: 'equal', value: '' });
  const freshGroup = () => ({ operator: 'AND', conditions: [freshCondition()] });
  const leafCount = (group) => group.conditions.reduce((count, item) => count + (isGroup(item) ? leafCount(item) : 1), 0);
  const noValue = (condition) => ['exists', 'notExists'].includes(condition.comparator);

  function makeDialog() {
    const dialog = node('dialog', 'rule-dialog'); dialog.id = 'rule-dialog';
    dialog.setAttribute('aria-labelledby', 'rule-dialog-title');
    const form = node('form', 'rule-form'); form.id = 'rule-form'; form.noValidate = true;
    const heading = node('div', 'rule-dialog-heading');
    const title = node('h2', '', 'Create new rule'); title.id = 'rule-dialog-title';
    const close = button('×', 'rule-close', 'close-rule'); close.setAttribute('aria-label', 'Đóng trình tạo rule');
    heading.append(title, close);
    const intro = node('p', 'rule-intro', 'Mô tả request sẽ nhận response này. Mỗi điều kiện kiểm tra một phần của request gửi đến.');
    const nameLabel = node('label', 'rule-name-label', 'Tên rule');
    const name = node('input'); name.id = 'rule-name'; name.maxLength = 100; name.placeholder = 'Ví dụ: Khách hàng VIP';
    nameLabel.append(name);
    const editor = node('div', 'rule-tree'); editor.id = 'rule-tree';
    const preview = node('div', 'rule-preview-box');
    preview.append(node('p', '', 'Response này được trả về khi'));
    const description = node('div', 'rule-preview'); description.id = 'rule-preview';
    preview.append(description);
    const error = node('p', 'rule-error'); error.id = 'rule-error'; error.setAttribute('role', 'alert'); error.hidden = true;
    const footer = node('div', 'rule-dialog-footer');
    footer.append(node('span', 'rule-limit', 'Tối đa 50 điều kiện · 4 cấp nhóm'));
    const actions = node('div', 'dialog-actions');
    const cancel = button('Hủy', 'secondary-button'); cancel.id = 'rule-cancel';
    const save = node('button', 'primary-button', 'Tạo rule'); save.id = 'rule-save'; save.type = 'submit';
    actions.append(cancel, save); footer.append(actions);
    form.append(heading, intro, nameLabel, editor, preview, error, footer); dialog.append(form); document.body.append(dialog);
    return dialog;
  }

  window.ResponseRuleBuilder = function ResponseRuleBuilder(options) {
    const dialog = makeDialog();
    let draft = null, editingId = null, owner = null, generation = 0, busyControls = null;
    const endpoint = () => options.getEndpoint();
    const response = () => options.getResponse();
    const defaultSelected = () => response()?.id === endpoint()?.defaultResponseId;
    const editable = () => endpoint()?.mode === 'mock' && !defaultSelected();
    const showError = (message = '') => { $('rule-error').textContent = message; $('rule-error').hidden = !message; };
    function restoreControls() {
      if (!busyControls) return;
      for (const [control, disabled] of busyControls) control.disabled = disabled;
      busyControls = null;
    }
    function freezeControls() {
      restoreControls();
      busyControls = [...dialog.querySelectorAll('input,select,textarea,button')]
        .filter((control) => control.id !== 'rule-cancel' && control.dataset.action !== 'close-rule')
        .map((control) => [control, control.disabled]);
      for (const [control] of busyControls) control.disabled = true;
    }
    function updatePreview() {
      if (!draft) return;
      const preview = $('rule-preview'); preview.replaceChildren();
      function describe(group, container) {
        group.conditions.forEach((item, index) => {
          if (index) container.append(node('span', 'preview-operator', group.operator));
          if (isGroup(item)) {
            const nested = node('span', 'preview-group'); nested.append(document.createTextNode('('));
            describe(item, nested); nested.append(document.createTextNode(')')); container.append(nested);
          } else {
            const line = node('span', 'preview-condition');
            const source = sources.find(([key]) => key === item.source)?.[1] || item.source;
            line.append(node('span', '', 'From '), node('code', '', source), document.createTextNode(' '), node('code', '', item.property || '…'));
            line.append(document.createTextNode(' ' + (comparatorLabels[item.comparator] || item.comparator).toLowerCase()));
            if (!noValue(item)) line.append(document.createTextNode(' '), node('code', '', item.value || '…'));
            container.append(line);
          }
        });
      }
      describe(draft.conditions, preview);
    }
    function renderTree() {
      const tree = $('rule-tree'); tree.replaceChildren();
      function groupView(group, depth, remove) {
        const section = node('section', 'rule-group'); section.dataset.depth = depth;
        section.setAttribute('aria-label', 'Nhóm điều kiện cấp ' + depth);
        const match = node('div', 'rule-match');
        match.append(node('span', 'rule-match-label', 'Match'));
        const segmented = node('div', 'rule-segmented'); segmented.setAttribute('role', 'group'); segmented.setAttribute('aria-label', 'Cách kết hợp điều kiện');
        for (const operator of ['AND', 'OR']) {
          const choice = button(operator, operator === group.operator ? 'active' : '');
          choice.dataset.operator = operator; choice.setAttribute('aria-pressed', String(operator === group.operator));
          choice.addEventListener('click', () => { group.operator = operator; renderTree(); updatePreview(); });
          segmented.append(choice);
        }
        match.append(segmented, node('span', 'rule-match-description', group.operator === 'AND' ? 'Tất cả điều kiện phải khớp' : 'Chỉ cần một điều kiện khớp'));
        if (remove) {
          const removeGroup = button('×', 'rule-remove-group', 'remove-group'); removeGroup.title = 'Xóa nhóm'; removeGroup.setAttribute('aria-label', 'Xóa nhóm điều kiện');
          removeGroup.addEventListener('click', remove); match.append(removeGroup);
        }
        section.append(match);
        const children = node('div', 'rule-group-children');
        group.conditions.forEach((condition, index) => {
          const removeChild = () => { group.conditions.splice(index, 1); renderTree(); updatePreview(); };
          if (isGroup(condition)) { children.append(groupView(condition, depth + 1, group.conditions.length > 1 ? removeChild : null)); return; }
          const row = node('div', 'rule-condition');
          const sourceLabel = node('label', '', 'Source');
          const source = node('select', 'rule-source'); source.setAttribute('aria-label', 'Source');
          for (const [value, text] of sources) { const item = node('option', '', text); item.value = value; source.append(item); }
          source.value = condition.source; sourceLabel.append(source);
          const propertyLabel = node('label', '', 'Property');
          const property = node('input', 'rule-property'); property.value = condition.property; property.maxLength = 300;
          property.placeholder = sources.find(([key]) => key === condition.source)?.[2] || 'user.name'; property.setAttribute('aria-label', 'Property');
          propertyLabel.append(property);
          const comparatorLabel = node('label', '', 'Comparator');
          const comparator = node('select', 'rule-comparator'); comparator.setAttribute('aria-label', 'Comparator');
          for (const [label, entries] of comparators) {
            const optgroup = node('optgroup'); optgroup.label = label;
            for (const [value, text] of entries) { const item = node('option', '', text); item.value = value; optgroup.append(item); }
            comparator.append(optgroup);
          }
          comparator.value = condition.comparator; comparatorLabel.append(comparator);
          const valueLabel = node('label', '', 'Value');
          const value = node('input', 'rule-value'); value.value = condition.value; value.maxLength = 1000; value.placeholder = 'Michael Scott'; value.disabled = noValue(condition); value.setAttribute('aria-label', 'Value'); valueLabel.append(value);
          const removeCondition = button('×', 'rule-remove-condition', 'remove-condition'); removeCondition.title = 'Xóa điều kiện'; removeCondition.setAttribute('aria-label', 'Xóa điều kiện'); removeCondition.disabled = group.conditions.length < 2;
          removeCondition.addEventListener('click', removeChild);
          source.addEventListener('change', () => { condition.source = source.value; property.placeholder = sources.find(([key]) => key === source.value)[2]; updatePreview(); });
          property.addEventListener('input', () => { condition.property = property.value; updatePreview(); });
          comparator.addEventListener('change', () => { condition.comparator = comparator.value; value.disabled = noValue(condition); updatePreview(); });
          value.addEventListener('input', () => { condition.value = value.value; updatePreview(); });
          row.append(sourceLabel, propertyLabel, comparatorLabel, valueLabel, removeCondition); children.append(row);
        });
        const actions = node('div', 'rule-group-actions');
        const addCondition = button('+  Add condition', 'secondary-button', 'add-condition');
        addCondition.disabled = leafCount(draft.conditions) >= 50;
        addCondition.addEventListener('click', () => { group.conditions.push(freshCondition()); renderTree(); updatePreview(); });
        const addGroup = button('+  Add group', 'secondary-button', 'add-group');
        addGroup.disabled = depth >= 4 || leafCount(draft.conditions) >= 50; addGroup.title = depth >= 4 ? 'Tối đa 4 cấp nhóm' : 'Thêm nhóm điều kiện';
        addGroup.addEventListener('click', () => { group.conditions.push(freshGroup()); renderTree(); updatePreview(); });
        actions.append(addCondition, addGroup); children.append(actions); section.append(children);
        return section;
      }
      tree.append(groupView(draft.conditions, 1, null));
    }
    function open(rule = null) {
      if (!editable() || !options.prepare()) return;
      if (!rule && (response().rules || []).length >= 10) return;
      generation++;
      restoreControls();
      editingId = rule?.id || null;
      owner = { endpointId: endpoint().id, responseId: response().id };
      draft = rule ? structuredClone(rule) : { id: crypto.randomUUID(), name: '', enabled: true, conditions: freshGroup() };
      $('rule-name').value = draft.name;
      $('rule-dialog-title').textContent = rule ? 'Edit response rule' : 'Create new rule';
      $('rule-save').textContent = rule ? 'Lưu rule' : 'Tạo rule';
      showError(); renderTree(); updatePreview(); dialog.showModal();
      $('rule-name').focus();
    }
    function validate(group, depth = 1) {
      if (depth > 4 || !group.conditions.length) throw new Error('Nhóm phải có ít nhất một điều kiện, tối đa 4 cấp.');
      for (const condition of group.conditions) {
        if (isGroup(condition)) { validate(condition, depth + 1); continue; }
        condition.property = condition.property.trim();
        if (!condition.property) throw new Error('Nhập Property cho mỗi điều kiện.');
        if (condition.source === 'header' && !/^[!#$%&'*+\-.^_|\x60~0-9A-Za-z]+$/.test(condition.property)) throw new Error('Tên Header không hợp lệ.');
        if (['gt', 'gte', 'lt', 'lte'].includes(condition.comparator) && (!condition.value.trim() || !Number.isFinite(Number(condition.value)))) throw new Error('Comparator dạng Number cần Value là số hợp lệ.');
        if (condition.comparator === 'regex') {
          if (condition.value.length > 300) throw new Error('Regex tối đa 300 ký tự.');
        }
      }
    }
    $('rule-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      if ($('rule-save').disabled) return;
      const submittedGeneration = generation;
      const currentSubmission = () => submittedGeneration === generation && dialog.open;
      freezeControls();
      try {
        if (!draft || owner.endpointId !== endpoint()?.id || owner.responseId !== response()?.id || !editable()) throw new Error('Response đã thay đổi. Hãy mở lại trình tạo rule.');
        draft.name = $('rule-name').value.trim();
        if (!draft.name) throw new Error('Nhập tên rule để dễ nhận biết.');
        validate(draft.conditions);
        if (leafCount(draft.conditions) > 50) throw new Error('Mỗi rule tối đa 50 điều kiện.');
        const rules = structuredClone(response().rules || []);
        const index = rules.findIndex((item) => item.id === editingId);
        if (index < 0) rules.push(structuredClone(draft)); else rules[index] = structuredClone(draft);
        if (rules.length > 10) throw new Error('Mỗi response tối đa 10 rule.');
        await options.validate(rules);
        if (!currentSubmission() || !draft || owner?.endpointId !== endpoint()?.id || owner?.responseId !== response()?.id) return;
        if (options.update(rules)) { dialog.close(); render(); }
      } catch (cause) { if (currentSubmission()) showError(cause.message); }
      finally { if (submittedGeneration === generation) restoreControls(); }
    });
    $('rule-cancel').addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-action="close-rule"]').addEventListener('click', () => dialog.close());
    dialog.addEventListener('close', () => {
      // A queued close event from an older dialog must not reset a reopened draft.
      if (dialog.open) return;
      generation++;
      restoreControls();
      draft = null; editingId = null; owner = null;
    });
    $('new-rule').addEventListener('click', () => open());
    function render() {
      const current = response(), target = endpoint(), rules = current?.rules || [];
      $('rules-count').textContent = rules.length;
      $('new-rule').disabled = !editable() || rules.length >= 10;
      $('rules-notice').textContent = target?.mode === 'live'
        ? 'Bật Mock response để đặt điều kiện trả response.'
        : defaultSelected()
          ? 'Đây là response mặc định, luôn được dùng khi không có rule khớp. Thêm hoặc chọn response khác để tạo rule.'
          : 'Các rule trong response này kết hợp theo OR. Mỗi rule có thể có điều kiện và nhóm AND / OR.';
      const list = $('rules-list'); list.replaceChildren();
      for (const rule of rules) {
        const card = node('article', 'rule-card' + (rule.enabled ? '' : ' is-disabled')); card.dataset.ruleId = rule.id;
        const header = node('div', 'rule-card-heading');
        const title = node('div', 'rule-card-title'); title.append(node('span', 'rule-state-dot'), node('strong', '', rule.name));
        const actions = node('div', 'rule-card-actions');
        const toggle = button(rule.enabled ? 'Đang bật' : 'Đang tắt', 'rule-toggle', 'toggle-rule'); toggle.disabled = !editable(); toggle.setAttribute('aria-pressed', String(rule.enabled));
        toggle.addEventListener('click', () => {
          const next = structuredClone(response().rules || []); next.find((item) => item.id === rule.id).enabled = !rule.enabled;
          if (options.update(next)) render();
        });
        const edit = button('Sửa', 'small-button', 'edit-rule'); edit.disabled = !editable(); edit.addEventListener('click', () => open(rule));
        const remove = button('Xóa', 'small-button danger-text', 'delete-rule'); remove.disabled = !editable();
        remove.addEventListener('click', async () => {
          if (!await options.confirm('Xóa rule?', 'Rule "' + rule.name + '" sẽ bị xóa khỏi response này.')) return;
          if (options.update((response().rules || []).filter((item) => item.id !== rule.id))) render();
        });
        actions.append(toggle, edit, remove); header.append(title, actions);
        const summary = node('div', 'rule-card-summary');
        function describe(group) {
          return group.conditions.map((condition) => isGroup(condition)
            ? '(' + describe(condition) + ')'
            : (sources.find(([key]) => key === condition.source)?.[1] || condition.source) + ' · ' + condition.property + ' ' + comparatorLabels[condition.comparator].toLowerCase() + (noValue(condition) ? '' : ' "' + condition.value + '"')).join(' ' + group.operator + ' ');
        }
        summary.textContent = describe(rule.conditions);
        card.append(header, summary); list.append(card);
      }
      if (!rules.length) {
        const empty = node('div', 'rules-empty');
        empty.append(node('span', 'rules-empty-icon', '⑂'), node('strong', '', 'Chưa có rule nào'), node('p', '', defaultSelected() ? 'Response mặc định là kết quả dự phòng của endpoint.' : 'Tạo rule đầu tiên để chọn response này theo request.'));
        list.append(empty);
      }
    }
    return { render };
  };
})();
