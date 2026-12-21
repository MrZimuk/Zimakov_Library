const ROLE_TABS = {
  librarian: ['dashboard', 'books', 'readers', 'loans', 'fines'],
  cataloger: ['dashboard', 'books'],
  reader: ['books', 'readers', 'loans'],
  accountant: ['dashboard', 'fines'],
  admin: ['dashboard', 'books', 'readers', 'loans', 'fines', 'employees'],
};

const STATUS_LABELS = {
  available: ['Свободен', 'badge-green'],
  reserved: ['Забронирован', 'badge-amber'],
  issued: ['Выдана', 'badge-blue'],
  overdue: ['Просрочена', 'badge-red'],
  returned: ['Возвращена', 'badge-green'],
  lost: ['Утеряна', 'badge-red'],
  written_off: ['Списан', 'badge-gray'],
  active: ['Активна', 'badge-blue'],
  fulfilled: ['Выполнена', 'badge-green'],
  cancelled: ['Отменена', 'badge-gray'],
  expired: ['Истекла', 'badge-gray'],
  unpaid: ['Не оплачен', 'badge-red'],
  paid: ['Оплачен', 'badge-green'],
  waived: ['Списан', 'badge-gray'],
};

const REASON_LABELS = {
  overdue: 'Просрочка',
  damage: 'Повреждение',
  loss: 'Утеря',
};

let currentRole = 'librarian';
let currentTab = 'dashboard';
let metaCache = null;
let toastTimer = null;

function esc(val) {
  if (val === null || val === undefined) return '';
  return String(val)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function badge(status) {
  const [label, cls] = STATUS_LABELS[status] || [status, 'badge-gray'];
  return `<span class="badge ${cls}">${esc(label)}</span>`;
}

function money(val) {
  const n = Number(val || 0);
  return `${n.toFixed(2)} ₽`;
}

function showToast(msg, isErr = false) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = `toast ${isErr ? 'toast-err' : 'toast-ok'}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add('hidden'), 4000);
}

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Ошибка HTTP ${res.status}`);
  }
  return data;
}

function openModal(id) {
  document.getElementById(id).classList.remove('hidden');
}

function closeModal(id) {
  document.getElementById(id).classList.add('hidden');
}

function applyRoleVisibility() {
  const allowedTabs = ROLE_TABS[currentRole];
  document.querySelectorAll('#navTabs .tab').forEach((btn) => {
    const allowed = allowedTabs.includes(btn.dataset.tab);
    btn.classList.toggle('hidden', !allowed);
  });

  document.querySelectorAll('[data-roles]').forEach((el) => {
    const roles = el.dataset.roles.split(',');
    el.classList.toggle('hidden', !roles.includes(currentRole));
  });

  if (!allowedTabs.includes(currentTab)) {
    switchTab(allowedTabs[0]);
  }
}

function switchTab(tab) {
  currentTab = tab;
  document.querySelectorAll('#navTabs .tab').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === tab);
  });
  document.querySelectorAll('main .panel').forEach((p) => {
    p.classList.toggle('hidden', p.id !== `tab-${tab}`);
  });
  refreshCurrentTab();
}

async function loadMeta() {
  metaCache = await api('/api/meta');

  const fillSelect = (id, items, valKey, labelFn, emptyLabel) => {
    const sel = document.getElementById(id);
    if (!sel) return;
    sel.innerHTML = (emptyLabel ? `<option value="">${esc(emptyLabel)}</option>` : '') +
      items.map((it) => `<option value="${esc(it[valKey])}">${esc(labelFn(it))}</option>`).join('');
  };

  fillSelect('bookPublisherSelect', metaCache.publishers, 'publisher_id', (p) => `${p.name} (${p.city || ''})`);
  fillSelect('bookGenreSelect', metaCache.genres, 'genre_id', (g) => `${g.name} [${g.bbk_code}]`);
  fillSelect('bookAuthorSelect', metaCache.authors, 'author_id', (a) => a.full_name);
  fillSelect('readerCategorySelect', metaCache.categories, 'category_id', (c) => `${c.name} (до ${c.max_books} кн., ${c.loan_days} дн.)`);
  fillSelect('employeePositionSelect', metaCache.positions, 'position_id', (p) => p.name);
  fillSelect('loanReaderSelect', metaCache.readers, 'reader_id', (r) => `${r.card_number} — ${r.full_name}${r.is_active ? '' : ' [ЗАБЛОК.]'}`);
  fillSelect('reserveReaderSelect', metaCache.readers.filter((r) => r.is_active), 'reader_id', (r) => `${r.card_number} — ${r.full_name}`);
  fillSelect('loanEmployeeSelect', metaCache.employees, 'employee_id', (e) => `${e.full_name} (${e.position_name})`);
  fillSelect(
    'loanCopySelect',
    metaCache.eligibleCopies,
    'copy_id',
    (c) => `${c.inventory_number} — ${c.book_title} (${c.age_rating}) [${c.status === 'reserved' ? 'Бронь: ' + c.reserved_by_name : 'Свободен'}]`
  );
}

async function loadDashboard() {
  const data = await api('/api/dashboard');
  const s = data.stats;
  document.getElementById('statsCards').innerHTML = `
    <div class="stat-card">
      <div class="stat-label">Книжный фонд</div>
      <div class="stat-value">${s.books_count}</div>
      <div class="stat-sub">Свободно ${s.available_copies} из ${s.active_copies} экз.</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Активные читатели</div>
      <div class="stat-value">${s.active_readers}</div>
      <div class="stat-sub">Активных броней: ${s.active_reservations}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Книги на руках</div>
      <div class="stat-value">${s.active_loans}</div>
      <div class="stat-sub">Просрочено: ${s.overdue_loans}</div>
    </div>
    <div class="stat-card">
      <div class="stat-label">Неоплаченные штрафы</div>
      <div class="stat-value">${money(s.unpaid_fines_total)}</div>
      <div class="stat-sub">По всем активным долгам</div>
    </div>
  `;

  const loansTb = document.getElementById('dashActiveLoans');
  loansTb.innerHTML = data.activeLoans.length
    ? data.activeLoans.map((l) => `
      <tr>
        <td><strong>${esc(l.reader_fio)}</strong><div class="muted">${esc(l.card_number)}</div></td>
        <td>${esc(l.book_title)}<div class="muted">${esc(l.inventory_number)}</div></td>
        <td>${esc(l.due_date)}</td>
        <td>${badge(l.status)}</td>
        <td>${Number(l.estimated_fine) > 0 ? `<strong style="color:#b91c1c">${money(l.estimated_fine)}</strong>` : '—'}</td>
      </tr>
    `).join('')
    : '<tr><td colspan="5" class="muted">Нет активных выдач</td></tr>';

  document.getElementById('dashGenreStats').innerHTML = data.genreStats.map((g) => `
    <tr>
      <td>${esc(g.genre)}</td>
      <td class="muted">${esc(g.bbk_code)}</td>
      <td><strong>${g.loans_count}</strong></td>
    </tr>
  `).join('');
}

async function loadBooks() {
  const q = document.getElementById('bookSearch').value.trim();
  const rows = await api(`/api/books${q ? '?q=' + encodeURIComponent(q) : ''}`);
  const tb = document.getElementById('booksTable');
  tb.innerHTML = rows.length
    ? rows.map((b) => `
      <tr>
        <td><strong>${esc(b.title)}</strong><div class="muted">${esc(b.authors)} · ${esc(b.publisher_name)}</div></td>
        <td class="muted">${esc(b.isbn)}</td>
        <td>${esc(b.genre_name)}<div class="muted">${esc(b.bbk_code)}</div></td>
        <td>${b.publish_year} <span class="badge badge-gray">${esc(b.age_rating)}</span></td>
        <td>${money(b.price)}</td>
        <td><strong>${b.available_copies}</strong> / ${b.total_copies}</td>
        <td>
          <button class="btn btn-sm" onclick="openCopiesModal(${b.book_id}, '${esc(b.title).replace(/'/g, "\\'")}')">Экземпляры</button>
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="7" class="muted">Ничего не найдено</td></tr>';
}

async function openCopiesModal(bookId, title) {
  document.getElementById('copiesModalTitle').textContent = `Экземпляры: ${title}`;
  document.getElementById('copyBookId').value = bookId;
  const copies = await api(`/api/books/${bookId}/copies`);
  const canReserve = ['librarian', 'reader', 'admin'].includes(currentRole);
  document.getElementById('reserveInlineBox').classList.toggle('hidden', !canReserve);

  document.getElementById('copiesTable').innerHTML = copies.length
    ? copies.map((c) => `
      <tr>
        <td><strong>${esc(c.inventory_number)}</strong></td>
        <td>${esc(c.acquisition_date)}</td>
        <td>${esc(c.condition)}</td>
        <td>${esc(c.shelf_location)}</td>
        <td>${badge(c.status)}</td>
        <td>
          ${c.status === 'available' && canReserve
            ? `<button class="btn btn-sm btn-primary" onclick="reserveCopy(${c.copy_id}, ${bookId}, '${esc(title).replace(/'/g, "\\'")}')">Забронировать</button>`
            : '<span class="muted">—</span>'}
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="6" class="muted">Экземпляры отсутствуют</td></tr>';

  applyRoleVisibility();
  openModal('copiesModal');
}

async function reserveCopy(copyId, bookId, title) {
  const readerId = document.getElementById('reserveReaderSelect').value;
  if (!readerId) return showToast('Выберите читателя для бронирования.', true);
  try {
    await api('/api/reservations', {
      method: 'POST',
      body: JSON.stringify({ reader_id: Number(readerId), copy_id: copyId }),
    });
    showToast('Экземпляр забронирован на 3 дня.');
    await loadMeta();
    await openCopiesModal(bookId, title);
    await loadBooks();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadReaders() {
  const q = document.getElementById('readerSearch').value.trim();
  const rows = await api(`/api/readers${q ? '?q=' + encodeURIComponent(q) : ''}`);
  const tb = document.getElementById('readersTable');
  tb.innerHTML = rows.length
    ? rows.map((r) => `
      <tr>
        <td><strong>${esc(r.card_number)}</strong></td>
        <td>${esc(r.full_name)}<div class="muted">д.р. ${esc(r.birth_date)}</div></td>
        <td>${esc(r.category_name)}<div class="muted">скидка ${Number(r.fine_discount_pct)}%</div></td>
        <td>${esc(r.phone)}</td>
        <td>${r.active_loans} / ${r.max_books}</td>
        <td>${Number(r.unpaid_fines) > 0 ? `<strong style="color:#b91c1c">${money(r.unpaid_fines)}</strong>` : '0.00 ₽'}</td>
        <td>${r.is_active ? '<span class="badge badge-green">Активен</span>' : '<span class="badge badge-red">Заблокирован</span>'}</td>
        <td><button class="btn btn-sm btn-primary" onclick="openFormular(${r.reader_id})">Формуляр</button></td>
      </tr>
    `).join('')
    : '<tr><td colspan="8" class="muted">Читатели не найдены</td></tr>';
}

async function openFormular(readerId) {
  try {
    const { reader: r, loans } = await api(`/api/readers/${readerId}/formular`);
    document.getElementById('formularBody').innerHTML = `
      <div class="formular-head">
        <div>
          <strong>МУНИЦИПАЛЬНОЕ БЮДЖЕТНОЕ УЧРЕЖДЕНИЕ КУЛЬТУРЫ</strong><br/>
          «Центральная городская публичная библиотека»
        </div>
        <div style="text-align:right">
          Учётный документ библиотеки<br/>
          ГОСТ Р 7.0.20-2014 / ФЗ № 78-ФЗ
        </div>
      </div>
      <div class="formular-title">ФОРМУЛЯР ЧИТАТЕЛЯ № ${esc(r.card_number)}</div>
      <div class="formular-grid">
        <div><strong>ФИО:</strong> ${esc(r.reader_full_name)}</div>
        <div><strong>Дата рождения:</strong> ${esc(r.birth_date)}</div>
        <div><strong>Паспорт:</strong> ${esc(r.passport)}</div>
        <div><strong>Категория:</strong> ${esc(r.category_name)}</div>
        <div><strong>Телефон:</strong> ${esc(r.phone)}</div>
        <div><strong>E-mail:</strong> ${esc(r.email || '—')}</div>
        <div><strong>Образование:</strong> ${esc(r.education || '—')}</div>
        <div><strong>Место работы/учёбы:</strong> ${esc(r.workplace_or_study || '—')}</div>
        <div><strong>Адрес:</strong> ${esc(r.address)}</div>
        <div><strong>Документ о льготе:</strong> ${esc(r.benefit_document || '—')}</div>
        <div><strong>Дата записи:</strong> ${esc(r.registration_date)}</div>
        <div><strong>Перерегистрация:</strong> ${esc(r.reregistration_date || '—')}</div>
      </div>
      <h4>Учёт выдачи и возврата изданий</h4>
      <table class="formular-table">
        <thead>
          <tr>
            <th>Дата выдачи / Срок</th>
            <th>Инв. №</th>
            <th>ББК</th>
            <th>Автор и заглавие</th>
            <th>Возврат / Библиотекарь</th>
            <th>Статус / Штраф</th>
          </tr>
        </thead>
        <tbody>
          ${loans.length ? loans.map((l) => `
            <tr>
              <td>${esc(l.issue_date)}<br/>до ${esc(l.due_date)}</td>
              <td>${esc(l.inventory_number)}</td>
              <td>${esc(l.bbk_code)}</td>
              <td>${esc(l.authors)} — «${esc(l.book_title)}»</td>
              <td>${esc(l.return_date || 'на руках')}<br/>${esc(l.librarian_short)}</td>
              <td>${esc((STATUS_LABELS[l.loan_status] || [l.loan_status])[0])}${Number(l.fine_total) > 0 ? `<br/>Штраф: ${money(l.fine_total)}` : ''}${l.renew_count > 0 ? `<br/>Продл.: ${l.renew_count}` : ''}</td>
            </tr>
          `).join('') : '<tr><td colspan="6" style="text-align:center">Выдачи отсутствуют</td></tr>'}
        </tbody>
      </table>
    `;
    openModal('formularModal');
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadLoans() {
  const status = document.getElementById('loanFilter').value;
  const [loans, reservations] = await Promise.all([
    api(`/api/loans${status ? '?status=' + encodeURIComponent(status) : ''}`),
    api('/api/reservations'),
  ]);
  const canManage = ['librarian', 'admin'].includes(currentRole);

  document.getElementById('loansTable').innerHTML = loans.length
    ? loans.map((l) => `
      <tr>
        <td>#${l.loan_id}</td>
        <td><strong>${esc(l.reader_fio)}</strong><div class="muted">${esc(l.card_number)}</div></td>
        <td>${esc(l.book_title)}<div class="muted">${esc(l.inventory_number)} · выд. ${esc(l.employee_short)}</div></td>
        <td>${esc(l.issue_date)}<div class="muted">до ${esc(l.due_date)}</div></td>
        <td>${esc(l.return_date || '—')}</td>
        <td>${l.renew_count} / 2</td>
        <td>
          ${badge(l.status)}
          ${Number(l.current_fine) > 0 ? `<div class="muted" style="color:#b91c1c">Пеня: ${money(l.current_fine)}</div>` : ''}
        </td>
        <td>
          ${canManage && ['issued', 'overdue'].includes(l.status) ? `
            <div class="actions">
              ${l.status === 'issued' && l.renew_count < 2 ? `<button class="btn btn-sm" onclick="renewLoan(${l.loan_id})">+14 дн.</button>` : ''}
              <button class="btn btn-sm btn-success" onclick="returnLoan(${l.loan_id})">Вернуть</button>
            </div>
          ` : '<span class="muted">—</span>'}
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="8" class="muted">Записей нет</td></tr>';

  document.getElementById('reservationsTable').innerHTML = reservations.length
    ? reservations.map((r) => `
      <tr>
        <td>#${r.reservation_id}</td>
        <td><strong>${esc(r.reader_fio)}</strong><div class="muted">${esc(r.card_number)}</div></td>
        <td>${esc(r.book_title)}<div class="muted">${esc(r.inventory_number)}</div></td>
        <td>${esc(r.reserved_at)}</td>
        <td>${esc(r.expires_at)}</td>
        <td>${badge(r.status)}</td>
        <td>
          ${r.status === 'active' && ['librarian', 'reader', 'admin'].includes(currentRole)
            ? `<button class="btn btn-sm btn-danger" onclick="cancelReservation(${r.reservation_id})">Отменить</button>`
            : '<span class="muted">—</span>'}
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="7" class="muted">Бронирований нет</td></tr>';
}

async function renewLoan(loanId) {
  try {
    await api(`/api/loans/${loanId}/renew`, { method: 'POST' });
    showToast('Срок возврата продлён на 14 дней.');
    await loadLoans();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function returnLoan(loanId) {
  try {
    const res = await api(`/api/loans/${loanId}/return`, { method: 'POST' });
    const msg = res.fine
      ? `Книга возвращена. Начислена пеня за просрочку: ${money(res.fine.amount)}.`
      : 'Книга успешно возвращена в фонд.';
    showToast(msg);
    await loadMeta();
    await loadLoans();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function cancelReservation(resId) {
  try {
    await api(`/api/reservations/${resId}/cancel`, { method: 'POST' });
    showToast('Бронирование отменено, экземпляр снова доступен.');
    await loadMeta();
    await loadLoans();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadFines() {
  const rows = await api('/api/fines');
  const canPay = ['accountant', 'librarian', 'admin'].includes(currentRole);
  document.getElementById('finesTable').innerHTML = rows.length
    ? rows.map((f) => `
      <tr>
        <td>#${f.fine_id}</td>
        <td><strong>${esc(f.reader_fio)}</strong><div class="muted">${esc(f.card_number)} · ${esc(f.phone)}</div></td>
        <td>${esc(f.book_title)}<div class="muted">${esc(f.inventory_number)}</div></td>
        <td>${esc(REASON_LABELS[f.reason] || f.reason)}</td>
        <td>${f.days_overdue > 0 ? `${f.days_overdue} дн.` : '—'}</td>
        <td><strong>${money(f.amount)}</strong></td>
        <td>${esc(f.issued_date)}<div class="muted">${f.paid_date ? 'опл. ' + esc(f.paid_date) : 'не оплачен'}</div></td>
        <td>${badge(f.status)}</td>
        <td>
          ${f.status === 'unpaid' && canPay ? `
            <div class="actions">
              <button class="btn btn-sm btn-success" onclick="updateFine(${f.fine_id}, 'pay')">Оплачено</button>
              <button class="btn btn-sm" onclick="updateFine(${f.fine_id}, 'waive')">Списать</button>
            </div>
          ` : '<span class="muted">—</span>'}
        </td>
      </tr>
    `).join('')
    : '<tr><td colspan="9" class="muted">Штрафов нет</td></tr>';
}

async function updateFine(fineId, action) {
  try {
    await api(`/api/fines/${fineId}/${action}`, { method: 'POST' });
    showToast(action === 'pay' ? 'Штраф отмечен как оплаченный.' : 'Штраф списан.');
    await loadFines();
  } catch (err) {
    showToast(err.message, true);
  }
}

async function loadEmployees() {
  const rows = await api('/api/employees');
  document.getElementById('employeesTable').innerHTML = rows.map((e) => `
    <tr>
      <td>#${e.employee_id}</td>
      <td><strong>${esc(e.full_name)}</strong></td>
      <td>${esc(e.position_name)}</td>
      <td>${esc(e.birth_date)}</td>
      <td>${esc(e.phone)}</td>
      <td>${esc(e.email || '—')}</td>
      <td>${esc(e.hire_date)}</td>
    </tr>
  `).join('');
}

async function refreshCurrentTab() {
  try {
    if (currentTab === 'dashboard') await loadDashboard();
    else if (currentTab === 'books') await loadBooks();
    else if (currentTab === 'readers') await loadReaders();
    else if (currentTab === 'loans') await loadLoans();
    else if (currentTab === 'fines') await loadFines();
    else if (currentTab === 'employees') await loadEmployees();
  } catch (err) {
    showToast(err.message, true);
  }
}

// События интерфейса
document.getElementById('roleSelect').addEventListener('change', (e) => {
  currentRole = e.target.value;
  applyRoleVisibility();
  refreshCurrentTab();
});

document.querySelectorAll('#navTabs .tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-close]').forEach((el) => {
  el.addEventListener('click', () => closeModal(el.dataset.close));
});

document.getElementById('bookSearch').addEventListener('input', () => loadBooks());
document.getElementById('readerSearch').addEventListener('input', () => loadReaders());
document.getElementById('loanFilter').addEventListener('change', () => loadLoans());

document.getElementById('btnOpenBookModal').addEventListener('click', () => openModal('bookModal'));
document.getElementById('btnOpenReaderModal').addEventListener('click', () => openModal('readerModal'));
document.getElementById('btnOpenEmployeeModal').addEventListener('click', () => openModal('employeeModal'));

document.getElementById('loanForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  if (!body.due_date) delete body.due_date;
  try {
    await api('/api/loans', { method: 'POST', body: JSON.stringify(body) });
    showToast('Книга выдана читателю.');
    e.target.reset();
    await loadMeta();
    await loadLoans();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('bookForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  const authorSel = document.getElementById('bookAuthorSelect');
  body.author_ids = Array.from(authorSel.selectedOptions).map((o) => Number(o.value));
  try {
    await api('/api/books', { method: 'POST', body: JSON.stringify(body) });
    showToast('Издание добавлено в каталог.');
    e.target.reset();
    closeModal('bookModal');
    await loadMeta();
    await loadBooks();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('addCopyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  try {
    await api('/api/copies', { method: 'POST', body: JSON.stringify(body) });
    showToast('Экземпляр добавлен в фонд.');
    e.target.reset();
    const bookId = Number(body.book_id);
    const title = document.getElementById('copiesModalTitle').textContent.replace(/^Экземпляры:\s*/, '');
    await loadMeta();
    await openCopiesModal(bookId, title);
    await loadBooks();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('readerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  try {
    await api('/api/readers', { method: 'POST', body: JSON.stringify(body) });
    showToast('Читатель зарегистрирован.');
    e.target.reset();
    closeModal('readerModal');
    await loadMeta();
    await loadReaders();
  } catch (err) {
    showToast(err.message, true);
  }
});

document.getElementById('employeeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(e.target);
  const body = Object.fromEntries(fd.entries());
  try {
    await api('/api/employees', { method: 'POST', body: JSON.stringify(body) });
    showToast('Сотрудник добавлен.');
    e.target.reset();
    closeModal('employeeModal');
    await loadMeta();
    await loadEmployees();
  } catch (err) {
    showToast(err.message, true);
  }
});

// Инициализация
(async () => {
  try {
    await loadMeta();
    applyRoleVisibility();
    await refreshCurrentTab();
  } catch (err) {
    showToast(`Не удалось подключиться к серверу: ${err.message}`, true);
  }
})();
