(function () {
  const tg = window.Telegram && window.Telegram.WebApp;
  // Telegram на компьютере открывает приложение маленьким окном — дашборд можно развернуть на весь экран (Bot API 8.0)
  const onDesktop = () => !!(tg && tg.initData && ['tdesktop', 'macos', 'web', 'weba', 'webk'].includes(tg.platform));
  const fullOk = () => !!(tg && tg.isVersionAtLeast && tg.isVersionAtLeast('8.0') && tg.requestFullscreen);
  const VERSION = (String(document.currentScript && document.currentScript.src).match(/v=(\w+)/) || [])[1] || '—';
  const $app = document.getElementById('app');
  const $tabs = document.getElementById('tabs');
  // QK — оплата по QR-коду, их три: Click, Payme (method = 'paymi') и QK банка (на расчётный счёт фирмы, method = 'qk')
  const METHODS = { card: 'Карта', click: 'QK Click', paymi: 'QK Payme', qk: 'QK', terminal: 'Терминал', cash: 'Наличные', transfer: 'Перечисление' };
  const DELIVERY = { 'Самовывоз': 'Самовывоз', 'Ташкент': 'По Ташкенту', 'Область': 'По области' };
  const REGIONS = ['Андижанская', 'Бухарская', 'Джизакская', 'Кашкадарьинская', 'Навоийская', 'Наманганская', 'Самаркандская',
    'Сурхандарьинская', 'Сырдарьинская', 'Ташкентская обл.', 'Ферганская', 'Хорезмская', 'Каракалпакстан'];
  const SERVICES = {
    'Ташкент': ['Наш курьер', 'Яндекс Доставка', 'Такси', 'Другое'],
    'Область': ['BTS', 'EMU', 'Узпочта', 'Такси / попутка', 'Другое'],
  };
  const S = { user: null, dicts: null, requests: [], tab: 'orders', stack: [], paste: { target: 'receipt', designs: [] }, filters: { period: 'month', status: 'all', stage: 'all', q: '' }, dash: { period: 'month', from: '', to: '' } };

  // ---------- утилиты ----------
  // поиск: текст как есть, а телефон — по цифрам («90 123-45-67», «+998901234567» и «901234567» находят друг друга)
  const hit = (q, texts, phone) => {
    if (texts.some((v) => String(v ?? '').toLowerCase().includes(q))) return true;
    let d = q.replace(/\D/g, '');
    if (d.length < 4 || /[^\d\s+()\-]/.test(q)) return false;
    if (d.length === 12 && d.startsWith('998')) d = d.slice(3);
    return String(phone ?? '').replace(/\D/g, '').includes(d);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (n) => Math.round(Number(n) || 0).toLocaleString('ru-RU').replace(/,/g, ' ');
  // суммы вводятся в тысячах (50 → 50 000 сум), в базе — полные суммы
  const kIn = (n) => (n == null || n === '' ? '' : +(Number(n) / 1000).toFixed(3));
  const kOut = (v) => Math.round((Number(v) || 0) * 1000);
  const K_LABEL = 'Сумма, тыс. сум';
  // по привычке вписали полную сумму (50000 → 50 млн) — переспрашиваем
  const bigOk = async (sums) => {
    const big = sums.find((s) => s >= 20e6);
    return !big || ask(`Сумма ${money(big)} сум. Суммы теперь вводятся в тысячах: 50 = 50 000. Всё верно?`);
  };
  const iso = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
  const today = () => iso(new Date());
  // дата оплаты: по умолчанию — день, когда вносят в приложение; можно поставить раньше, но не позже
  const payDateField = (id) => `<input type="date" value="${today()}" max="${today()}" id="${id}">`;
  const payDateBad = (d) => (!d ? 'Укажите дату оплаты' : d > today() ? 'Дата оплаты не может быть позже сегодняшней' : '');
  const nowTime = () => new Date().toTimeString().slice(0, 5); // «14:35» — по умолчанию время оплаты
  const addDays = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
  const fmtDate = (s) => (s ? s.slice(8, 10) + '.' + s.slice(5, 7) + '.' + s.slice(0, 4) : '');
  const daysAgo = (s) => Math.round((new Date(today()) - new Date(s)) / 864e5);
  const isOwner = () => S.user && S.user.role === 'owner';
  // роль «Расходы»: только вкладка расходов и «Ещё», видит только свои записи
  const isSpender = () => S.user && S.user.role === 'spender';
  // роль «Дизайнер»: видит заказы, где он дизайнер (и которые сам открыл), менеджера в заказе выбирает сам
  const isDesigner = () => S.user && S.user.role === 'designer';
  // РОП (руководитель отдела продаж): все заказы и результаты менеджеров, но без финансов, сотрудников и удаления
  const isRop = () => S.user && S.user.role === 'rop';
  const isManager = () => S.user && S.user.role === 'manager';
  const seesAll = () => isOwner() || isRop();
  // кунлик копия пули (нақд, сони керак эмас) — менеджер, РОП, раҳбар
  const canCopy = () => S.user && ['owner', 'rop', 'manager'].includes(S.user.role);
  // роль «Молиячи»: только «Ещё» — своя Google-таблица и копирование туда Лист2 файла дня; РОП так же копирует Лист5
  const isFinance = () => S.user && S.user.role === 'finance';
  // роль «Доставка»: только «Ещё»; бот присылает ей «қарзи йўқ — доставка ёки ўзи олиб кетади»
  const isDelivery = () => S.user && (S.user.role === 'delivery' || S.user.role === 'courier'); // курьер — тоже доставка: в приложении только «Ещё»
  const isCourier = () => S.user && S.user.role === 'courier';
  // роль «Печатчи» (цех): только «Ещё»; заказы приходят в бот (production_chats.printer_tg)
  const isPrinter = () => S.user && S.user.role === 'printer';
  const copySheet = () => (isFinance() ? 'Лист2' : isRop() ? 'Лист5' : '');
  // код сотрудника заглавный (ZU), в справочнике дизайнеров — Zu
  const myDesignerCode = () => (S.dicts.designers.find((d) => d.code.toUpperCase() === String(S.user.code).toUpperCase()) || {}).code || '';
  // «➕ Новый вид расхода»: свой вид вписывают в поле под списком, сервер добавит его в справочник
  const NEW_CAT = '__new';
  // строка «товар + количество» (приход, списание, закуп в расходе)
  function addMoveRow(product = '', qty = '') {
    const names = S.dicts.products.filter((x) => x.active !== false).map((x) => x.name);
    if (product && !names.includes(product)) names.push(product);
    document.getElementById('moveItems').insertAdjacentHTML('beforeend', `<div class="mv">
      <select data-f="product">${opts(names, product, 'Товар')}</select>
      <input type="number" inputmode="numeric" min="0" data-f="qty" placeholder="шт." value="${esc(qty)}">
      <button data-act="mvdel" aria-label="Убрать">×</button></div>`);
  }
  const moveRows = () => [...document.querySelectorAll('#moveItems .mv')].map((r) => ({
    product: r.querySelector('[data-f=product]').value, qty: Number(r.querySelector('[data-f=qty]').value) }));
  function expenseCategory() {
    const v = document.getElementById('exCat').value;
    if (v !== NEW_CAT) return v;
    const name = document.getElementById('exCatNew').value.trim().replace(/\s+/g, ' ');
    // «бензин» при существующем «Бензин» — берём уже имеющийся, без дубля
    const same = S.dicts.expense_categories.find((c) => c.name.toLowerCase() === name.toLowerCase());
    return same ? same.name : name.slice(0, 60);
  }
  const ROLE_NAMES = { manager: 'Менеджер (видит свои заказы)', designer: 'Дизайнер (видит заказы со своим дизайном)',
    rop: 'РОП (все заказы, без финансов)',
    spender: 'Расходы (вносит только расходы)', finance: 'Молиячи (копирует Лист2 дня в свою таблицу)',
    delivery: 'Доставка (получает в боте оплаченные заказы на доставку)', printer: 'Печатчи (цех, заказы приходят в бот)', courier: 'Курьер (шаҳар доставкаси + 16:30 да вилоят почтаси)', owner: 'Руководитель (видит всё)' };
  const roleBadge = (r) => ({ owner: 'руковод.', designer: 'дизайнер', spender: 'расходы', rop: 'РОП', finance: 'молиячи', delivery: 'доставка', printer: 'печатчи', courier: 'курьер' }[r] || 'менеджер');
  // window.confirm в Telegram Desktop не показывается и сразу возвращает false, поэтому спрашиваем через Telegram
  const ask = (msg) => new Promise((res) => (tg && tg.initData && tg.isVersionAtLeast && tg.isVersionAtLeast('6.2')
    ? tg.showConfirm(msg, res) : res(window.confirm(msg))));
  // Вопрос со своими кнопками (у ask только OK / Отмена): окно внутри приложения, одинаковое в Telegram и браузере.
  // buttons: [{ id, text, primary }]; возвращает id нажатой кнопки, null — закрыли (фон, Esc, «Отмена»).
  function choose(msg, buttons) {
    return new Promise((res) => {
      const bg = document.createElement('div');
      bg.className = 'modal-bg';
      bg.innerHTML = `<div class="modal" role="dialog"><p>${esc(msg)}</p>${buttons.map((b, i) =>
        `<button class="btn ${b.primary ? '' : 'ghost'}" data-i="${i}">${esc(b.text)}</button>`).join('')}</div>`;
      const done = (id) => { bg.remove(); document.removeEventListener('keydown', onKey); res(id ?? null); };
      const onKey = (e) => { if (e.key === 'Escape') done(null); };
      bg.addEventListener('click', (e) => {
        const b = e.target.closest('[data-i]');
        if (b) done(buttons[b.dataset.i].id); else if (e.target === bg) done(null);
      });
      document.addEventListener('keydown', onKey);
      document.body.appendChild(bg);
    });
  }
  const haptic = (t) => tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred(t);
  const periods = { today: 'Сегодня', week: '7 дней', month: 'Месяц', prev: 'Прошлый месяц', all: 'Всё время' };
  function range(p) {
    const t = today();
    if (p === 'today') return { from: t, to: t };
    if (p === 'yesterday') { const y = addDays(t, -1); return { from: y, to: y }; }
    if (p === 'day') { const d = S.filters.day || t; return { from: d, to: d }; }
    if (p === 'week') return { from: addDays(t, -6), to: t };
    if (p === 'month') return { from: t.slice(0, 8) + '01', to: t };
    if (p === 'prev') { const end = addDays(t.slice(0, 8) + '01', -1); return { from: end.slice(0, 8) + '01', to: end }; }
    return {};
  }
  function toast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg; el.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => (el.hidden = true), 2600);
  }
  async function call(action, params, { quiet } = {}) {
    try {
      const res = await window.api(action, params);
      if (!READS.includes(action)) cache.clear(); // что-то изменили — списки перечитаем
      return res;
    }
    catch (e) { if (!quiet) { toast(e.message); haptic('error'); } throw e; }
  }
  // списки заказов держим минуту: фильтры и поиск переключаются без запроса к серверу
  const READS = ['me', 'orders', 'order', 'finance', 'my_expenses', 'stock', 'stock_item', 'copy_get'];
  const cache = new Map();
  function cached(action, params) {
    const k = action + JSON.stringify(params), hit = cache.get(k);
    if (hit && Date.now() - hit.t < 60e3) return hit.p;
    const p = call(action, params, { quiet: true }).catch((e) => { cache.delete(k); throw e; });
    cache.set(k, { t: Date.now(), p });
    return p;
  }
  const payBadge = (o) => {
    if (o.stage === 'Отменён') return '<span class="badge b-grey">Отменён</span>';
    if (!(o.total > 0)) return '<span class="badge b-grey">Без суммы</span>'; // заказ из amoCRM, продукты ещё не внесены
    if (o.rest <= 0) return '<span class="badge b-green">Оплачено</span>';
    if (o.paid > 0) return `<span class="badge b-amber">−${money(o.rest)}</span>`;
    return `<span class="badge b-red">−${money(o.rest)}</span>`;
  };
  const AMO = 'https://gano2010.amocrm.ru/leads/detail/';
  // название заказа — имя клиента, как в amoCRM; компания (текст печати) — только если клиента нет
  const orderName = (o) => o.client || o.company || o.phone || 'Без имени';
  const phone9 = (o) => String(o.phone || '').replace(/\D/g, '').slice(-9); // последние 9 цифр: +998 и пробелы не мешают
  // «Print» — второй Instagram-аккаунт магазина: ссылку на клиента тоже заполняем
  const isInstagram = (source) => /^(instagram|print)/i.test(source || '');
  // чатдан келган буюртма (Telegram 1 Pechat / 2 Botir / 3 Uz pechat, Instagram, Print) — amoCRM сделкаси шарт:
  // агент шу орқали «қарзи бор мижоз чатда ёзди» ни буюртма билан боғлайди (api CHAT_SOURCES)
  const isChatSource = (source) => /^(instagram|print|\d+ )/i.test(source || '');
  // «@nik» или «nik» → ссылка на профиль; готовую ссылку оставляем как есть
  const igUrl = (s) => (/^https?:\/\//i.test(s) ? s : 'https://instagram.com/' + String(s).replace(/^@/, '').trim());

  // Скриншот чека: уменьшаем на телефоне до 1600 px и JPEG, чтобы не гонять мегабайты
  // Ctrl+V в любом месте экрана тоже вставляет чек сюда (см. обработчик paste)
  // Поле выделено рамкой — туда и пойдёт Ctrl+V; нажатие на другое поле переключает.
  const receiptPicker = () => `<div class="drop" data-pz="receipt" style="margin:10px 0 0">
      <div class="drop-head"><b>🧾 Чек</b><label class="btn sm ghost">📎 Файл<input type="file" accept="image/*" hidden data-receipt-new></label></div>
      <img id="receiptPreview" alt="Чек" hidden>
      <div class="drop-empty hint" id="receiptEmpty">Скопируйте скриншот и нажмите Ctrl+V</div></div>`;
  // orderId — карточка заказа: дизайн сохраняется сразу; без него (форма) — после сохранения заказа
  // дизайнов может быть сколько угодно: каждый Ctrl+V / файл добавляет ещё один
  const designPicker = (orderId) => `<div class="drop" data-pz="design" style="margin:10px 0 0">
      <div class="drop-head"><b>🎨 Дизайн</b><label class="btn sm ghost">📎 Файлы<input type="file" accept="${DESIGN_ACCEPT}" multiple hidden
        ${orderId ? `data-design-for="${orderId}"` : 'data-design-new'}></label></div>
      <div class="designs" id="designList"></div>
      <div class="drop-empty hint" id="designEmpty">Перетащите сюда картинку или файл .cdr / .pdf, или нажмите и Ctrl+V. Можно несколько</div></div>`;
  // картинка — в «Утверждённый дизайн», остальное (.cdr, .pdf, .ai…) — в «Файл дизайна»
  const DESIGN_ACCEPT = 'image/*,.cdr,.pdf,.ai,.eps,.psd,.svg,.zip,.rar';
  // миниатюры ещё не сохранённых дизайнов; act — действие кнопки «✕» (data-i — номер в списке)
  const designThumbs = (list, act) => list.map((src, i) => `<div class="design"><img src="${src}" alt="Дизайн ${i + 1}">
      <button data-act="${act}" data-i="${i}" aria-label="Убрать">✕</button></div>`).join('');
  // дизайн сохраняем крупнее и чётче (max = 2400, quality = 0.9)
  function readReceipt(file, max = 1600, quality = 0.8) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); // прозрачный PNG в JPEG иначе станет чёрным
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(img.src);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => reject(new Error('Не удалось открыть картинку'));
      img.src = URL.createObjectURL(file);
    });
  }
  // этапы: семь рабочих по порядку + «Отменён» отдельно
  const CANCEL = 'Отменён';
  const CLOSED = 'Сделка закрыта';
  // цвет краски печати / штампа (у продукта в справочнике ink = true)
  const INKS = { "Ko'k": '#1e5bd8', 'Qora': '#111', 'Qizil': '#d62828', 'Yashil': '#1f9d48', 'Pushti': '#e85aa8' };
  const INK_DEFAULT = "Ko'k"; // обычный цвет — выбран сразу, в Google-таблицу не пишется
  const hasInk = (name) => S.dicts.products.some((p) => p.name === name && p.ink);
  // у нескольких штук одного продукта цвета могут быть разные: «Qizil, Yashil, Ko'k» — по штуке на цвет
  const splitColors = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
  const MAX_UNITS = 20; // больше штук по отдельности не раскладываем
  const inkDot = (ink) => splitColors(ink).map((k) => ` <span class="hint"><i class="dot" style="background:${INKS[k] || '#999'}"></i>${esc(k)}</span>`).join('');
  // цвет корпуса автомата R40 (у продукта body = true): обычный Qora; свой цвет вписывают — сервер его запоминает
  const BODY_DEFAULT = 'Qora';
  const BODY_SWATCH = { 'Qora': '#111', 'Pushti': '#e85aa8', 'Qizil': '#d62828', "Ko'k": '#1e5bd8', 'Sariq': '#f2c200', 'Jigarrang': '#8b5a2b', 'Yashil': '#1f9d48' };
  const hasBody = (name) => S.dicts.products.some((p) => p.name === name && p.body);
  const bodyColors = () => S.dicts.body_colors || Object.keys(BODY_SWATCH);
  const bodyBtn = (k, on) => `<button class="ink ${on ? 'on' : ''}" data-act="body" data-v="${esc(k)}"><i style="background:${BODY_SWATCH[k] || 'conic-gradient(#d62828,#f2c200,#1f9d48,#1e5bd8,#e85aa8,#d62828)'}"></i>${esc(k)}</button>`;
  const bodyDot = (body) => (body ? ` <span class="hint">· korpus ${esc(body)}</span>` : '');
  const closeDebtMsg = (rest) => `Нельзя закрыть сделку: остаток долга ${money(rest)} сум. Сначала внесите оплату.`;
  const flow = () => S.dicts.stages.filter((s) => s !== CANCEL);
  const stageNo = (o) => flow().indexOf(o.stage) + 1;
  const pips = (o) => {
    const n = stageNo(o);
    return n ? `<div class="sub"><span class="pips">${flow().map((_, i) => `<i class="${i < n ? 'f' : ''}"></i>`).join('')}</span>${esc(o.stage)}</div>` : '';
  };
  // восемь подписей в ширину телефона: переносим только в этих местах, а не посреди слога
  const HYPHENS = { Потребность: 'Потреб&shy;ность', выявлена: 'выяв&shy;лена', Производство: 'Произ&shy;водство',
    Оплачено: 'Опла&shy;чено', оплачено: 'опла&shy;чено', Частично: 'Час&shy;тично', Доставка: 'Дос&shy;тавка' };
  const stepLabel = (s) => esc(s).replace(/[А-яЁё]+/g, (w) => HYPHENS[w] || w);

  // Бир неча қисмли буюртма (кейин қўшилган, бошқа дизайнер, алоҳида чек): қизил огоҳлантириш — бирортаси қолиб кетмасин
  const partsLines = (m) => m.kinds.map((k) => `${k.kind}: ${k.qtys.length > 1 ? k.qtys.join(' + ') + ' = ' : ''}жами ${k.total} та`);
  function partsWarn(o) {
    const m = o.parts;
    if (!m || !m.multi || o.stage === CANCEL) return '';
    return `<div class="card warn-red"><b>⚠️ ДИҚҚАТ! ${m.parts > 1 ? `Буюртма ${m.parts} қисмдан` : 'Буюртмада бир нечта қатор'}</b>
      ${m.parts > 1 ? '<div>Кейин қўшилган / бошқа дизайнер — чек бир нечта қоғозда бўлиши мумкин.</div>' : ''}
      ${partsLines(m).map((x) => `<div>📦 <b>${esc(x)}</b></div>`).join('')}
      ${m.siblings.length ? `<div>🔗 Шу мижознинг яна ${m.siblings.length} та алоҳида буюртмаси бор: ${m.siblings.map((x) => `<a href="#" data-act="open" data-id="${x.id}">№${x.id}</a>${x.designer_code ? ' (' + esc(x.designer_code) + ')' : ''}`).join(', ')}</div>` : ''}
      <div>‼️ Кўп нарса буюртма қилинган — ҳаммасини кунт билан текширинг, адашманг!</div></div>`;
  }
  // Брак — қайта тайёрлаш: кимнинг айби ва сабаби; заказ яна «Производство»га, цехга «♻️ ҚАЙТА» бўлиб кетади
  const FAULTS = { designer: 'Дизайнер айби', printer: 'Цех (печат) айби', client: 'Мижоз ўзгартирди', other: 'Бошқа' };
  function redoBlock(o) {
    const hist = (o.redos || []).map((r) => `<div class="row"><div class="grow">♻️ ${fmtDate(r.created_at.slice(0, 10))} · <b>${esc(FAULTS[r.fault] || r.fault)}${r.fault_code ? ' ' + esc(r.fault_code) : ''}</b>
      <div class="sub">${esc(r.reason || '')}</div></div></div>`).join('');
    const can = o.stage !== CANCEL && !['Потребность выявлена', 'Дизайн готов'].includes(o.stage);
    const designers = [o.designer_code, o.designer2_code].filter(Boolean);
    return `${hist ? `<h2>Брак (қайта тайёрланган)</h2><div class="list">${hist}</div>` : ''}
      ${can ? `<details class="card" style="margin-top:8px"><summary><b>♻️ Брак — қайта тайёрлаш</b></summary>
        <label>Кимнинг айби</label><select id="redoFault">${Object.entries(FAULTS).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
        ${designers.length > 1 ? `<label>Қайси дизайнер</label><select id="redoDes">${designers.map((d) => `<option>${esc(d)}</option>`).join('')}</select>` : ''}
        <label>Сабаб</label><input id="redoReason" placeholder="масалан: телефон рақами хато ёзилган" autocomplete="off">
        <div class="hint" style="margin-top:6px">Заказ яна «Производство»га қайтади, цехга «♻️ ҚАЙТА ТАЙЁРЛАШ (брак)» бўлиб кетади.</div>
        <button class="btn danger" data-act="redo">♻️ Қайта тайёрлашга бериш</button></details>` : ''}`;
  }

  function stepper(o) {
    if (o.stage === CANCEL) return `<div class="card"><span class="badge b-grey">Заказ отменён</span>
      <button class="btn ghost" data-act="stage" data-v="${esc(flow()[0])}">Вернуть в работу</button></div>`;
    const n = stageNo(o);
    return `<div class="card"><label style="margin-top:0">Этап заказа · ${n} из ${flow().length}. Нажмите на нужный этап</label>
      <div class="steps">${flow().map((s, i) => `<button class="step ${i < n - 1 ? 'done' : i === n - 1 ? 'on' : ''}" data-act="stage" data-v="${esc(s)}">
        <i>${i < n - 1 ? '✓' : i + 1}</i><span>${stepLabel(s)}</span></button>`).join('')}</div>
      <button class="btn sm danger" data-act="stage" data-v="${CANCEL}">Отменить заказ</button></div>`;
  }
  const products = (o) => (o.items || []).map((i) => i.product + (i.qty > 1 ? ' ×' + i.qty : '')).join(', ');
  const opts = (list, val, empty = '—') =>
    `<option value="">${empty}</option>` + list.map((v) => `<option ${v === val ? 'selected' : ''} value="${esc(v)}">${esc(v)}</option>`).join('');
  const chips = (name, items, cur) =>
    `<div class="chips">${Object.entries(items).map(([k, v]) => `<button class="chip ${k === cur ? 'on' : ''}" data-act="${name}" data-v="${k}">${v}</button>`).join('')}</div>`;

  // ответ me / staff_save / access_decide: справочники и заявки на доступ (число — на вкладке «Ещё»)
  function setMe(res) {
    S.dicts = res.dicts; S.requests = res.requests || [];
    const b = $tabs.querySelector('[data-tab=more]');
    let n = b.querySelector('.count');
    if (!n) { n = document.createElement('span'); n.className = 'count'; b.appendChild(n); }
    n.textContent = S.requests.length || ''; n.hidden = !S.requests.length;
  }

  // ---------- навигация ----------
  function push(view) { S.stack.push(view); render(); window.scrollTo(0, 0); }
  function pop() { S.stack.pop(); render(); }
  function setTab(t) { S.tab = t; S.stack = []; render(); window.scrollTo(0, 0); }
  $tabs.addEventListener('click', (e) => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab); });
  if (tg) tg.BackButton.onClick(pop);

  async function render() {
    S.receipt = null; S.designs = []; S.files = []; S.clientHint = null; // выбранные картинки и файлы живут только на текущем экране
    const view = S.stack[S.stack.length - 1];
    S.pz = 'receipt'; // Ctrl+V идёт в чек; если поля чека нет (заказ оплачен) — paintPz переключит на дизайн
    $tabs.hidden = !!view && view.type === 'form';
    [...$tabs.children].forEach((b) => b.classList.toggle('on', b.dataset.tab === S.tab));
    if (tg) S.stack.length ? tg.BackButton.show() : tg.BackButton.hide();
    const token = (render.token = {});
    let html;
    try {
      html = view ? await VIEWS[view.type](view) : await TABS[S.tab]();
    } catch (e) {
      html = `<div class="center"><p>${esc(e.message)}</p><button class="btn ghost" data-act="reload">Повторить</button></div>`;
    }
    if (token !== render.token) return;
    // дашборд на компьютере — во всю ширину окна, разделы в несколько колонок (см. .dash в style.css)
    $app.classList.toggle('wide', !view && S.tab === 'dashboard');
    $app.innerHTML = demoBar() + html;
    paintPz();
    if ($app.querySelector('[data-zone]')) paintPaste(); // картинки раздела «Чек и дизайн» — из S.paste
    if (view && view.after) view.after();
  }

  // Дизайнер бугун нима қилди: бугунги заказлари этаплар бўйича (эҳтиёж аниқландими, дизайн тайёрми, производствами…).
  // Сервер дизайнерга фақат ўз заказларини беради (дизайнер ёки ўзи очган). Этапни босса — рўйхат шу этапга сузилади.
  async function myToday() {
    const list = (await cached('orders', range('today'))).filter((o) => o.stage !== CANCEL);
    if (!list.length) return `<div class="card mytoday"><b>${isDesigner() ? '🎨 Бугунги ишим' : '💼 Бугун олган буюртмаларим'}</b><div class="hint">Бугун ҳали заказ йўқ</div></div>`;
    const n = (s) => list.filter((o) => o.stage === s).length;
    return `<div class="card mytoday"><b>${isDesigner() ? '🎨 Бугунги ишим' : '💼 Бугун олган буюртмаларим'} · ${list.length} та заказ</b>
      <div class="chips wrap" style="margin-top:6px">${flow().filter((s) => n(s)).map((s) =>
        `<button class="chip ${S.filters.period === 'today' && S.filters.stage === s ? 'on' : ''}" data-act="mytoday" data-v="${esc(s)}">${stageNo({ stage: s })}. ${esc(s)} · <b>${n(s)}</b></button>`).join('')}
        <button class="chip" data-act="mytoday" data-v="all">Ҳаммаси · ${list.length}</button></div></div>`;
  }

  // ---------- экраны-вкладки ----------
  const TABS = {
    async orders() {
      const f = S.filters;
      const q = f.q.trim().toLowerCase().replace(/^№\s*/, '');
      // поиск идёт по всем датам: нужный заказ мог быть в прошлом месяце
      const list = await cached('orders', q ? {} : range(f.period));
      // закрытые сделки живут в «Клиентах»: здесь — только если выбран их этап или ищем
      const rows = list.filter((o) => (o.stage !== CLOSED || f.stage === CLOSED || q) &&
        STATUS_FILTERS[f.status](o) && (f.stage === 'all' || o.stage === f.stage) &&
        (!q || hit(q, [o.client, o.company, o.phone, o.instagram, String(o.id)], o.phone)))
        .sort((a, b) => (String(b.id) === q) - (String(a.id) === q)); // точный номер — первым
      const sum = rows.filter((o) => o.stage !== 'Отменён').reduce((s, o) => s + o.total, 0);
      const mine = (isDesigner() || isManager()) && !q ? await myToday() : '';
      return `<h1>Заказы</h1>${mine}
        ${chips('period', { today: 'Сегодня', yesterday: 'Вчера', day: f.period === 'day' ? '📅 ' + fmtDate(f.day) : '📅 Дата…', week: periods.week, month: periods.month, prev: periods.prev, all: periods.all }, f.period)}
        ${f.period === 'day' ? `<div class="daynav"><button class="btn sm ghost" data-act="dayshift" data-v="-1">◀</button>
          <input type="date" value="${f.day}" max="${today()}" data-input="fday"><button class="btn sm ghost" data-act="dayshift" data-v="1" ${f.day >= today() ? 'disabled' : ''}>▶</button></div>` : ''}
        ${chips('status', { all: 'Все', debt: 'С долгом', work: 'В работе', ship: 'На отправку' }, f.status)}
        ${chips('fstage', { all: 'Все этапы', ...Object.fromEntries(S.dicts.stages.map((s) => {
          const n = list.filter((o) => o.stage === s).length, no = stageNo({ stage: s });
          return [s, `${no ? no + '. ' : ''}${esc(s)} · ${n}`];
        })) }, f.stage)}
        ${canCopy() ? '<button class="btn ghost sm" data-act="copy" style="margin:0 0 8px">🖨 Копия пули (кунлик нақд)</button>' : ''}
        <input class="search" type="search" placeholder="Поиск: клиент, компания, телефон, №" value="${esc(f.q)}" data-input="q">
        <div class="hint" style="margin:0 6px 8px">${rows.length} заказов · ${money(sum)} сум${q ? ' · поиск за всё время' : ''}</div>
        <div class="list">${rows.map(orderRow).join('') || '<div class="center hint">Заказов нет</div>'}</div>
        <button class="fab" data-act="new" aria-label="Новый заказ">+</button>`;
    },

    // Чек и утверждённый дизайн: Ctrl+V (или файл) → выбрать заказ → сохранить
    async paste() {
      const P = S.paste;
      // чек — одна картинка, дизайнов — сколько угодно (P.designs)
      const zone = (k, title, hint) => `<div class="drop ${P.target === k ? 'on' : ''}" data-act="ptarget" data-v="${k}" data-zone="${k}">
        <div class="drop-head"><b>${title}</b><span class="drop-btns">
          <button class="btn sm ghost" data-act="pfile" data-v="${k}">📎 ${k === 'design' ? 'Файлы' : 'Файл'}</button>
          <button class="btn sm danger" data-act="pclear" data-v="${k}" hidden>✕</button></span></div>
        ${k === 'design' ? '<div class="designs"></div>' : '<img alt="" hidden>'}
        <div class="drop-empty hint">${hint}</div></div>`;
      let order;
      if (P.orderId) {
        const o = await cached('order', { id: P.orderId });
        const bare = o.payments.filter((p) => !p.receipt_path && !p.receipt_url); // оплаты, к которым ещё нет чека
        const to = P.payTo || 'new';
        order = `<div class="list">${orderRow(o)}</div>
          <div class="hint" style="margin:6px 6px 0">Оплачено ${money(o.paid)} из ${money(o.total)}${o.rest > 0 ? ` · <span class="red">остаток ${money(o.rest)}</span>` : ''}
            ${(o.designs || []).length ? ` · дизайнов уже ${o.designs.length}` : ''}</div>
          <button class="btn ghost" data-act="punpick">Выбрать другой заказ</button>
          <div class="card" id="payBox" style="margin-top:8px" ${P.receipt ? '' : 'hidden'}><b>Оплата по чеку</b>
            ${bare.length ? `<div class="chips wrap" style="margin-top:8px">${[['new', 'Новая оплата'],
              ...bare.map((p) => [p.id, `Без чека: ${fmtDate(p.paid_at)} · ${money(p.amount)} · ${METHODS[p.method]}`])]
              .map(([k, t]) => `<button class="chip ${String(k) === String(to) ? 'on' : ''}" data-act="payto" data-v="${k}">${esc(t)}</button>`).join('')}</div>` : ''}
            <div id="newPay" ${to === 'new' ? '' : 'hidden'}>
              ${segHtml('method', 'card')}
              <label>${K_LABEL}</label><input type="number" inputmode="decimal" placeholder="50 = 50 000" value="${o.rest > 0 ? kIn(o.rest) : ''}" id="payAmount">
              <div class="grid2"><div><label>Дата оплаты</label>${payDateField('payDate')}</div>
              <div><label>Время оплаты</label><input type="time" value="${nowTime()}" id="payTime"></div></div></div></div>`;
      } else {
        const q = (P.q || '').trim().toLowerCase();
        // без поиска хватает заказов за 60 дней (как и для «того же клиента»), все 6000+ — только для поиска
        const list = await cached('orders', q ? {} : { from: iso(new Date(Date.now() - 60 * 864e5)) });
        // без поиска — свежие заказы в работе; поиском находится любой
        const rows = (q ? list.filter((o) => hit(q, [o.client, o.company, o.phone, o.instagram, String(o.id)], o.phone))
          : list.filter((o) => o.stage !== CLOSED && o.stage !== CANCEL)).slice(0, 30);
        order = `<input class="search" type="search" placeholder="Поиск: клиент, компания, телефон, №" value="${esc(P.q || '')}" data-input="pq">
          <div class="list">${rows.map((o) => orderRow(o).replace('data-act="open"', 'data-act="ppick"')).join('') || '<div class="center hint">Ничего не нашлось</div>'}</div>`;
      }
      return `<h1>Чек и дизайн</h1>
        <p class="hint" style="margin:0 6px 10px">Скопируйте скриншот (Win+Shift+S или «Копировать» в Telegram) и нажмите <b>Ctrl+V</b> —
          картинка встанет в выделенное поле. Нажмите на другое поле, чтобы вставлять туда. На телефоне — кнопка «📎 Файл».</p>
        ${zone('receipt', '🧾 Чек оплаты', 'Ctrl+V — вставить скриншот чека')}
        ${zone('design', '🎨 Дизайн, который утвердил клиент', 'Необязательно. Нажмите сюда, затем Ctrl+V — можно несколько дизайнов подряд')}
        <h2>Заказ</h2>${order}
        <button class="btn" data-act="psave">Сохранить в заказ</button>
        <input type="file" accept="image/*" hidden data-paste="receipt"><input type="file" accept="image/*" multiple hidden data-paste="design">`;
    },

    // клиентская база: клиенты, у которых есть закрытая сделка (только руководитель)
    async clients() {
      const all = clientGroups(await cached('orders', {}));
      const q = (S.clientQ || '').trim().toLowerCase();
      const rows = all.filter((c) => !q || hit(q, [c.name, c.phone, c.instagram], c.orders.map((o) => o.phone).join(' ')));
      return `<h1>Клиенты</h1>
        <input class="search" type="search" placeholder="Поиск: имя, телефон, Instagram" value="${esc(S.clientQ || '')}" data-input="cq">
        <div class="hint" style="margin:0 6px 8px">${rows.length} клиентов · закрытые сделки на ${money(rows.reduce((s, c) => s + c.closedSum, 0))} сум</div>
        <div class="list">${rows.map((c) => `<div class="row tap" data-act="client" data-key="${esc(c.key)}">
          <div class="grow"><div class="title">${esc(c.name)}</div>
          <div class="sub">${esc(c.phone || c.instagram || '')}${c.phone || c.instagram ? ' · ' : ''}${c.orders.length} зак. · последний ${fmtDate(c.last)}</div></div>
          <div class="amt"><b>${money(c.total)}</b>${c.rest > 0 ? `<div class="red">−${money(c.rest)}</div>` : ''}</div></div>`).join('')
          || '<div class="center hint">Пока нет клиентов с закрытыми сделками</div>'}</div>`;
    },

    async debtors() {
      const list = [...(await cached('orders', { debt: true }))].sort((a, b) => a.order_date.localeCompare(b.order_date) || b.rest - a.rest);
      const total = list.reduce((s, o) => s + o.rest, 0);
      const old = list.filter((o) => daysAgo(o.order_date) > 7);
      return `<h1>Должники</h1>
        <div class="kpis">
          <div class="kpi alert"><div class="k">Всего должны</div><div class="v">${money(total)}</div></div>
          <div class="kpi"><div class="k">Заказов с долгом</div><div class="v">${list.length}</div><div class="hint">${old.length} дольше 7 дней</div></div>
        </div>
        <h2>По старшинству долга</h2>
        <div class="list">${list.map((o) => {
          const d = daysAgo(o.order_date);
          return `<div class="row tap" data-act="open" data-id="${o.id}">
            <div class="grow"><div class="title">${esc(orderName(o))}</div>
            <div class="sub">№${o.id} · ${esc(o.manager_code || '—')} · ${esc(o.phone || '')}</div></div>
            <div class="amt"><div class="red"><b>${money(o.rest)}</b></div>
            <span class="badge ${d > 7 ? 'b-red' : 'b-grey'}">${d === 0 ? 'сегодня' : d + ' дн.'}</span></div></div>`;
        }).join('') || '<div class="center hint">Должников нет 🎉</div>'}</div>`;
    },

    async dashboard() {
      const p = S.dash;
      const r = p.period === 'custom' ? { from: p.from, to: p.to } : range(p.period);
      const [list, debts, fin, stock, workers] = await Promise.all([cached('orders', r), cached('orders', { debt: true }),
        isOwner() ? cached('finance', r) : null, cached('stock', {}).catch(() => null),
        seesAll() ? cached('workers', r).catch(() => null) : null]);
      return dashboardHtml(list.filter((o) => o.stage !== 'Отменён'), debts, r, fin, stock, workers);
    },

    // роль «Расходы»: свои расходы (тот же экран, что у руководителя из дашборда)
    spend: () => VIEWS.expenses(),

    async more() {
      const u = S.user;
      let html = `<h1>Ещё</h1><div class="card"><b>${esc(u.name)}</b><div class="hint">${isOwner() ? 'Руководитель' : isRop() ? 'РОП' : isSpender() ? 'Расходы · ' + esc(u.code) : isFinance() ? 'Молиячи · ' + esc(u.code) : isCourier() ? 'Курьер · ' + esc(u.code) : isDelivery() ? 'Доставка · ' + esc(u.code) : isPrinter() ? 'Печатчи · ' + esc(u.code) : isDesigner() ? 'Дизайнер ' + esc(u.code) : 'Менеджер ' + esc(u.code)} · Telegram ID ${u.telegram_id}</div>
        <div class="hint">Версия приложения ${esc(VERSION)}</div></div>`;
      if (isPrinter()) html += `<div class="card">🖨 Цехга тушган заказлар @pechat_sotuv_bot орқали шу Telegram'га келади (файл бўлса файли билан), «✅ Печат қилинди» тугмаси билан.</div>`;
      if (isDelivery()) html += `<div class="card">${isCourier() ? "🛵 Шаҳарга (Тошкент) доставка заказлари тайёр бўлиши билан бот шу Telegram'га юборади (манзил ва харита билан). Вилоятга почта (BTS, EMU, Узпочта) — ҳар куни 16:30 да битта рўйхат, 17:00 гача почтага етказинг." : "🚚 Тўлови тўлиқ бўлган заказлар ҳақида бот шу Telegram'га хабар юборади: «Қарзи йўқ — доставка қилинг ёки мижоз ўзи олиб кетади»."}
        <div class="hint" style="margin-top:6px">Хабар келиши учун @pechat_sotuv_bot'да Start босилган бўлиши керак.</div></div>`;
      if (copySheet()) {
        const sh = copySheet(), dm = today().slice(8, 10) + '.' + today().slice(5, 7);
        const link = u.fin_sheet ? `https://docs.google.com/spreadsheets/d/${u.fin_sheet}/edit` : '';
        html += `<h2>Ойлик жадвал</h2>
        <div class="card"><div class="hint" style="margin-bottom:8px">Ўз Google-жадвалингиз ҳаволасини қўйинг. Жадвални олдин «Настройки доступа → Редактор» орқали дастур аккаунтига очинг — сақлаганда текширилади, доступ бўлмаса қайси аккаунтга очиш кераклиги ёзилади.</div>
          <input id="finLink" placeholder="https://docs.google.com/spreadsheets/d/…" value="${esc(link)}" autocomplete="off">
          <button class="btn sm" data-act="finsave" style="margin-top:6px">Сақлаш</button>
          ${link ? `<div class="hint" style="margin-top:6px"><a href="${esc(link)}" target="_blank">Жадвални очиш</a></div>` : ''}</div>
        <h2>Кунлик жадвални кўчириш</h2>
        <div class="card"><div class="hint" style="margin-bottom:8px">Кун файлидан ${sh} жадвалингизга алоҳида лист бўлиб тушади («${dm} ${sh}»). Қайта кўчирсангиз, ўша кун листи янгиланади.</div>
          <div style="display:flex;gap:6px"><input type="date" id="finDate" value="${today()}" max="${today()}"><button class="btn sm" data-act="fincopy" ${u.fin_sheet ? '' : 'disabled'}>Кўчириш</button></div></div>`;
      }
      if (isFinance()) html += `<h2>Склад</h2><button class="btn ghost" data-act="stock">Склад: перечисление и нақд →</button>`;
      if (!isOwner()) return html;
      const free = S.dicts.staff.filter((s) => s.active && !s.telegram_id).map((s) => s.code);
      if (S.requests.length) html += `<h2>Заявки на доступ</h2>${S.requests.map((r) => `
        <div class="card" data-req="${r.telegram_id}">
          <b>${esc(r.name || 'Без имени')}</b>${r.username ? ` <span class="hint">@${esc(r.username)}</span>` : ''}
          <div class="hint">Telegram ID ${r.telegram_id} · ${fmtDate(String(r.created_at).slice(0, 10))}</div>
          <div class="grid2" style="margin-top:8px"><select data-f="code">${opts(free, '', 'Код сотрудника')}</select>
            <input data-f="newcode" placeholder="или новый код" autocomplete="off"></div>
          <select data-f="role">${Object.entries(ROLE_NAMES).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>
          <div class="grid2"><button class="btn" data-act="reqok">Одобрить</button><button class="btn ghost" data-act="reqno">Отклонить</button></div>
        </div>`).join('')}`;
      html += `<h2>Сотрудники</h2><div class="list">${S.dicts.staff.map((s) => `
        <div class="row tap" data-act="staff" data-code="${esc(s.code)}">
          <div class="grow"><div class="title">${esc(s.code)} · ${esc(s.name || '')}</div>
          <div class="sub">${s.telegram_id ? 'Telegram ID ' + s.telegram_id : 'не привязан к Telegram'}${s.active ? '' : ' · отключён'}</div></div>
          <span class="badge ${s.telegram_id && s.active ? 'b-green' : 'b-grey'}">${roleBadge(s.role)}</span></div>`).join('')}</div>
        <button class="btn ghost" data-act="staff" data-code="">+ Добавить сотрудника</button>
        <p class="hint" style="margin:8px 6px">Сотрудник открывает бота, видит свой Telegram ID и присылает его вам. Вы вписываете ID здесь.</p>
        <h2>Google-таблица дня</h2>
        <div class="card"><div class="hint" style="margin-bottom:8px">Новые заказы и оплаты попадают в файл дня автоматически (папка «Продажи по дням» в Google Drive). Здесь можно заново выгрузить все заказы за дату.</div>
          <div style="display:flex;gap:6px"><input type="date" id="syncDate" value="${today()}"><button class="btn sm" data-act="sheetsync">Выгрузить</button></div></div>
        <h2>Справочники</h2>
        ${[['products', 'Продукты', 'name'], ['designers', 'Дизайнеры', 'code'], ['sources', 'Источники', 'name'],
          ['expense_categories', 'Виды расходов', 'name']].map(([k, t, f]) => `
          <div class="card"><b>${t}</b><div class="hint" style="margin:4px 0 8px">${S.dicts[k].map((x) => esc(x[f])).join(' · ')}</div>
          <div style="display:flex;gap:6px"><input placeholder="Новое значение" data-dict="${k}"><button class="btn sm" data-act="dict" data-kind="${k}">Добавить</button></div></div>`).join('')}`;
      return html;
    },
  };

  // Один клиент = один телефон (последние 9 цифр); без телефона — Instagram, иначе имя.
  // В базу попадают клиенты, у которых есть хотя бы одна закрытая сделка; в карточке — все их заказы.
  function clientGroups(list) {
    const m = new Map();
    list.forEach((o) => {
      const digits = String(o.phone || '').replace(/\D/g, '').slice(-9);
      const key = digits.length === 9 ? 'p' + digits : o.instagram ? 'i' + o.instagram.toLowerCase()
        : 'n' + String(o.client || o.company || '').trim().toLowerCase();
      if (key === 'n') return;
      const c = m.get(key) || { key, orders: [] };
      c.orders.push(o); m.set(key, c);
    });
    return [...m.values()].filter((c) => c.orders.some((o) => o.stage === CLOSED)).map((c) => {
      const os = c.orders.sort((a, b) => b.order_date.localeCompare(a.order_date) || b.id - a.id);
      const live = os.filter((o) => o.stage !== CANCEL), pick = (f) => (os.find((o) => o[f]) || {})[f];
      // «(из Instagram)» из старого Excel — не имя; тогда показываем компанию / текст печати
      const realName = (os.find((o) => o.client && !/^\(.*\)$/.test(o.client.trim())) || {}).client;
      return { ...c, name: realName || pick('company') || pick('client') || 'Без имени', phone: pick('phone'), instagram: pick('instagram'),
        last: os[0].order_date, total: live.reduce((s, o) => s + o.total, 0), rest: live.reduce((s, o) => s + Math.max(0, o.rest), 0),
        closedSum: os.filter((o) => o.stage === CLOSED).reduce((s, o) => s + o.total, 0) };
    }).sort((a, b) => b.last.localeCompare(a.last));
  }

  const open = (o) => o.stage !== flow()[flow().length - 1] && o.stage !== CANCEL;
  const STATUS_FILTERS = {
    all: () => true,
    debt: (o) => o.rest > 0 && o.stage !== 'Отменён',
    work: open,
    ship: (o) => open(o) && (o.delivery_type === 'Ташкент' || o.delivery_type === 'Область'),
  };

  const orderRow = (o) => `<div class="row tap" data-act="open" data-id="${o.id}">
    <div class="grow"><div class="title">${esc(orderName(o))}</div>
    <div class="sub">№${o.id} · ${fmtDate(o.order_date)} · ${esc(o.manager_code || '—')} · ${esc(products(o))}</div>
    ${deliveryText(o) ? `<div class="sub">${esc(deliveryText(o))}${o.tracking ? ' · трек ' + esc(o.tracking) : ''}</div>` : ''}
    ${pips(o)}</div>
    <div class="amt"><div><b>${money(o.total)}</b></div>${payBadge(o)}</div></div>`;

  function group(list, key, val = (o) => o.total) {
    const m = new Map();
    list.forEach((o) => { const k = (typeof key === 'function' ? key(o) : o[key]) || 'Не указан'; const g = m.get(k) || { k, n: 0, sum: 0, paid: 0, rest: 0 };
      g.n++; g.sum += val(o); g.paid += o.paid; g.rest += o.rest; m.set(k, g); });
    return [...m.values()].sort((a, b) => b.sum - a.sum);
  }
  const bars = (rows, fmt) => {
    const max = Math.max(1, ...rows.map((r) => r.sum));
    return `<div class="list">${rows.map((r) => `<div class="row" style="display:block">
      <div style="display:flex;justify-content:space-between;gap:8px"><span>${esc(r.k)}</span><span class="amt">${fmt(r)}</span></div>
      <div class="bar"><i style="width:${(r.sum / max) * 100}%"></i></div></div>`).join('') || '<div class="center hint">Нет данных</div>'}</div>`;
  };

  // Деньги за период: поступило (оплаты по дате оплаты) − расходы = прибыль. Только руководителю.
  function financeHtml(fin) {
    if (!fin) return '';
    const inc = fin.payments.reduce((s, x) => s + Number(x.amount), 0);
    const out = fin.expenses.reduce((s, x) => s + Number(x.amount), 0);
    const profit = inc - out;
    const byCat = group(fin.expenses.map((e) => ({ ...e, paid: 0, rest: 0 })), 'category', (e) => Number(e.amount));
    return `<h2>Деньги за период</h2>
      <div class="kpis">
        <div class="kpi"><div class="k">Поступило</div><div class="v green">${money(inc)}</div><div class="hint">${fin.payments.length} оплат</div></div>
        <div class="kpi tap" data-act="expenses"><div class="k">Расходы →</div><div class="v red">${money(out)}</div><div class="hint">${fin.expenses.length} записей</div></div>
        <div class="kpi wide"><div class="k">Прибыль (поступило − расходы)</div><div class="v ${profit < 0 ? 'red' : 'green'}">${money(profit)} сум</div></div>
      </div>
      ${byCat.length ? bars(byCat, (g) => `${money(g.sum)} · ${g.n}`) : ''}
      <button class="btn ghost" data-act="expense">+ Добавить расход</button>`;
  }

  // Ходимлар: печатчики, кесувчилар, доставка — сколько сделали за период и за сколько (медиана), что сейчас ждёт
  const durFmt = (m) => (m == null ? '—' : m < 60 ? `${m} дақ` : m < 1440 ? `${Math.floor(m / 60)} соат${m % 60 ? ' ' + (m % 60) + ' дақ' : ''}` : `${Math.floor(m / 1440)} кун ${Math.floor((m % 1440) / 60)} соат`);
  // Брак (қайта тайёрлаш): нечта, кимнинг айби; дизайнерга — даврдаги заказлари сонига нисбатан фоизи
  function brakHtml(redos, list) {
    const FA = { designer: 'Дизайнер', printer: 'Цех (печат)', client: 'Мижоз ўзгартирди', other: 'Бошқа' };
    if (!redos.length) return `<h2>Брак</h2><div class="card hint">Бу даврда брак йўқ</div>`;
    const by = (f) => { const m = new Map(); redos.forEach((r) => { const k = f(r); m.set(k, (m.get(k) || 0) + 1); }); return [...m].sort((a, b) => b[1] - a[1]); };
    const ordersOf = (code) => list.filter((o) => [o.designer_code, o.designer2_code].some((c) => c && String(c).toUpperCase() === String(code).toUpperCase())).length;
    const des = by((r) => (r.fault === 'designer' ? r.fault_code || '—' : null)).filter(([k]) => k);
    return `<h2>Брак · ${redos.length} та</h2>
      ${bars(by((r) => FA[r.fault] || r.fault).map(([k, n]) => ({ k, sum: n })), (g) => `<b>${g.sum}</b> та`)}
      ${des.length ? `<h3 style="margin:14px 6px 6px;font-size:15px">Дизайнер айби</h3>${bars(des.map(([k, n]) => ({ k, sum: n, of: ordersOf(k) })),
        (g) => `<b>${g.sum}</b> брак${g.of ? ` · ${g.of} заказдан ${Math.round((g.sum / g.of) * 1000) / 10}%` : ''}`)}` : ''}
      <h3 style="margin:14px 6px 6px;font-size:15px">Охирги браклар</h3>
      <div class="list">${redos.slice(0, 15).map((r) => `<div class="row tap" data-act="open" data-id="${r.order_id}"><div class="grow">№${r.order_id} · <b>${esc(FA[r.fault] || r.fault)}${r.fault_code ? ' ' + esc(r.fault_code) : ''}</b>
        <div class="sub">${fmtDate(r.created_at.slice(0, 10))} · ${esc(r.reason || '')}</div></div></div>`).join('')}</div>`;
  }

  function workersHtml(w) {
    if (!w) return '';
    const block = (title, rows, unit, from) => `<h3 style="margin:14px 6px 6px;font-size:15px">${title}</h3>${rows.length ? bars(rows.map((g) => ({ ...g, k: g.name, sum: g.n })),
      (g) => `<b>${g.n}</b> ${unit} · ${durFmt(g.median_min)}${Object.keys(g.what || {}).length > 1 ? `<div class="hint">${Object.entries(g.what).map(([c, n]) => `${esc(c)} ${n}`).join(' · ')}</div>` : ''}`)
      : `<div class="card hint">${from ? `Ҳали маълумот йўқ — ${from} дан ёзиб борилади` : 'Бу даврда йўқ'}</div>`}`;
    const wait = w.waiting.filter((x) => x.n);
    return `<h2>Ходимлар</h2>
      ${wait.length ? `<div class="kpis">${wait.map((x) => `<div class="kpi alert"><div class="k">${esc(x.label)}</div><div class="v">${x.n}</div>
        <div class="hint">энг эскиси ${durFmt(x.oldest_min)}${Object.keys(x.by).length ? '<br>' + Object.entries(x.by).map(([c, n]) => `${esc(c)} ${n}`).join(' · ') : ''}</div></div>`).join('')}</div>`
        : '<div class="card hint">Ҳозир ҳеч нарса кутиб турмаяпти ✅</div>'}
      ${block('🖨 Печатчилар', w.printers, 'та печат', '')}
      ${block('✂️ Кесувчилар', w.cutters, 'та кесди', '')}
      ${block('🚚 Доставка', w.delivery, 'та кетди', fmtDate(w.delivery_since))}
      <p class="hint" style="margin:6px">Вақт — ўртача (медиана): печат — заказ цехга тушгандан, кесиш — печатдан, доставка — «тайёр» бўлгандан кейин. Тун ҳам ҳисобга киради.</p>`;
  }

  // ---------- склад ----------
  const qtyFmt = (n) => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
  const isLow = (r) => r.stock !== null && r.min_qty !== null && Number(r.stock) < Number(r.min_qty);
  // сначала то, что заканчивается, потом остальное со складом, в конце — где склад не ведётся
  const stockOrder = (a, b) => (isLow(b) - isLow(a)) || ((a.stock === null) - (b.stock === null))
    || (isLow(a) ? a.stock / a.min_qty - b.stock / b.min_qty : 0) || (a.sort - b.sort) || a.product.localeCompare(b.product);
  const stockRow = (r) => `<div class="row tap" data-act="stockitem" data-v="${esc(r.product)}">
    <div class="grow"><div class="title">${esc(r.product)}</div>
    <div class="sub">${r.stock === null ? 'склад не ведётся' : r.min_qty !== null ? 'минимум ' + qtyFmt(r.min_qty) : 'минимум не задан'}</div></div>
    <div class="amt"><b class="${isLow(r) ? 'red' : ''}">${r.stock === null ? '—' : qtyFmt(r.stock)}</b>${r.stock === null ? '' : `<div class="sub">П ${qtyFmt(r.stock_t)} · Н ${qtyFmt(r.stock_c)}</div>`}${isLow(r) ? '<div><span class="badge b-red">мало</span></div>' : ''}</div></div>`;
  function stockHtml(rows) {
    if (!rows) return '';
    const kept = rows.filter((r) => r.stock !== null), low = kept.filter(isLow).sort(stockOrder);
    return `<h2>Склад${low.length ? ` · <span class="red">мало осталось: ${low.length}</span>` : ''}</h2>
      ${low.length ? `<div class="list">${low.map(stockRow).join('')}</div>`
        : `<div class="card hint">${kept.length ? `Всего хватает · на складе ${kept.length} товаров` : 'Склад ещё не заполнен — внесите остатки на начало месяца'}</div>`}
      <button class="btn ghost" data-act="stock">Склад: все товары →</button>`;
  }

  // раздел дашборда: на компьютере разделы встают колонками и не разрываются
  const sec = (html) => (html ? `<section>${html}</section>` : '');
  function dashboardHtml(list, debts, r, fin, stock, workers) {
    const p = S.dash;
    const sum = list.reduce((s, o) => s + o.total, 0), paid = list.reduce((s, o) => s + o.paid, 0);
    const priced = list.filter((o) => o.total > 0).length; // заказы из amoCRM без суммы не портят средний чек
    const debtAll = debts.reduce((s, o) => s + o.rest, 0);
    const items = list.flatMap((o) => o.items.map((i) => ({ ...i, order_id: o.id })));
    const prod = new Map();
    items.forEach((i) => { const g = prod.get(i.product) || { k: i.product, orders: new Set(), qty: 0, sum: 0 }; g.orders.add(i.order_id); g.qty += Number(i.qty); g.sum += Number(i.amount); prod.set(i.product, g); });
    const pays = Object.entries(METHODS).map(([m, t]) => ({ k: t, sum: list.reduce((s, o) => s + (o['paid_' + m] || 0), 0) }));
    const payTotal = pays.reduce((s, x) => s + x.sum, 0) || 1;
    // по дням
    const byDay = new Map(); list.forEach((o) => byDay.set(o.order_date, (byDay.get(o.order_date) || 0) + o.total));
    const from = r.from || [...byDay.keys()].sort()[0] || today(), to = r.to || today();
    const days = []; for (let d = from; d <= to && days.length < 62; d = addDays(d, 1)) days.push([d, byDay.get(d) || 0]);
    const dmax = Math.max(1, ...days.map((d) => d[1]));
    const mgr = group(list, 'manager_code');

    return `<h1 class="dash-h1">Дашборд${onDesktop() ? `<button class="btn sm ghost" data-act="fullscreen">${tg.isFullscreen ? '✕ Свернуть' : '⛶ На весь экран'}</button>` : ''}</h1>
      ${chips('dperiod', { ...periods, custom: 'Период…' }, p.period)}
      ${p.period === 'custom' ? `<div class="grid2" style="margin-bottom:10px"><input type="date" value="${p.from}" data-input="dfrom"><input type="date" value="${p.to}" data-input="dto"></div>` : ''}
      <div class="dash"><div class="kpis dash-top">
        <div class="kpi"><div class="k">Заказов</div><div class="v">${list.length}</div></div>
        <div class="kpi"><div class="k">Средний чек</div><div class="v">${money(priced ? sum / priced : 0)}</div></div>
        <div class="kpi wide"><div class="k">Сумма заказов</div><div class="v">${money(sum)} сум</div>
          <div class="bar"><i class="paid" style="width:${sum ? (paid / sum) * 100 : 0}%"></i><i class="rest" style="width:${sum ? ((sum - paid) / sum) * 100 : 0}%"></i></div>
          <div class="hint" style="margin-top:4px"><span class="green">получено ${money(paid)}</span> · <span class="red">не получено ${money(sum - paid)}</span> · собрано ${sum ? Math.round((paid / sum) * 100) : 0}%</div></div>
        <div class="kpi wide alert tap" data-act="tab" data-v="debtors"><div class="k">Долг всего, за всё время →</div><div class="v">${money(debtAll)} сум</div><div class="hint">${debts.length} заказов</div></div>
      </div>
      <div class="dash-cols">
      ${sec(stockHtml(stock))}
      ${sec(financeHtml(fin))}
      ${sec(workersHtml(workers))}
      ${workers && workers.redos ? sec(brakHtml(workers.redos, list)) : ''}
      ${seesAll() ? `<section><h2>Менеджеры</h2><div class="list">${mgr.map((g) => `<div class="row" style="display:block">
          <div style="display:flex;justify-content:space-between"><b>${esc(g.k)}</b><span class="amt"><b>${money(g.sum)}</b> · ${g.n} зак.</span></div>
          <div class="bar"><i class="paid" style="width:${g.sum ? (g.paid / g.sum) * 100 : 0}%"></i><i class="rest" style="width:${g.sum ? (g.rest / g.sum) * 100 : 0}%"></i></div>
          <div class="hint" style="margin-top:3px">собрано ${g.sum ? Math.round((g.paid / g.sum) * 100) : 0}% · <span class="red">не получено ${money(g.rest)}</span></div></div>`).join('') || '<div class="center hint">Нет данных</div>'}</div></section>` : ''}
      <section><h2>Этапы заказов</h2>${bars(flow().map((s) => { const g = list.filter((o) => o.stage === s); return { k: `${stageNo({ stage: s })}. ${s}`, sum: g.length, total: g.reduce((a, o) => a + o.total, 0) }; }),
        (g) => `${g.sum} зак. · ${money(g.total)}`)}</section>
      <section><h2>Продажи по дням</h2>
      <div class="card"><div class="days">${days.map(([d, v]) => `<div title="${fmtDate(d)}: ${money(v)}" style="height:${(v / dmax) * 100}%"></div>`).join('')}</div>
        <div class="days-labels"><span>${fmtDate(from).slice(0, 5)}</span><span>${fmtDate(to).slice(0, 5)}</span></div></div></section>
      <section><h2>Продукты</h2>
      <div class="kpis" style="margin-bottom:8px">
        <div class="kpi"><div class="k">Продуктов в заказе, в среднем</div><div class="v">${list.length ? (items.length / list.length).toFixed(1).replace('.', ',') : 0}</div></div>
        <div class="kpi"><div class="k">Заказов с 2+ продуктами</div><div class="v">${list.filter((o) => o.items.length > 1).length}</div></div>
      </div>${bars([...prod.values()].sort((a, b) => b.sum - a.sum), (g) => `${money(g.sum)} · ${g.orders.size} зак. · ${g.qty} шт.`)}</section>
      <section><h2>Источники клиентов</h2>${bars(group(list, 'source'), (g) => `${money(g.sum)} · ${g.n} зак.`)}</section>
      <section><h2>Дизайнеры</h2>${bars(group(list.flatMap((o) => (o.designer2_code ? [o, { ...o, designer_code: o.designer2_code }] : [o])), 'designer_code'),
        (g) => `${money(g.sum)} · ${g.n} зак.`)}
      ${list.some((o) => o.designer2_code) ? '<div class="hint" style="margin:4px 6px 0">Заказ с двумя дизайнерами засчитан обоим</div>' : ''}</section>
      <section><h2>Доставка</h2>${bars(group(list, (o) => DELIVERY[o.delivery_type] || 'Не указано'), (g) => `${g.n} зак. · ${money(g.sum)}`)}</section>
      ${(() => { const reg = list.filter((o) => o.delivery_type === 'Область');
        return reg.length ? `<section><h2>Отправки по областям</h2>${bars(group(reg, 'delivery_region'), (g) => `${g.n} зак. · ${money(g.sum)}`)}</section>
          <section><h2>Службы доставки</h2>${bars(group(list.filter((o) => o.delivery_service), 'delivery_service'), (g) => `${g.n} зак.`)}</section>` : ''; })()}
      <section><h2>Способы оплаты</h2>${bars(pays.filter((x) => x.sum), (g) => `${money(g.sum)} · ${Math.round((g.sum / payTotal) * 100)}%`)}</section>
      </div></div>
      <p class="hint" style="margin:10px 6px">Отменённые заказы не учитываются. Период считается по дате заказа.</p>`;
  }

  // ---------- вложенные экраны ----------
  const VIEWS = {
    // копия: кунига бир марта — кунлик нақд жами, нечта копия эмас
    async copy(v) {
      const r = await call('copy_get', { date: v.date || today() }, { quiet: true });
      return `<h1>🖨 Копия пули</h1>
        <div class="card"><div class="hint" style="margin-bottom:8px">Иш тугагач, кун бўйи копиядан тушган нақд пулнинг жамини киритинг. Нечта копия — шарт эмас.
          Кунига битта ёзув: қайта киритсангиз сумма алмашади, 0 — ўчади. Кунлик жадвалда «налич»га тушади, заказлар рўйхатида кўринмайди.</div>
          <label style="margin-top:0">Сана</label><input type="date" value="${r.date}" max="${today()}" data-input="copydate">
          <label>${K_LABEL}</label><input type="number" inputmode="decimal" min="0" placeholder="50 = 50 000" value="${r.amount ? kIn(r.amount) : ''}" id="copyAmount">
          <div class="hint" style="margin:6px 0">${r.amount ? `Ҳозир киритилган: <b>${money(r.amount)} сум</b>` : 'Бу кунга ҳали киритилмаган'}</div>
          <button class="btn" data-act="copysave">Сақлаш</button></div>
        ${(r.history || []).length ? `<h2>Охирги 31 кун · ${money(r.history.reduce((a, h) => a + h.amount, 0))} сум</h2>
          <div class="list">${r.history.map((h) => `<div class="row tap" data-act="copyday" data-v="${h.date}"><div class="grow">${fmtDate(h.date)}${h.by ? `<div class="sub">${esc(h.by)}</div>` : ''}</div>
          <div class="amt">${money(h.amount)}</div></div>`).join('')}</div>` : ''}`;
    },
    // выбор второго заказа того же клиента, который вольётся в этот
    async merge(v) {
      const list = await cached('orders', {});
      const me = list.find((o) => o.id === v.id);
      if (!me) return '<div class="center hint">Заказ не найден</div>';
      const nm =(s) => String(s || '').trim().toLowerCase();
      const same = (o) => (phone9(me).length === 9 && phone9(o) === phone9(me)) || (me.instagram && nm(o.instagram) === nm(me.instagram))
        || [me.client, me.company].some((x) => nm(x) && !/^\(.*\)$/.test(x.trim()) && [o.client, o.company].some((y) => nm(y) === nm(x)));
      const others = list.filter((o) => o.id !== me.id);
      const similar = others.filter(same);
      const q = (S.mergeQ || '').trim().toLowerCase().replace(/^№\s*/, '');
      // точный номер заказа — первым, иначе «15» тонет среди №115, №1500…
      const found = q ? others.filter((o) => !similar.includes(o) &&
        hit(q, [o.client, o.company, o.phone, o.instagram, String(o.id)], o.phone))
        .sort((a, b) => (String(b.id) === q) - (String(a.id) === q)).slice(0, 30) : [];
      const pickRow = (o) => orderRow(o).replace('data-act="open"', `data-act="mergepick"`);
      return `<h1>Объединить с №${me.id}</h1>
        <p class="hint" style="margin:0 6px 10px">Выберите второй заказ этого клиента. Его продукты и оплаты перейдут в №${me.id},
          а сам он исчезнет из списков. Сделки в amoCRM не меняются.</p>
        <h2>Похожие заказы</h2>
        <div class="list">${similar.map(pickRow).join('') || '<div class="row hint">Похожих заказов не нашлось — найдите через поиск</div>'}</div>
        <h2>Поиск</h2>
        <input class="search" type="search" placeholder="Клиент, телефон, Instagram или №" value="${esc(S.mergeQ || '')}" data-input="mq">
        <div class="list">${found.map(pickRow).join('')}</div>`;
    },

    // карточка клиента: контакты, итоги и все его заказы
    async client(v) {
      const c = clientGroups(await cached('orders', {})).find((x) => x.key === v.key);
      if (!c) return '<div class="center hint">Клиент не найден</div>';
      const info = [['Телефон', c.phone ? `<a href="tel:${esc(c.phone.replace(/\s/g, ''))}">${esc(c.phone)}</a>` : ''],
        ['Instagram', c.instagram ? `<a href="${esc(igUrl(c.instagram))}" data-act="link">${esc(c.instagram)}</a>` : ''],
        ['Компания', (c.orders.find((o) => o.company) || {}).company ? esc(c.orders.find((o) => o.company).company) : '']]
        .filter(([, x]) => x).map(([k, x]) => `<div class="row"><span class="hint" style="width:96px;flex:none">${k}</span><span class="grow">${x}</span></div>`).join('');
      return `<h1>${esc(c.name)}</h1>
        ${info ? `<div class="list">${info}</div>` : ''}
        <div class="kpis" style="margin-top:8px">
          <div class="kpi"><div class="k">Заказов</div><div class="v">${c.orders.length}</div></div>
          <div class="kpi"><div class="k">На сумму</div><div class="v">${money(c.total)}</div>${c.rest > 0 ? `<div class="hint red">долг ${money(c.rest)}</div>` : ''}</div>
        </div>
        <button class="btn" data-act="repeat" data-id="${c.orders[0].id}">🔁 Повторить последний заказ (№${c.orders[0].id})</button>
        <h2>Заказы клиента</h2>
        <div class="list">${c.orders.map(orderRow).join('')}</div>`;
    },

    // склад: все товары, сначала то, что заканчивается
    async stock() {
      const rows = [...(await cached('stock', {}))].sort(stockOrder);
      const q = (S.stockQ || '').trim().toLowerCase();
      const shown = rows.filter((r) => !q || r.product.toLowerCase().includes(q));
      const low = rows.filter(isLow).length;
      return `<h1>Склад</h1>
        ${isOwner() ? `<div class="grid2"><button class="btn" style="margin:0" data-act="stockin" data-v="in">+ Приход товара</button>
          <button class="btn ghost" style="margin:0" data-act="stockin" data-v="out">− Списание</button></div>
          <button class="btn ghost" data-act="stockcount">Остатки на начало месяца и минимумы</button>` : ''}
        ${(() => { const k = rows.filter((r) => r.stock !== null), sum = (f) => k.reduce((a, r) => a + Number(r[f]), 0);
          return k.length ? `<div class="kpis"><div class="kpi"><div class="k">Перечисление</div><div class="v">${qtyFmt(sum('stock_t'))}</div></div>
            <div class="kpi"><div class="k">Нақд</div><div class="v">${qtyFmt(sum('stock_c'))}</div></div>
            <div class="kpi"><div class="k">Всего</div><div class="v">${qtyFmt(sum('stock'))}</div></div></div>` : ''; })()}
        <h2>${rows.filter((r) => r.stock !== null).length} товаров на складе${low ? ` · <span class="red">мало осталось: ${low}</span>` : ''}</h2>
        <input class="search" type="search" placeholder="Поиск товара" value="${esc(S.stockQ || '')}" data-input="sq">
        <div class="list">${shown.map(stockRow).join('') || '<div class="center hint">Ничего не нашлось</div>'}</div>
        <p class="hint" style="margin:10px 6px">Остаток = на начало месяца + приход − списание − продано в заказах.
          Заказ уменьшает склад сразу при сохранении, отменённый заказ возвращает товар.
          П — перечисление, Н — нақд. Продажа по перечислению или терминалу уменьшает П, остальные оплаты
          (нақд, карта, Click, Payme, QK) и неоплаченное — Н; заказ со смешанной оплатой делится по суммам.
          Когда остаток опускается ниже минимума, бот пишет в группу «Pechat24 operator».</p>`;
    },

    // один товар: из чего сложился остаток, минимум, история
    async stockitem(v) {
      const r = await cached('stock_item', { product: v.product });
      const line = (t, n, cls = '') => `<div class="total-line"><span>${t}</span><span class="${cls}">${n}</span></div>`;
      return `<h1>${esc(r.product)}</h1>
        <div class="kpis"><div class="kpi ${isLow(r) ? 'alert' : ''} wide"><div class="k">Остаток сейчас</div>
          <div class="v">${r.stock === null ? '—' : qtyFmt(r.stock) + ' шт.'}</div>
          <div class="hint">${r.stock === null ? 'Склад по этому товару не ведётся — внесите остаток на начало месяца или приход'
            : r.min_qty !== null ? (isLow(r) ? 'меньше минимума ' : 'минимум ') + qtyFmt(r.min_qty) : 'минимум не задан'}</div></div></div>
        ${r.stock === null ? '' : (() => {
          const c = (a, b) => qtyFmt(Number(a) - Number(b));
          const soldT = Number(r.sold_t) + Number(r.shifted), soldC = Number(r.sold) - soldT;
          const tl = (t, a, b, sum, cls = '') => `<div class="srow s4"><span>${t}</span><b class="${cls}">${a}</b><b class="${cls}">${b}</b><b class="${cls}">${sum}</b></div>`;
          return `<div class="card" style="margin-top:8px"><div class="srow s4 hint"><span></span><span>Перечисл.</span><span>Нақд</span><span>Всего</span></div>
          ${tl(r.opening ? `На начало, ${fmtDate(r.base_date)}` : `С ${fmtDate(r.base_date)}`, qtyFmt(r.opening_t), c(r.opening, r.opening_t), qtyFmt(r.opening))}
          ${tl('Приход', '+' + qtyFmt(r.incoming_t), '+' + c(r.incoming, r.incoming_t), '+' + qtyFmt(r.incoming), 'green')}
          ${Number(r.outgoing) ? tl('Списание', '−' + qtyFmt(r.outgoing_t), '−' + c(r.outgoing, r.outgoing_t), '−' + qtyFmt(r.outgoing), 'red') : ''}
          ${tl('Продано в заказах', '−' + qtyFmt(soldT), '−' + qtyFmt(soldC), '−' + qtyFmt(r.sold), 'red')}
          ${Number(r.shifted) ? `<div class="hint">в том числе переведено бухгалтером с нақд на перечисление: ${qtyFmt(r.shifted)}</div>` : ''}
          ${tl('<b>Остаток</b>', qtyFmt(r.stock_t), qtyFmt(r.stock_c), qtyFmt(r.stock), Number(r.stock_t) < 0 || Number(r.stock_c) < 0 ? 'red' : '')}</div>`; })()}
        ${r.stock !== null && (isOwner() || isFinance()) ? (() => {
          const days = (r.sales || []).map((d) => ({ ...d, cash: Number(d.sold) - Number(d.sold_t) - Number(d.shifted) }));
          const can = days.filter((d) => d.cash > 0.0001);
          return `<h2>Продажи по дням</h2><div class="card"><div class="srow s4 hint"><span>День</span><span>Перечисл.</span><span>Нақд</span><span>Всего</span></div>
            ${days.slice(0, 31).map((d) => `<div class="srow s4"><span>${fmtDate(d.day)}</span><span>${qtyFmt(Number(d.sold_t) + Number(d.shifted))}${Number(d.shifted) ? ` <span class="hint">(+${qtyFmt(d.shifted)})</span>` : ''}</span>
              <span>${qtyFmt(d.cash)}</span><span>${qtyFmt(d.sold)}</span></div>`).join('') || '<div class="hint">Продаж пока не было</div>'}</div>
            <h2>Нақд → перечисление</h2><div class="card"><div class="hint">Часть проданного за нақд / карту в этот день считать проданной по перечислению.
              Перечисление уменьшится, нақд вырастет. Можно, пока остаток перечисления не меньше нуля (сейчас ${qtyFmt(r.stock_t)}).</div>
              ${can.length && Number(r.stock_t) > 0 ? `<div style="display:flex;gap:6px;margin-top:8px"><select id="shDay">${can.map((d) => `<option value="${d.day}">${fmtDate(d.day)} · нақд ${qtyFmt(d.cash)}</option>`).join('')}</select>
                <input type="number" inputmode="decimal" min="0" id="shQty" placeholder="шт." style="max-width:90px">
                <button class="btn sm" data-act="shiftsave">Перевести</button></div>`
                : `<div class="hint" style="margin-top:6px">${Number(r.stock_t) > 0 ? 'Нет продаж за нақд, которые можно перевести' : 'Остаток перечисления 0 — переводить нечего'}</div>`}</div>`; })() : ''}
        ${isOwner() ? `<h2>Минимум</h2><div class="card"><div class="hint">Когда остаток станет меньше — сигнал на дашборде и в Telegram.
            Хорошо продаётся — 50, медленно — 10.</div>
          <div style="display:flex;gap:6px;margin-top:8px"><input type="number" inputmode="numeric" id="minQty" value="${r.min_qty ?? ''}" placeholder="не задан">
            <button class="btn sm ghost" data-act="minset" data-v="50">50</button><button class="btn sm ghost" data-act="minset" data-v="10">10</button>
            <button class="btn sm" data-act="minsave">Сохранить</button></div></div>` : ''}
        <h2>Приход и списание</h2>
        <div class="list">${r.moves.map((m) => `<div class="row"><div class="grow">${m.kind === 'shift' ? 'Нақд → перечисление' : (m.kind === 'in' ? 'Приход' : 'Списание') + (m.pay === 'transfer' ? ' · перечисление' : ' · нақд')}
            <div class="sub">${fmtDate(m.moved_at)}${m.comment ? ' · ' + esc(m.comment) : ''}</div></div>
          <div class="amt ${m.kind === 'in' ? 'green' : m.kind === 'shift' ? '' : 'red'}"><b>${m.kind === 'in' ? '+' : m.kind === 'shift' ? '' : '−'}${qtyFmt(m.qty)}</b></div>
          ${isOwner() || (isFinance() && m.kind === 'shift') ? `<button class="btn sm danger" data-act="movedel" data-id="${m.id}">✕</button>` : ''}</div>`).join('')
          || '<div class="row hint">Пока не было</div>'}</div>
        ${r.counts.length ? `<h2>Остатки на начало месяца</h2><div class="list">${r.counts.map((c) => `<div class="row"><span class="grow">${fmtDate(c.month)}</span>
          <span class="amt">П ${qtyFmt(c.qty_t)} · Н ${qtyFmt(c.qty)} · <b>${qtyFmt(Number(c.qty) + Number(c.qty_t))}</b></span></div>`).join('')}</div>` : ''}`;
    },

    // приход нового товара или списание: несколько товаров за раз
    async stockin(v) {
      const out = v.kind === 'out';
      v.after = () => { if (!document.querySelector('#moveItems .mv')) ACTS.mvadd(); };
      return `<h1>${out ? 'Списание' : 'Приход товара'}</h1>
        <div class="card">
          <label style="margin-top:0">Дата</label><input type="date" id="mvDate" value="${today()}">
          <label>${out ? 'Списать с остатка' : 'Товар куплен'}</label>
          <select id="mvPay"><option value="cash">Нақд</option><option value="transfer">Перечисление</option></select>
          <label>Товары</label><div id="moveItems"></div>
          <button class="btn sm ghost" style="margin-top:8px" data-act="mvadd">+ Ещё товар</button>
          <div class="hint" style="margin-top:6px">Нового товара нет в списке? Добавьте его на странице «Остатки на начало месяца и минимумы».</div>
          <label>Комментарий</label><input id="mvComment" placeholder="${out ? 'брак, образец…' : 'поставщик, накладная…'}" autocomplete="off">
        </div>
        <button class="btn" data-act="mvsave">${out ? 'Списать' : 'Сохранить приход'}</button>`;
    },

    // остатки на начало месяца и минимумы — одним списком по всем товарам
    async stockcount(v) {
      const month = v.month || today().slice(0, 7);
      const rows = [...(await cached('stock', {}))].sort((a, b) => (a.sort - b.sort) || a.product.localeCompare(b.product));
      const draft = v.draft || {}; // уже вписанное, пока добавляли новый товар
      const val = (r, f, def) => (draft[r.product] && draft[r.product][f] !== undefined ? draft[r.product][f] : def);
      return `<h1>Остатки на начало месяца</h1>
        <div class="card"><label style="margin-top:0">Месяц</label><input type="month" value="${month}" data-input="scmonth">
          <div class="hint" style="margin-top:8px">Пересчитайте товар и впишите, сколько было на 1-е число: отдельно купленное по перечислению и за нақд.
            Если оба поля пустые — остаток не меняется; одно пустое — считается 0.
            Минимум: когда остаток станет меньше, придёт сигнал (хорошо продаётся — 50, медленно — 10).</div></div>
        <div class="card"><div class="srow s4 hint"><span>Товар</span><span>Перечисл.</span><span>Нақд</span><span>Минимум</span></div>
          ${rows.map((r) => { const cur = r.base_date === month + '-01', n = (x) => qtyFmt(x).replace(',', '.');
            return `<div class="srow s4" data-product="${esc(r.product)}"><span>${esc(r.product)}${r.stock === null ? '' : `<div class="hint">сейчас П ${qtyFmt(r.stock_t)} · Н ${qtyFmt(r.stock_c)}</div>`}</span>
            <input type="number" inputmode="numeric" min="0" data-f="qty_t" value="${esc(val(r, 'qty_t', cur ? n(r.opening_t) : ''))}">
            <input type="number" inputmode="numeric" min="0" data-f="qty" value="${esc(val(r, 'qty', cur ? n(Number(r.opening) - Number(r.opening_t)) : ''))}">
            <input type="number" inputmode="numeric" min="0" data-f="min" value="${esc(val(r, 'min', r.min_qty ?? ''))}" data-orig="${r.min_qty ?? ''}"></div>`; }).join('')}
          <label>Товара нет в списке? Добавьте его</label>
          <div style="display:flex;gap:6px"><input id="newProduct" placeholder="Название, например R45" autocomplete="off">
            <button class="btn sm" data-act="stockadd">Добавить</button></div></div>
        <button class="btn" data-act="scsave">Сохранить</button>`;
    },

    // все расходы за период дашборда
    async expenses() {
      const r = S.dash.period === 'custom' ? { from: S.dash.from, to: S.dash.to } : range(S.dash.period);
      const { expenses } = await cached(isSpender() || isRop() ? 'my_expenses' : 'finance', r);
      const who = Object.fromEntries(S.dicts.staff.filter((s) => s.telegram_id).map((s) => [String(s.telegram_id), s.name || s.code]));
      S.expenses = expenses; // для открытия расхода на правку
      const total = expenses.reduce((s, e) => s + Number(e.amount), 0);
      const label = S.dash.period === 'custom' ? `${fmtDate(r.from)} — ${fmtDate(r.to)}` : periods[S.dash.period];
      return `<h1>Расходы</h1>${isSpender() || isRop() ? chips('dperiod', periods, S.dash.period) : ''}
        <div class="hint" style="margin:0 6px 8px">${esc(label)} · ${expenses.length} записей · ${money(total)} сум</div>
        <div class="list">${expenses.map((e) => `<div class="row tap" data-act="expense" data-id="${e.id}">
          <div class="grow"><div class="title">${esc(e.category)}</div>
          <div class="sub">${fmtDate(e.spent_at)} · ${METHODS[e.method] || ''}${e.goods?.length ? ' · 📦 ' + e.goods.map((g) => g.product + ' ×' + Number(g.qty)).join(', ') : ''}${e.comment ? ' · ' + esc(e.comment) : ''}${who[e.created_by] && isOwner() ? ' · ' + esc(who[e.created_by]) : ''}</div></div>
          <div class="amt red"><b>${money(e.amount)}</b></div></div>`).join('') || '<div class="center hint">Расходов нет</div>'}</div>
        <button class="fab" data-act="expense" aria-label="Новый расход">+</button>`;
    },

    // новый расход или правка
    async expense(v) {
      const e = v.data || { spent_at: today(), method: 'cash' };
      v.after = () => (e.goods || []).forEach((g) => addMoveRow(g.product, Number(g.qty)));
      const cats = S.dicts.expense_categories.map((c) => c.name);
      if (e.category && !cats.includes(e.category)) cats.push(e.category); // вид убрали из справочника, а запись осталась
      return `<h1>${e.id ? 'Расход' : 'Новый расход'}</h1>
        <div class="card">
          <label style="margin-top:0">Вид расхода</label><select id="exCat" data-input="excat">${opts(cats, e.category, 'Выберите')}
            <option value="${NEW_CAT}">➕ Новый вид расхода…</option></select>
          <input id="exCatNew" placeholder="Название, например «Ремонт принтера»" autocomplete="off" hidden>
          <div class="grid2"><div><label>${K_LABEL}</label><input type="number" inputmode="decimal" id="exAmount" value="${kIn(e.amount)}" placeholder="50 = 50 000"></div>
          <div><label>Дата</label><input type="date" id="exDate" value="${e.spent_at}"></div></div>
          <label>Чем платили</label>${segHtml('exmethod', e.method)}
          <label>Комментарий</label><input id="exComment" value="${esc(e.comment)}" placeholder="например: бумага, 5 пачек" autocomplete="off">
        </div>
        <div class="card"><label style="margin-top:0">Закуп: купленный товар</label>
          <div class="hint">Если купили товар для склада — добавьте его, он сам попадёт в приход.</div>
          <div id="moveItems"></div>
          <button class="btn sm ghost" style="margin-top:8px" data-act="mvadd">+ Товар на склад</button></div>
        <button class="btn" data-act="exsave">Сохранить расход</button>
        ${e.id ? '<button class="btn danger" data-act="exdel">Удалить расход</button>' : ''}`;
    },

    async order(v) {
      const o = (v.data = await call('order', { id: v.id }, { quiet: true }));
      const info = [['Дата', fmtDate(o.order_date)], ['Менеджер', o.manager_code], ['Дизайнер', [o.designer_code, o.designer2_code].filter(Boolean).join(', ')], ['Источник', o.source],
        ['Клиент', o.client], ['Компания', o.client ? o.company : ''], ['Телефон', o.phone ? `<a href="tel:${esc(o.phone.replace(/\s/g, ''))}">${esc(o.phone)}</a>` : ''],
        ['Доставка', [DELIVERY[o.delivery_type], o.delivery_region, o.delivery_service].filter(Boolean).join(' · ')],
        ['Адрес', o.delivery], ['Трек-номер', o.tracking], ['Комментарий', o.comment],
        ['Instagram', o.instagram ? `<a href="${esc(igUrl(o.instagram))}" data-act="link">${esc(o.instagram)}</a>` : ''],
        ['amoCRM', o.amo_lead_id ? `<a href="${AMO + o.amo_lead_id}" data-act="link">сделка ${o.amo_lead_id}</a>` : '']]
        .filter(([, x]) => x).map(([k, x]) => `<div class="row"><span class="hint" style="width:96px;flex:none">${k}</span><span class="grow">${['Телефон', 'Instagram', 'amoCRM'].includes(k) ? x : esc(x)}</span></div>`).join('');
      return `<h1>№${o.id} · ${esc(orderName(o))}</h1>
        ${partsWarn(o)}
        ${stepper(o)}
        <div class="list">${info}</div>
        <h2>Продукты</h2>
        <div class="card">${o.items.map((i) => `<div class="total-line"><span>${esc(i.product)} ×${i.qty}${inkDot(i.ink)}${bodyDot(i.body)}${itemExtra(i) ? ` <span class="hint">${esc(itemExtra(i))}</span>` : ''}</span><span>${money(i.amount)}</span></div>`).join('')}
          <div class="total-line big"><span>Итого</span><span>${money(o.total)} сум</span></div>
          <div class="total-line"><span class="green">Оплачено</span><span class="green">${money(o.paid)}</span></div>
          <div class="total-line"><span class="${o.rest > 0 ? 'red' : 'green'}"><b>Остаток</b></span><span class="${o.rest > 0 ? 'red' : 'green'}"><b>${money(o.rest)}</b></span></div></div>
        ${o.rest > 0 && o.stage !== 'Отменён' ? `<div class="card" style="margin-top:8px"><b>📅 Мижоз қарзни қачон тўлайди</b>
          <div class="hint">Масалан «душанба тўлайман» деди — шу санани қўйинг: ўша кунгача қарз эслатмаси келмайди, ўша куни келади.</div>
          <div class="grid2" style="margin-top:6px"><input type="date" value="${o.pay_promise || ''}" min="${today()}" data-input="promise">
          ${o.pay_promise ? `<button class="btn sm ghost" data-act="promiseclear">✕ Олиб ташлаш</button>` : '<span></span>'}</div></div>` : ''}
        <h2>Оплаты</h2>
        <div class="list">${o.payments.map((p) => `<div class="row"><div class="grow">${METHODS[p.method]}<div class="sub">${fmtDate(p.paid_at)}${p.paid_time ? ' · ' + String(p.paid_time).slice(0, 5) : ''}</div></div>
          ${p.receipt_url ? `<a class="receipt" href="${esc(p.receipt_url)}" data-act="receipt" title="Чек"><img src="${esc(p.receipt_url)}" alt="Чек"></a>`
            : `<label class="btn sm ghost receipt-add">📎 Чек<input type="file" accept="image/*" hidden data-receipt-for="${p.id}"></label>`}
          <div class="amt">${money(p.amount)}</div>${isOwner() ? `<button class="btn sm danger" data-act="paydel" data-id="${p.id}">✕</button>` : ''}</div>`).join('') || '<div class="row hint">Оплат пока нет</div>'}</div>
        ${o.rest > 0 && o.stage !== 'Отменён' ? `<div class="card" style="margin-top:8px"><b>Добавить оплату</b>
          ${segHtml('method', 'card')}
          <label>${K_LABEL}</label><input type="number" inputmode="decimal" placeholder="50 = 50 000" value="${kIn(o.rest)}" id="payAmount">
          <div class="grid2"><div><label>Дата оплаты</label>${payDateField('payDate')}</div>
          <div><label>Время оплаты</label><input type="time" value="${nowTime()}" id="payTime"></div></div>
          ${receiptPicker()}
          <button class="btn" data-act="payadd">Сохранить оплату</button></div>` : ''}
        <h2>Утверждённый дизайн</h2>
        <div class="card">${(o.designs || []).length ? `<div class="designs">${o.designs.map((d) => `<div class="design">
            <a href="${esc(d.url)}" data-act="receipt"><img src="${esc(d.url)}" alt="Дизайн"></a>
            <button data-act="designdel" data-id="${d.id}" aria-label="Удалить">✕</button></div>`).join('')}</div>` : '<div class="hint">Дизайн ещё не прикреплён</div>'}
          ${designPicker(o.id)}</div>
        <h2>Файл дизайна (.cdr, .pdf)</h2>
        <div class="card">${filesList(o.files || [], 'filedel', (o.items || []).map((i) => i.product))}
          <label class="btn sm ghost" style="margin-top:8px">📎 Прикрепить файл<input type="file" multiple hidden data-file-for="${o.id}"></label>
          <div class="hint" style="margin-top:6px">Уходит в группу цеха, когда заказ переходит в «Производство». До 50 МБ.</div></div>
        ${redoBlock(o)}
        <button class="btn ghost" data-act="edit">Редактировать заказ</button>
        <button class="btn ghost" data-act="repeat">🔁 Повторить заказ</button>
        <button class="btn ghost" data-act="merge">Объединить с другим заказом</button>
        ${isOwner() ? '<button class="btn danger" data-act="delete">Удалить заказ</button>' : ''}`;
    },

    async form(v) {
      const o = v.data;
      const names = (k, f = 'name') => S.dicts[k].filter((x) => x.active !== false).map((x) => x[f]);
      const staff = S.dicts.staff.filter((s) => s.active && !['spender', 'designer', 'rop', 'finance', 'delivery', 'printer', 'courier'].includes(s.role)).map((s) => s.code);
      // pick_manager — менеджер, с чьего Telegram заполняют заказы и за других (Kabulovich V и брат-дизайнер Азим)
      const pickManager = isOwner() || isDesigner() || isRop() || !!S.user.pick_manager;
      v.after = () => { recalcForm(); if (o.design_urls?.length) copyDesigns(o.design_urls); };
      return `<h1>${o.id ? 'Заказ №' + o.id : o.repeat_of ? 'Повтор заказа №' + o.repeat_of : 'Новый заказ'}</h1>
        ${o.repeat_of ? '<p class="hint" style="margin:0 6px 10px">Проверьте суммы и дизайн — всё взято из старого заказа. Лишний дизайн уберите ✕.</p>' : ''}
        <div class="card">
          <div class="grid2"><div><label>Дата</label><input type="date" name="order_date" value="${o.order_date || today()}"></div>
          <div><label>Менеджер</label>${pickManager ? `<select name="manager_code">${opts(staff, o.manager_code || (isOwner() || S.user.pick_manager ? S.user.code : ''))}</select>` : `<input value="${esc(S.user.code)}" disabled>`}</div></div>
          <div class="grid2"><div><label>Дизайнер</label><select name="designer_code">${opts(names('designers', 'code'), o.designer_code || (!o.id && isDesigner() ? myDesignerCode() : ''))}</select></div>
          <div><label>Источник</label><select name="source" data-input="source">${opts(names('sources'), o.source)}</select></div></div>
          ${o.designer2_code ? `<label>2-й дизайнер (из объединённого заказа)</label>
            <select name="designer2_code">${opts(names('designers', 'code'), o.designer2_code, 'нет')}</select>` : ''}
          <div id="igField" ${isInstagram(o.source) ? '' : 'hidden'}><label>Ссылка на Instagram</label>
            <input name="instagram" value="${esc(o.instagram)}" placeholder="https://instagram.com/… или @ник" autocomplete="off"></div>
          <label>Клиент (имя / ник)</label><input name="client" value="${esc(o.client)}" autocomplete="off">
          <label>Компания / текст печати</label><input name="company" value="${esc(o.company)}" autocomplete="off">
          <label>Телефон</label><input name="phone" type="tel" value="${esc(o.phone)}" placeholder="90 123 45 67">
          ${o.id ? '' : '<div class="card client-hint" id="clientHint" hidden></div>'}
          <label>Сделка в amoCRM (ссылка)${o.id ? '' : ' <span class="red">*</span>'}</label><input name="amo_lead" value="${o.amo_lead_id ? esc(AMO + o.amo_lead_id) : ''}" placeholder="https://gano2010.amocrm.ru/leads/detail/…" autocomplete="off">
          ${o.id ? '' : '<div class="hint">Чатдан келган буюртмага шарт: amoCRM да сделкани очиб, манзил сатридаги ҳаволани нусхаланг. Шунда мижоз чатда «тўладим» деб ёзса, хабар сизга келади.</div>'}
        </div>
        <h2>Продукты</h2>
        <div class="card"><div class="hint">Отметьте все продукты заказа (можно несколько), затем укажите количество и сумму каждого</div>
          <div class="chips wrap" id="pick">${pickHtml(o.items || [])}</div>
          <div id="items">${(o.items || []).map(itemHtml).join('')}</div>
          <div class="total-line big" style="margin-top:8px"><span>Итого</span><span id="formTotal">0</span></div></div>
        ${o.payments?.length ? '' : `<h2>Предоплата</h2><div class="card">${segHtml('method', 'card')}
          <label>${K_LABEL}</label><input type="number" inputmode="decimal" placeholder="Можно пусто" id="firstPay">
          <div class="grid2"><div><label>Дата оплаты</label>${payDateField('firstPayDate')}</div>
          <div><label>Время оплаты</label><input type="time" value="${nowTime()}" id="firstPayTime"></div></div>
          ${receiptPicker()}</div>`}
        <h2>Утверждённый дизайн</h2><div class="card">${designPicker()}</div>
        <h2>Файл дизайна (.cdr, .pdf)</h2><div class="card"><div id="newFiles"></div>
          <label class="btn sm ghost" style="margin-top:6px">📎 Прикрепить файл<input type="file" multiple hidden data-file-new></label>
          <div class="hint" style="margin-top:6px">Загрузится вместе с заказом. До 50 МБ.</div></div>
        <datalist id="tabColors"><option value="Тилла"><option value="Кумуш"><option value="Оқ"><option value="Қора"></datalist>
        <h2>Доставка</h2>
        <div class="card"><div class="seg" data-seg="dtype">${Object.entries(DELIVERY).map(([k, t]) =>
          `<button data-act="seg" data-v="${k}" class="${k === (o.delivery_type || 'Самовывоз') ? 'on' : ''}">${t}</button>`).join('')}</div>
          <div id="dFields">${deliveryFields(o.delivery_type || 'Самовывоз', o)}</div></div>
        <div class="card" style="margin-top:8px">
          <label style="margin-top:0">Этап</label><select name="stage">${opts(S.dicts.stages, o.stage || flow()[0]).replace('<option value="">—</option>', '')}</select>
          <label>Комментарий</label><textarea name="comment">${esc(o.comment)}</textarea>
        </div>
        <button class="btn" data-act="save">Сохранить заказ</button>`;
    },

    async staff(v) {
      const s = v.data || { code: '', name: '', telegram_id: '', role: 'manager', active: true };
      const dav = (await call('davomat_names', {}, { quiet: true }).catch(() => ({}))).names || [];
      return `<h1>${s.code ? 'Сотрудник ' + esc(s.code) : 'Новый сотрудник'}</h1>
        <div class="card">
          <label style="margin-top:0">Код (как в заказах: MY, SH…)</label><input id="sCode" value="${esc(s.code)}" ${s.code ? 'disabled' : ''}>
          <label>Имя</label><input id="sName" value="${esc(s.name)}">
          <label>Telegram ID</label><input id="sTg" inputmode="numeric" value="${esc(s.telegram_id || '')}" placeholder="например 123456789">
          <label>Имя в davomat (QR «келди / кетди»)</label><input id="sCheckin" list="davNames" value="${esc(s.checkin_name || '')}" placeholder="например NIZAXUNOV YORMUHAMMAD" autocomplete="off">
          <datalist id="davNames">${dav.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
          <div class="hint">Telegram'даги исм эмас — davomat (QR) да қандай ёзилган бўлса, шундай. Рўйхатдан танланг${dav.length ? '' : ' (davomat ҳозир жавоб бермади)'}.
            Бот шу ном билан ходим ишдами-йўқми билади (йўқ бўлса — эслатма Мухайёга).</div>
          <label>Роль</label><select id="sRole">${Object.entries(ROLE_NAMES).map(([r, t]) => `<option value="${r}" ${s.role === r ? 'selected' : ''}>${t}</option>`).join('')}</select>
          <label><input type="checkbox" id="sActive" ${s.active ? 'checked' : ''} style="width:auto;min-height:0"> Активен</label>
        </div>
        <button class="btn" data-act="staffsave">Сохранить</button>`;
    },
  };

  // способ оплаты: чаще всего карта — она первая; «QK» — одна кнопка, под ней выбор Click / Payme / QK (счёт фирмы)
  const QK = { click: 'Click', paymi: 'Payme', qk: 'QK' };
  const PAY_BUTTONS = { card: 'Карта', qk: 'QK', terminal: 'Терминал', cash: 'Наличные', transfer: 'Перечисление' };
  const segHtml = (name, cur) => {
    const qk = cur in QK;
    const btn = (k, t, on) => `<button data-act="seg" data-v="${k}" class="${on ? 'on' : ''}">${t}</button>`;
    return `<div class="seg" data-seg="${name}">${Object.entries(PAY_BUTTONS).map(([k, t]) => btn(k, t, k === 'qk' ? qk : k === cur)).join('')}</div>
      <div class="seg qk" data-seg="${name}-qk" ${qk ? '' : 'hidden'}>${Object.entries(QK).map(([k, t]) => btn(k, t, k === (qk ? cur : 'click'))).join('')}</div>`;
  };
  const pickHtml = (items) => {
    const chosen = new Set(items.map((i) => i.product));
    return S.dicts.products.filter((p) => p.active !== false).map((p) =>
      `<button class="chip ${chosen.has(p.name) ? 'on' : ''}" data-act="pick" data-v="${esc(p.name)}">${chosen.has(p.name) ? '✓ ' : ''}${esc(p.name)}</button>`).join('');
  };
  const itemHtml = (i) => `<div class="item" data-product="${esc(i.product)}"><div class="iname">${esc(i.product)}</div>
    <input type="number" inputmode="decimal" data-f="qty" value="${i.qty ?? 1}" min="0" placeholder="шт."><input type="number" inputmode="decimal" data-f="amount" value="${kIn(i.amount)}" placeholder="тыс. сум">
    <button data-act="delitem" aria-label="Убрать">×</button>
    ${detailFields(i)}
    ${hasInk(i.product) ? colorSet('ink', splitColors(i.ink), i.qty ?? 1) : ''}
    ${hasBody(i.product) ? colorSet('body', splitColors(i.body), i.qty ?? 1) : ''}</div>`;
  // размер / материал продукта — уходит цеху в подписи к файлу. Табличка: обычно 30×20 и золотая (тилла)
  const isTablet = (p) => /^(tab|табличк)/i.test(p);
  // Log — нестандартный штамп: цеху нужен размер
  const DETAIL_HINT = [[/^(log|логотип)/i, '6x4 (размер штампа)'], [/^(nak|наклейк)/i, 'A4 прозрачный'], [/^(viz|визитк)/i, '350гр'], [/^(ser|сертиф)/i, 'A4 глянец']];
  const detailHint = (p) => (DETAIL_HINT.find(([re]) => re.test(p)) || [])[1];
  const detailFields = (i) => isTablet(i.product)
    ? `<div class="ipair"><input data-f="details" value="${esc(i.details ?? '30x20')}" placeholder="Размер, см" autocomplete="off">
        <input data-f="color" list="tabColors" value="${esc(i.color ?? 'Тилла')}" placeholder="Цвет" autocomplete="off"></div>`
    : `<input class="idet" data-f="details" value="${esc(i.details)}" autocomplete="off"
        placeholder="Размер / материал${detailHint(i.product) ? ', напр. ' + detailHint(i.product) : ''}">`;
  const itemExtra = (i) => [i.details, i.color && !/^тилла/i.test(i.color) ? i.color : ''].filter(Boolean).join(' · ');
  // один выбор цвета на все штуки или («Har xil rang») — свой цвет у каждой штуки
  const unitCount = (qty) => Math.max(1, Math.min(MAX_UNITS, Math.round(Number(qty) || 1)));
  function colorSet(kind, list, qty, multi = new Set(list).size > 1) {
    const n = multi ? unitCount(qty) : 1;
    const boxes = Array.from({ length: n }, (_, k) => colorBox(kind, list[k] || list[0] || (kind === 'ink' ? INK_DEFAULT : BODY_DEFAULT),
      multi ? `${k + 1}-dona:` : kind === 'ink' ? 'Siyoh rangi:' : 'Korpus rangi:')).join('');
    return `<div class="colorset" data-kind="${kind}" data-multi="${multi ? 1 : 0}" data-colors="${esc(list.join(','))}">${boxes}
      <button class="ink multi" data-act="multi" ${unitCount(qty) < 2 && !multi ? 'hidden' : ''}>${multi ? 'Hammasi bir xil rang' : 'Har xil rang'}</button></div>`;
  }
  function colorBox(kind, cur, label) {
    if (kind === 'ink') return `<div class="inks"><span class="hint">${label}</span>${Object.entries(INKS).map(([k, c]) =>
      `<button class="ink ${k === cur ? 'on' : ''}" data-act="ink" data-v="${k}"><i style="background:${c}"></i>${k}</button>`).join('')}</div>`;
    const list = bodyColors().includes(cur) ? bodyColors() : [...bodyColors(), cur];
    return `<div class="inks" data-body><span class="hint">${label}</span>${list.map((k) => bodyBtn(k, k === cur)).join('')}
      <span class="body-add"><input data-body-new placeholder="Ro'yxatda yo'q rang…" maxlength="30"><button class="ink" data-act="bodyok">+ Qo'shish</button></span></div>`;
  }
  const setColors = (set) => [...set.querySelectorAll('.inks')].map((b) => b.querySelector('.ink.on[data-v]')?.dataset.v).filter(Boolean);
  // для сохранения: один цвет — как раньше, разные — через запятую по штукам
  const setValue = (set) => {
    if (!set) return null;
    const list = setColors(set);
    return new Set(list).size > 1 ? list.join(', ') : list[0] || null;
  };
  // при правке количества (стёрли «3», ввели «5») цвета штук сверх нового числа не теряем — помним их в data-colors
  function redrawSet(set, multi) {
    const cur = setColors(set), kept = splitColors(set.dataset.colors);
    const list = multi === undefined ? cur.concat(kept.slice(cur.length)) : cur;
    set.outerHTML = colorSet(set.dataset.kind, list, set.closest('.item').querySelector('[data-f=qty]').value, multi ?? set.dataset.multi === '1');
  }
  function deliveryFields(type, o) {
    if (type === 'Самовывоз') return '<p class="hint" style="margin:10px 2px 0">Клиент заберёт заказ сам.</p>';
    return `${type === 'Область' ? `<label>Область</label><select name="delivery_region">${opts(REGIONS, o.delivery_region, 'Выберите область')}</select>` : ''}
      <label>${type === 'Область' ? 'Чем отправляем' : 'Кто доставит'}</label>
      <select name="delivery_service">${opts(SERVICES[type], o.delivery_service)}</select>
      <label>${type === 'Область' ? 'Адрес или отделение почты (без области)' : 'Адрес'}</label>
      <input name="delivery" value="${esc(o.delivery)}" placeholder="${type === 'Область' ? 'Чорсу бозор' : 'Юнусабад, 4-квартал, дом 12'}">
      ${type === 'Область' ? `<label>Трек-номер (можно позже)</label><input name="tracking" value="${esc(o.tracking)}">` : ''}`;
  }
  const deliveryText = (o) => o.delivery_type === 'Область'
    ? ['📦', o.delivery_region, o.delivery_service].filter(Boolean).join(' ')
    : o.delivery_type === 'Ташкент' ? '🚚 Ташкент' + (o.delivery_service ? ' · ' + o.delivery_service : '') : '';
  const itemRows = () => [...document.querySelectorAll('#items .item')];
  function refreshPick() {
    const pick = document.getElementById('pick');
    if (pick) pick.innerHTML = pickHtml(itemRows().map((r) => ({ product: r.dataset.product })));
    paintFiles();
    recalcForm();
  }
  function recalcForm() {
    const el = document.getElementById('formTotal'); if (!el) return;
    el.textContent = money([...document.querySelectorAll('#items [data-f=amount]')].reduce((s, x) => s + kOut(x.value), 0)) + ' сум';
  }
  const segVal = (name) => {
    const b = document.querySelector(`[data-seg=${name}] .on`);
    return b && (b.dataset.v === 'qk' && !name.endsWith('-qk') ? segVal(name + '-qk') : b.dataset.v); // QK → выбранный Click, Payme или QK
  };

  // ---------- действия ----------
  const ACTS = {
    copy: () => push({ type: 'copy', date: today() }),
    async copysave(el) {
      const v = S.stack[S.stack.length - 1];
      const amount = kOut(document.getElementById('copyAmount').value);
      if (!(await bigOk([amount]))) return;
      el.disabled = true;
      try {
        const r = await call('copy_save', { date: v.date, amount });
        haptic('success'); toast(r.amount ? `Сақланди: ${money(r.amount)} сум` : 'Ўчирилди'); render();
      } finally { el.disabled = false; }
    },
    reload: () => { cache.clear(); render(); },
    tab: (el) => setTab(el.dataset.v),
    client: (el) => push({ type: 'client', key: el.dataset.key }),
    merge: () => { S.mergeQ = ''; push({ type: 'merge', id: S.stack[S.stack.length - 1].id }); },
    async mergepick(el) {
      const v = S.stack[S.stack.length - 1], from = Number(el.dataset.id);
      if (!(await ask(`Объединить заказ №${from} в №${v.id}? Продукты и оплаты №${from} перейдут в №${v.id}, а №${from} исчезнет.`))) return;
      try {
        await call('order_merge', { id: v.id, from }); haptic('success'); toast(`№${from} объединён с №${v.id}`); pop();
      } catch { /* call уже показал ошибку */ }
    },
    period: (el) => {
      S.filters.period = el.dataset.v;
      if (el.dataset.v === 'day' && !S.filters.day) S.filters.day = addDays(today(), -2); // «Вчера» уже есть — начинаем с позавчера
      render();
    },
    dayshift: (el) => { const d = addDays(S.filters.day || today(), Number(el.dataset.v)); if (d <= today()) { S.filters.day = d; render(); } },
    status: (el) => { S.filters.status = el.dataset.v; render(); },
    fstage: (el) => { S.filters.stage = el.dataset.v; render(); },
    copyday: (el) => { S.stack[S.stack.length - 1].date = el.dataset.v; render(); window.scrollTo(0, 0); },
    mytoday: (el) => { Object.assign(S.filters, { period: 'today', status: 'all', stage: el.dataset.v }); render(); },
    expenses: () => push({ type: 'expenses' }),
    expense: (el) => {
      const e = el.dataset.id && (S.expenses || []).find((x) => String(x.id) === el.dataset.id);
      push({ type: 'expense', data: e ? { ...e } : null });
    },
    async exsave(el) {
      const v = S.stack[S.stack.length - 1];
      const row = { id: v.data?.id, category: expenseCategory(), amount: kOut(document.getElementById('exAmount').value),
        spent_at: document.getElementById('exDate').value, method: segVal('exmethod'), comment: document.getElementById('exComment').value };
      const goods = moveRows();
      if (goods.some((g) => g.product && !(g.qty > 0))) return toast('Укажите количество товара');
      row.goods = goods.filter((g) => g.product && g.qty > 0);
      if (!row.category) return toast('Выберите вид расхода');
      if (!(row.amount > 0)) return toast('Введите сумму');
      if (!(await bigOk([row.amount]))) return;
      el.disabled = true;
      try {
        await call('expense_save', row); haptic('success'); toast('Расход сохранён');
        // новый вид сервер добавил в справочник — сразу показываем его в списке
        if (!S.dicts.expense_categories.some((c) => c.name === row.category)) S.dicts.expense_categories.push({ name: row.category });
        pop();
      }
      catch { el.disabled = false; }
    },
    async exdel() {
      const v = S.stack[S.stack.length - 1];
      if (!(await ask(`Удалить расход ${money(v.data.amount)} сум (${v.data.category})?`))) return;
      await call('expense_delete', { id: v.data.id }); haptic('success'); toast('Расход удалён'); pop();
    },
    dperiod: (el) => {
      S.dash.period = el.dataset.v;
      if (el.dataset.v === 'custom' && !S.dash.from) Object.assign(S.dash, range('month'));
      render();
    },
    open: (el) => push({ type: 'order', id: Number(el.dataset.id) }),
    new: () => push({ type: 'form', data: { items: [] } }),
    edit: () => { const o = S.stack[S.stack.length - 1].data; push({ type: 'form', data: JSON.parse(JSON.stringify(o)) }); },
    // Повторный заказ: новая форма с клиентом, продуктами (с цветами и суммами), доставкой и дизайнами старого.
    // Дата, этап, оплаты, комментарий и сделка amoCRM — новые. Из карточки клиента — по data-id.
    async repeat(el) {
      const cur = S.stack[S.stack.length - 1];
      let o = cur && cur.type === 'order' && !el.dataset.id ? cur.data : null;
      if (!o) { try { o = await call('order', { id: Number(el.dataset.id) }); } catch { return; } }
      push({ type: 'form', data: {
        repeat_of: o.id, manager_code: o.manager_code, designer_code: o.designer_code, source: o.source,
        client: o.client, company: o.company, phone: o.phone, instagram: o.instagram,
        delivery_type: o.delivery_type, delivery_region: o.delivery_region, delivery_service: o.delivery_service, delivery: o.delivery,
        items: (o.items || []).map(({ product, qty, amount, ink, body }) => ({ product, qty, amount, ink, body })),
        design_urls: (o.designs || []).map((d) => d.url).filter(Boolean),
      } });
    },
    pick: (el) => {
      const row = itemRows().find((r) => r.dataset.product === el.dataset.v);
      if (row) row.remove();
      else {
        document.getElementById('items').insertAdjacentHTML('beforeend', itemHtml({ product: el.dataset.v }));
        itemRows().pop().querySelector('[data-f=amount]').focus();
      }
      refreshPick();
    },
    delitem: (el) => { el.closest('.item').remove(); refreshPick(); },
    // свёрнуто — видна только выбранная краска; нажали — раскрыли все, выбрали — снова свернули
    ink: (el) => {
      const box = el.parentNode;
      if (!box.classList.contains('open')) return box.classList.add('open');
      box.querySelectorAll('.ink').forEach((b) => b.classList.toggle('on', b === el));
      box.classList.remove('open');
    },
    body: (el) => ACTS.ink(el),
    multi: (el) => { const set = el.closest('.colorset'); redrawSet(set, set.dataset.multi !== '1'); },
    // свой цвет корпуса: есть в списке (без учёта регистра) — выбираем его, нет — добавляем кнопку
    bodyok: (el) => {
      const box = el.closest('[data-body]'), input = box.querySelector('[data-body-new]');
      const raw = input.value.trim().replace(/\s+/g, ' ');
      if (!raw) return toast('Yangi rangni yozing');
      const name = raw[0].toUpperCase() + raw.slice(1);
      let btn = [...box.querySelectorAll('[data-act=body]')].find((b) => b.dataset.v.toLowerCase() === name.toLowerCase());
      if (!btn) {
        box.querySelector('.body-add').insertAdjacentHTML('beforebegin', bodyBtn(name, false));
        btn = box.querySelector('.body-add').previousElementSibling;
        if (S.dicts.body_colors && !S.dicts.body_colors.includes(name)) S.dicts.body_colors.push(name); // сервер запомнит при сохранении
      }
      input.value = '';
      box.querySelectorAll('[data-act=body]').forEach((b) => b.classList.toggle('on', b === btn));
      box.classList.remove('open');
    },
    seg: (el) => {
      el.parentNode.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b === el));
      const qk = $app.querySelector(`[data-seg="${el.parentNode.dataset.seg}-qk"]`); // нажали QK — показать Click / Payme / QK
      if (qk) qk.hidden = el.dataset.v !== 'qk';
      if (el.parentNode.dataset.seg === 'dtype') {
        const keep = {};
        ['delivery', 'delivery_region', 'delivery_service', 'tracking'].forEach((n) => { const x = $app.querySelector(`[name=${n}]`); if (x) keep[n] = x.value; });
        document.getElementById('dFields').innerHTML = deliveryFields(el.dataset.v, keep);
      }
    },
    // кнопку блокируем сразу: проверки ниже ждут сервер, и второй клик успевал создать дубль заказа
    async save(el) {
      if (el.disabled) return;
      el.disabled = true;
      try { await ACTS.saveOrder(); } finally { if (el.isConnected) el.disabled = false; }
    },
    async saveOrder() {
      const v = S.stack[S.stack.length - 1];
      const val = (n) => { const x = $app.querySelector(`[name=${n}]`); return x ? x.value : undefined; };
      const order = { id: v.data.id, order_date: val('order_date'), manager_code: val('manager_code'), designer_code: val('designer_code'),
        designer2_code: val('designer2_code'), source: val('source'), client: val('client'), company: val('company'), phone: val('phone'), stage: val('stage'),
        delivery: val('delivery'), comment: val('comment'), delivery_type: segVal('dtype'),
        delivery_region: val('delivery_region'), delivery_service: val('delivery_service'), tracking: val('tracking'),
        amo_lead: val('amo_lead'), instagram: isInstagram(val('source')) ? val('instagram') : '' };
      if (order.delivery_type === 'Область' && !order.delivery_region) return toast('Выберите область доставки');
      if (order.delivery_type === 'Область' && !order.delivery_service) return toast('Выберите, чем отправляем (BTS, EMU…)');
      const items = itemRows().map((r) => ({
        product: r.dataset.product, qty: r.querySelector('[data-f=qty]').value, amount: kOut(r.querySelector('[data-f=amount]').value),
        ink: setValue(r.querySelector('.colorset[data-kind=ink]')),
        body: setValue(r.querySelector('.colorset[data-kind=body]')),
        details: r.querySelector('[data-f=details]')?.value.trim() || null, color: r.querySelector('[data-f=color]')?.value.trim() || null }));
      if (!items.length) return toast('Отметьте хотя бы один продукт');
      const noInk = items.find((i) => hasInk(i.product) && !i.ink);
      if (noInk) return toast(`${noInk.product}: siyoh rangini tanlang`);
      if (items.some((i) => !(Number(i.amount) > 0)) && !(await ask('У некоторых продуктов не указана сумма. Сохранить так?'))) return;
      if (!order.client && !order.company && !order.phone) return toast('Укажите клиента, компанию или телефон');
      if (!order.id && isChatSource(order.source) && !/leads\/detail\/\d+|^\s*\d{5,}\s*$/.test(order.amo_lead || '')) {
        $app.querySelector('[name=amo_lead]')?.focus();
        return toast('amoCRM сделка ҳаволасини қўйинг (чатдан келган буюртма)');
      }
      if ((isOwner() || isDesigner() || isRop()) && !order.manager_code) return toast('Выберите менеджера');
      const fp = document.getElementById('firstPay');
      const payment = fp && Number(fp.value) > 0 ? { method: segVal('method'), amount: kOut(fp.value),
        paid_at: document.getElementById('firstPayDate').value, paid_time: document.getElementById('firstPayTime').value, receipt: S.receipt } : null;
      if (payment && payDateBad(payment.paid_at)) return toast(payDateBad(payment.paid_at));
      if (S.receipt && !payment) return toast('Чек прикреплён — укажите сумму предоплаты');
      if (!(await bigOk([...items.map((i) => i.amount), payment ? payment.amount : 0]))) return;
      if (order.stage === CLOSED && v.data.stage !== CLOSED) {
        const rest = items.reduce((s, i) => s + (Number(i.amount) || 0), 0) - (Number(v.data.paid) || 0) - (payment ? payment.amount : 0);
        if (rest > 0) return toast(closeDebtMsg(rest));
      }
      // Новый заказ, а у этого телефона уже есть заказ в работе (например, визитку делает другой дизайнер) —
      // вливаем новый в тот: клиент и сделка одна, оба дизайнера остаются в заказе.
      let twin = null;
      // повторный заказ (кнопка «🔁 Повторить» или источник «Повторный клиент») — это новый заказ: не вливаем и не спрашиваем (user, 2026-12-10)
      const isRepeat = !!v.data.repeat_of || order.source === 'Повторный клиент';
      if (!v.data.id && !isRepeat && phone9(order).length === 9) {
        // ищет сервер: заказ другого дизайнера приложение не видит (так 5 + 14 табличек ушли двумя заказами)
        twin = (await call('order_twin', { phone: order.phone, client: order.client, company: order.company }, { quiet: true }).catch(() => ({}))).twin || null;
        // сервер ищет только за 3 дня (сегодня, вчера, позавчера). Тот же день, телефон и имя — вливаем без вопроса;
        // 1–2 дня назад или другое имя — спрашиваем (user, 2026-12-09)
        if (twin && twin.same_name && !twin.age_days) toast(`Тот же клиент — заказ будет добавлен в №${twin.id}`);
        else if (twin) {
          // повтор старого заказа — скорее новый заказ, иначе — скорее вторая часть того же (другой дизайнер)
          const when = twin.age_days ? ` (${twin.age_days === 1 ? 'вчерашний' : 'позавчерашний'}, ${fmtDate(twin.order_date)})` : '';
          const ch = await choose(`У этого телефона уже есть заказ в работе: №${twin.id}${when} — ${orderName(twin)}`
            + `${twin.designer_code ? ', дизайнер ' + twin.designer_code : ''}. Это часть того же заказа или новый заказ?`, [
            { id: 'merge', text: `➕ Добавить в №${twin.id} (оба дизайнера останутся)`, primary: !v.data.repeat_of },
            { id: 'new', text: '🆕 Сохранить как новый заказ', primary: !!v.data.repeat_of },
            { id: null, text: 'Отмена — вернуться к заказу' }]);
          if (!ch) return;
          if (ch === 'new') twin = null;
        }
      }
      const designs = S.designs.slice(), files = S.files.slice();
      try {
        const saved = await call('order_save', { order, items, payment, files_pending: files.length });
        // заказ уже сохранён: если какой-то дизайн или файл не загрузится, его можно добавить в карточке
        let failed = 0;
        for (const f of files) if (!(await uploadFile(saved.id, f, true))) failed++;
        for (const image of designs) {
          if (!(await call('design_add', { order_id: saved.id, image }, { quiet: true }).then(() => true, () => false))) failed++;
        }
        // заказ уже сохранён: если объединить не вышло, он останется отдельным — можно объединить из карточки
        const into = twin && await call('order_merge', { id: twin.id, from: saved.id }, { quiet: true }).then(() => twin.id, () => null);
        const id = into || saved.id;
        haptic('success');
        toast(failed ? `Заказ сохранён, но ${failed} из ${designs.length + files.length} дизайнов / файлов не загрузились — добавьте их в карточке`
          : into ? `Добавлено в заказ №${into}` : twin ? `Заказ сохранён отдельно (№${saved.id}) — объединить не удалось` : 'Заказ сохранён');
        S.stack = S.stack.filter((x) => x.type !== 'form' && !(x.type === 'order' && x.id === id));
        push({ type: 'order', id });
      } catch { /* call уже показал ошибку; кнопку разблокирует save */ }
    },
    async payadd(el) {
      const v = S.stack[S.stack.length - 1];
      const amount = kOut(document.getElementById('payAmount').value);
      if (!(amount > 0)) return toast('Введите сумму');
      if (!(await bigOk([amount]))) return;
      if (payDateBad(document.getElementById('payDate').value)) return toast(payDateBad(document.getElementById('payDate').value));
      if (amount > v.data.rest && !(await ask(`Сумма больше остатка (${money(v.data.rest)}). Всё равно сохранить?`))) return;
      el.disabled = true;
      try { await call('payment_add', { order_id: v.id, method: segVal('method'), amount, paid_at: document.getElementById('payDate').value, paid_time: document.getElementById('payTime').value, receipt: S.receipt }); haptic('success'); toast('Оплата добавлена'); render(); }
      catch { el.disabled = false; }
    },
    async stage(el) {
      const v = S.stack[S.stack.length - 1], s = el.dataset.v;
      if (s === v.data.stage) return;
      if (s === CLOSED && v.data.rest > 0) { haptic('error'); return toast(closeDebtMsg(v.data.rest)); }
      const m = v.data.parts;
      if ((s === CLOSED || s === 'Доставка') && m && m.multi) {
        haptic('warning');
        if (!(await ask(`⚠️ ДИҚҚАТ! ${m.parts > 1 ? `Буюртма ${m.parts} қисмдан` : 'Бир нечта қатор'}:\n${partsLines(m).join('\n')}`
          + `${m.siblings.length ? `\nМижознинг яна ${m.siblings.length} та алоҳида буюртмаси бор.` : ''}\nҲаммасини текширдингизми?`))) return;
      }
      if (s === CANCEL && !(await ask(`Отменить заказ №${v.id}?`))) return;
      await call('order_stage', { id: v.id, stage: s }); haptic('success'); toast('Этап: ' + s); render();
    },
    async redo(el) {
      const v = S.stack[S.stack.length - 1];
      const fault = document.getElementById('redoFault').value, reason = document.getElementById('redoReason').value.trim();
      if (!reason) return toast('Брак сабабини ёзинг');
      if (!(await ask(`№${v.id} ни қайта тайёрлашга берасизми? (${FAULTS[fault]})`))) return;
      el.disabled = true;
      try {
        await call('order_redo', { id: v.id, fault, fault_code: document.getElementById('redoDes')?.value || null, reason });
        haptic('success'); toast('♻️ Қайта тайёрлашга берилди'); render();
      } catch { el.disabled = false; }
    },
    async promiseclear() {
      const v = S.stack[S.stack.length - 1];
      await call('order_promise', { id: v.id, date: null }); toast('Тўлаш санаси олиб ташланди'); render();
    },
    async paydel(el) {
      if (!(await ask('Удалить эту оплату?'))) return;
      await call('payment_delete', { id: Number(el.dataset.id) }); render();
    },
    async delete() {
      const v = S.stack[S.stack.length - 1];
      if (!(await ask(`Удалить заказ №${v.id} полностью? Это нельзя отменить.`))) return;
      await call('order_delete', { id: v.id }); toast('Заказ удалён'); pop();
    },
    staff: (el) => push({ type: 'staff', data: S.dicts.staff.find((s) => s.code === el.dataset.code) }),
    async staffsave() {
      const code = document.getElementById('sCode').value.trim();
      if (!code) return toast('Введите код');
      const res = await call('staff_save', { code, name: document.getElementById('sName').value, telegram_id: document.getElementById('sTg').value.trim() || null,
        role: document.getElementById('sRole').value, active: document.getElementById('sActive').checked, checkin_name: document.getElementById('sCheckin').value });
      setMe(res); toast('Сохранено'); pop();
    },
    async dict(el) {
      const inp = $app.querySelector(`[data-dict=${el.dataset.kind}]`);
      if (!inp.value.trim()) return;
      const res = await call('dict_add', { kind: el.dataset.kind, name: inp.value.trim() }); setMe(res); toast('Добавлено'); render();
    },
    async finsave(el) {
      el.disabled = true; toast('Текширяпман…');
      try {
        const r = await call('fin_sheet_set', { link: document.getElementById('finLink').value });
        S.user.fin_sheet = r.fin_sheet; haptic('success'); toast(r.fin_sheet ? 'Сақланди' : 'Ҳавола ўчирилди'); render();
      } finally { el.disabled = false; }
    },
    async fincopy(el) {
      const date = document.getElementById('finDate').value;
      if (!date) return toast('Санани танланг');
      el.disabled = true; toast('Кўчиряпман…');
      try { const r = await call('fin_copy', { date }); haptic('success'); toast('Тайёр: ' + r.sheets.join(', ')); }
      finally { el.disabled = false; }
    },
    async sheetsync(el) {
      const date = document.getElementById('syncDate').value;
      if (!date) return toast('Выберите дату');
      el.disabled = true; toast('Выгружаю… это может занять минуту');
      try { const r = await call('sheets_sync', { date }); haptic('success'); toast(`Готово: ${r.count} заказов за ${fmtDate(date)}`); }
      finally { el.disabled = false; }
    },
    async reqok(el) {
      const card = el.closest('[data-req]');
      const code = (card.querySelector('[data-f=newcode]').value.trim() || card.querySelector('[data-f=code]').value).toUpperCase();
      if (!code) return toast('Выберите код сотрудника или впишите новый');
      el.disabled = true;
      try {
        const role = card.querySelector('[data-f=role]').value;
        setMe(await call('access_decide', { telegram_id: Number(card.dataset.req), approve: true, code, role }));
        haptic('success'); toast(`Доступ открыт: ${code}`); render();
      } catch { el.disabled = false; }
    },
    async reqno(el) {
      const card = el.closest('[data-req]');
      if (!(await ask('Отклонить заявку?'))) return;
      setMe(await call('access_decide', { telegram_id: Number(card.dataset.req), approve: false })); toast('Заявка отклонена'); render();
    },
    // склад
    stock: () => { S.stockQ = ''; push({ type: 'stock' }); },
    stockitem: (el) => push({ type: 'stockitem', product: el.dataset.v }),
    stockin: (el) => push({ type: 'stockin', kind: el.dataset.v }),
    stockcount: () => push({ type: 'stockcount' }),
    fullscreen: () => {
      if (!fullOk()) return toast('Этот Telegram не умеет полный экран — обновите Telegram Desktop');
      tg.isFullscreen ? tg.exitFullscreen() : tg.requestFullscreen();
    },
    mvadd: () => addMoveRow(),
    mvdel: (el) => el.closest('.mv').remove(),
    async mvsave(el) {
      const v = S.stack[S.stack.length - 1];
      const items = moveRows();
      if (items.some((i) => i.product && !(i.qty > 0))) return toast('Укажите количество');
      const ok = items.filter((i) => i.product && i.qty > 0);
      if (!ok.length) return toast('Выберите товар и количество');
      el.disabled = true;
      try {
        await call('stock_in', { kind: v.kind, pay: document.getElementById('mvPay').value, items: ok, moved_at: document.getElementById('mvDate').value, comment: document.getElementById('mvComment').value });
        haptic('success'); toast(v.kind === 'out' ? 'Списано' : 'Приход сохранён'); pop();
      } catch { el.disabled = false; }
    },
    async movedel(el) {
      if (!(await ask('Удалить эту запись прихода / списания?'))) return;
      await call('stock_move_delete', { id: Number(el.dataset.id) }); toast('Удалено'); render();
    },
    async shiftsave(el) {
      const v = S.stack[S.stack.length - 1], qty = Number(document.getElementById('shQty').value), day = document.getElementById('shDay').value;
      if (!(qty > 0)) return toast('Укажите количество');
      if (!(await ask(`Перевести ${qtyFmt(qty)} шт. за ${fmtDate(day)} с нақд на перечисление?`))) return;
      el.disabled = true;
      try { await call('stock_shift', { product: v.product, day, qty }); haptic('success'); toast('Переведено'); render(); }
      catch { el.disabled = false; }
    },
    minset: (el) => { document.getElementById('minQty').value = el.dataset.v; },
    async minsave(el) {
      const v = S.stack[S.stack.length - 1];
      el.disabled = true;
      try { await call('stock_count', { rows: [{ product: v.product, min_qty: document.getElementById('minQty').value }] }); haptic('success'); toast('Минимум сохранён'); render(); }
      catch { el.disabled = false; }
    },
    // новый товар прямо со страницы остатков (попадёт и в справочник продуктов для заказов)
    async stockadd(el) {
      const v = S.stack[S.stack.length - 1], inp = document.getElementById('newProduct'), name = inp.value.trim();
      if (!name) return toast('Впишите название товара');
      if (S.dicts.products.some((x) => x.name.toLowerCase() === name.toLowerCase())) return toast('Такой товар уже есть в списке');
      v.draft = {}; // не теряем уже вписанные цифры
      document.querySelectorAll('.srow[data-product]').forEach((r) => {
        v.draft[r.dataset.product] = { qty: r.querySelector('[data-f=qty]').value, qty_t: r.querySelector('[data-f=qty_t]').value, min: r.querySelector('[data-f=min]').value };
      });
      v.month = $app.querySelector('[data-input=scmonth]').value || v.month;
      el.disabled = true;
      try {
        setMe(await call('dict_add', { kind: 'products', name })); haptic('success'); toast(`Добавлен: ${name}`);
        await render();
        const row = $app.querySelector(`.srow[data-product="${CSS.escape(name)}"] [data-f=qty_t]`);
        if (row) { row.scrollIntoView({ block: 'center' }); row.focus(); }
      } catch { el.disabled = false; }
    },
    async scsave(el) {
      const month = $app.querySelector('[data-input=scmonth]').value;
      const rows = [...document.querySelectorAll('.srow[data-product]')].map((r) => {
        const qty = r.querySelector('[data-f=qty]').value.trim(), qty_t = r.querySelector('[data-f=qty_t]').value.trim(), min = r.querySelector('[data-f=min]');
        const row = { product: r.dataset.product, qty, qty_t };
        if (min.value.trim() !== min.dataset.orig) row.min_qty = min.value.trim(); // минимум шлём только изменённый
        return row;
      }).filter((r) => r.qty !== '' || r.qty_t !== '' || r.min_qty !== undefined);
      if (!rows.length) return toast('Ничего не изменено');
      if (rows.some((r) => r.qty !== '' || r.qty_t !== '') && !month) return toast('Укажите месяц');
      el.disabled = true;
      try { await call('stock_count', { month, rows }); haptic('success'); toast('Сохранено'); pop(); }
      catch { el.disabled = false; }
    },
    // раздел «Чек и дизайн»
    ptarget: (el) => { S.paste.target = el.dataset.v; paintPaste(); },
    pfile: (el) => { S.paste.target = el.dataset.v; paintPaste(); $app.querySelector(`[data-paste=${el.dataset.v}]`).click(); },
    pclear: (el) => { if (el.dataset.v === 'design') S.paste.designs = []; else S.paste[el.dataset.v] = null; paintPaste(); },
    pdesignrm: (el) => { S.paste.designs.splice(Number(el.dataset.i), 1); paintPaste(); },
    designrm: (el) => { S.designs.splice(Number(el.dataset.i), 1); paintDesigns(); },
    filerm: (el) => { S.files.splice(Number(el.dataset.id), 1); paintFiles(); },
    async filedel(el) {
      if (!(await ask('Удалить этот файл дизайна?'))) return;
      await call('file_delete', { id: Number(el.dataset.id) }); toast('Файл удалён'); render();
    },
    // данные повторного клиента — только в пустые поля, введённое оператором не трогаем
    clientfill: (el) => {
      const c = S.clientHint;
      if (!c) return;
      let n = 0;
      ['client', 'company', 'instagram', 'source'].forEach((f) => {
        const x = $app.querySelector(`[name=${f}]`);
        if (!x || x.value || !c[f]) return;
        if (x.tagName === 'SELECT' && ![...x.options].some((o) => o.value === c[f])) return; // источника уже нет в справочнике
        x.value = c[f]; n++;
      });
      const src = $app.querySelector('[name=source]');
      if (src) document.getElementById('igField').hidden = !isInstagram(src.value);
      el.disabled = true; el.textContent = n ? '✓ Данные подставлены' : 'Поля уже заполнены';
    },
    ppick: (el) => { Object.assign(S.paste, { orderId: Number(el.dataset.id), payTo: null }); render(); },
    punpick: () => { S.paste.orderId = null; render(); },
    payto: (el) => {
      S.paste.payTo = el.dataset.v;
      el.parentNode.querySelectorAll('.chip').forEach((b) => b.classList.toggle('on', b === el));
      document.getElementById('newPay').hidden = el.dataset.v !== 'new';
    },
    async psave(el) {
      const P = S.paste;
      if (!P.receipt && !P.designs.length) return toast('Вставьте чек или дизайн (Ctrl+V)');
      if (!P.orderId) return toast('Выберите заказ');
      let pay = null;
      if (P.receipt && (!P.payTo || P.payTo === 'new')) {
        const amount = kOut(document.getElementById('payAmount').value);
        if (!(amount > 0)) return toast('Введите сумму оплаты по чеку');
        if (!(await bigOk([amount]))) return;
        const o = await cached('order', { id: P.orderId });
        if (amount > o.rest && !(await ask(`Сумма больше остатка (${money(o.rest)}). Всё равно сохранить?`))) return;
        pay = { order_id: P.orderId, method: segVal('method'), amount, receipt: P.receipt,
          paid_at: document.getElementById('payDate').value, paid_time: document.getElementById('payTime').value };
        if (payDateBad(pay.paid_at)) return toast(payDateBad(pay.paid_at));
      }
      el.disabled = true;
      try {
        if (P.receipt) {
          await call(pay ? 'payment_add' : 'payment_receipt', pay || { id: Number(P.payTo), receipt: P.receipt });
          P.receipt = null; paintPaste(); // чек уже сохранён — при повторе не создадим вторую оплату
        }
        // сохранённые дизайны убираем из списка сразу — при повторе после ошибки не задвоятся
        while (P.designs.length) {
          await call('design_add', { order_id: P.orderId, image: P.designs[0] });
          P.designs.shift(); paintPaste();
        }
        haptic('success'); toast(`Сохранено в заказ №${P.orderId}`);
        S.paste = { target: 'receipt', designs: [] }; render();
      } catch { el.disabled = false; }
    },
    async designdel(el) {
      if (!(await ask('Удалить этот дизайн?'))) return;
      await call('design_delete', { id: Number(el.dataset.id) }); toast('Дизайн удалён'); render();
    },
    link: (el) => (tg && tg.openLink ? tg.openLink(el.href) : window.open(el.href, '_blank')),
    receipt: (el) => ACTS.link(el),
    copyid: (el) => { navigator.clipboard && navigator.clipboard.writeText(el.dataset.v); toast('ID скопирован'); },
  };
  $app.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]');
    if (el && ACTS[el.dataset.act]) { e.preventDefault(); ACTS[el.dataset.act](el); }
  });
  // Enter в поле формы — переход к следующему полю (на телефоне кнопка клавиатуры «Далее»), а не «ничего»
  const fields = () => [...$app.querySelectorAll('input:not([type=hidden]):not([type=file]):not([type=search]):not([disabled]), select, textarea')]
    .filter((x) => x.offsetParent !== null);
  $app.addEventListener('keydown', (e) => {
    const t = e.target;
    if (e.key !== 'Enter' || e.isComposing || !t.matches('input, select') || t.type === 'search') return;
    e.preventDefault();
    if (t.matches('[data-body-new]')) return ACTS.bodyok(t); // свой цвет корпуса — Enter = OK
    const list = fields(), next = list[list.indexOf(t) + 1];
    if (next) { next.focus(); if (next.select && next.tagName === 'INPUT' && next.type !== 'date' && next.type !== 'time') next.select(); }
    else t.blur(); // последнее поле — просто убираем клавиатуру
  });
  // подсказка клавиатуре телефона: на Enter показать «Далее»
  new MutationObserver(() => $app.querySelectorAll('input:not([enterkeyhint])').forEach((x) => x.setAttribute('enterkeyhint', x.type === 'search' ? 'search' : 'next')))
    .observe($app, { childList: true, subtree: true });

  // ряды чипов на компьютере: колесо мыши и перетаскивание листают их вбок (на телефоне — обычный свайп)
  $app.addEventListener('wheel', (e) => {
    // колесо мыши над полем с числом (сумма, штуки) не должно менять число: убираем фокус — страница просто листается
    if (e.target.matches('input[type=number]') && e.target === document.activeElement) { e.target.blur(); return; }
    const row = e.target.closest('.chips:not(.wrap)');
    if (row && row.scrollWidth > row.clientWidth && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { row.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  let drag = null;
  $app.addEventListener('pointerdown', (e) => {
    const row = e.pointerType === 'mouse' && e.target.closest('.chips:not(.wrap)');
    if (row) drag = { row, x: e.clientX, left: row.scrollLeft, moved: false };
  });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const dx = e.clientX - drag.x;
    if (Math.abs(dx) > 5) drag.moved = true;
    if (drag.moved) drag.row.scrollLeft = drag.left - dx;
  });
  window.addEventListener('pointerup', () => { setTimeout(() => { drag = null; }); });
  // после перетаскивания не нажимаем чип, на котором отпустили мышь
  $app.addEventListener('click', (e) => { if (drag?.moved) { e.stopPropagation(); e.preventDefault(); } }, true);
  // Повторный клиент: в новом заказе по телефону показываем его прошлые заказы и даём подставить данные
  async function clientLookup(input) {
    const box = document.getElementById('clientHint');
    if (!box) return;
    const phone = input.value;
    const c = phone9({ phone }).length === 9 ? await call('client_lookup', { phone }, { quiet: true }).catch(() => null) : null;
    if (input.value !== phone || !box.isConnected) return; // пока ждали, телефон уже поменяли
    S.clientHint = c;
    box.hidden = !c;
    if (!c) return;
    box.innerHTML = `<div>🔁 <b>Постоянный клиент${c.client ? ': ' + esc(c.client) : ''}</b></div>
      <div class="hint">${c.orders} зак.${c.closed ? ` (закрыто ${c.closed})` : ''} · последний ${fmtDate(c.last_date)} (№${c.last_id}) · всего ${money(c.total)} сум</div>
      <button class="btn sm ghost" data-act="clientfill">Подставить данные клиента</button>`;
  }
  $app.addEventListener('input', (e) => {
    const k = e.target.dataset.input;
    if (e.target.closest('#items')) recalcForm();
    // поменяли количество — у «Har xil rang» столько же выборов цвета, сколько штук
    if (e.target.matches('#items [data-f=qty]')) e.target.closest('.item').querySelectorAll('.colorset').forEach((set) => {
      if (set.dataset.multi === '1') redrawSet(set);
      else set.querySelector('[data-act=multi]').hidden = unitCount(e.target.value) < 2;
    });
    if (e.target.name === 'phone' && document.getElementById('clientHint')) {
      clearTimeout(ACTS.ct); ACTS.ct = setTimeout(() => clientLookup(e.target), 400);
    }
    if (k === 'q' || k === 'cq' || k === 'mq' || k === 'pq' || k === 'sq') {
      if (k === 'q') S.filters.q = e.target.value; else if (k === 'cq') S.clientQ = e.target.value;
      else if (k === 'pq') S.paste.q = e.target.value; else if (k === 'sq') S.stockQ = e.target.value; else S.mergeQ = e.target.value;
      clearTimeout(ACTS.qt); ACTS.qt = setTimeout(() => { const pos = e.target.selectionStart; render().then(() => { const s = $app.querySelector(`[data-input=${k}]`); if (s) { s.focus(); s.setSelectionRange(pos, pos); } }); }, 350);
    }
  });
  $app.addEventListener('change', async (e) => {
    const k = e.target.dataset.input;
    if (k === 'dfrom' || k === 'dto') { S.dash[k === 'dfrom' ? 'from' : 'to'] = e.target.value; render(); }
    if (k === 'fday' && e.target.value) { S.filters.day = e.target.value; render(); }
    if (k === 'promise') {
      const v = S.stack[S.stack.length - 1], d = e.target.value || null;
      if (d && (d < today() || d > addDays(today(), 366))) { haptic('error'); return toast('Сана нотўғри — йилни текширинг'); }
      await call('order_promise', { id: v.id, date: d }); haptic('success');
      toast(d ? `Қарз эслатмаси ${fmtDate(d)} куни келади` : 'Тўлаш санаси олиб ташланди'); render();
    }
    if (k === 'copydate' && e.target.value) { S.stack[S.stack.length - 1].date = e.target.value; render(); }
    if (k === 'scmonth' && e.target.value) { S.stack[S.stack.length - 1].month = e.target.value; render(); } // подставить внесённое за тот месяц
    if (e.target.dataset.demo !== undefined) { location.search = '?demo=' + e.target.value; }
    if (k === 'source') document.getElementById('igField').hidden = !isInstagram(e.target.value);
    if (k === 'excat') {
      const box = document.getElementById('exCatNew');
      box.hidden = e.target.value !== NEW_CAT;
      if (!box.hidden) box.focus();
    }
    if (e.target.dataset.fileProd !== undefined) {
      const product = e.target.value || null;
      if (e.target.dataset.mode === 'filerm') S.files[Number(e.target.dataset.fileProd)].product = product;
      else { await call('file_product', { id: Number(e.target.dataset.fileProd), product }); toast(product ? `Файл уйдёт в группу ${product}` : 'Файл уйдёт во все группы'); }
      return;
    }
    const file = e.target.files && e.target.files[0];
    if (file && e.target.dataset.receiptNew !== undefined) {
      try {
        showReceipt(await readReceipt(file));
      } catch (err) { toast(err.message); }
    }
    const files = [...((e.target.files) || [])];
    if (file && e.target.dataset.paste) {
      for (const f of e.target.dataset.paste === 'design' ? files : [file]) await setPaste(e.target.dataset.paste, f);
      e.target.value = '';
    }
    if (file && (e.target.dataset.designFor || e.target.dataset.designNew !== undefined)) { await putAnyDesign(files); e.target.value = ''; }
    if (file && e.target.dataset.fileNew !== undefined) { S.files.push(...files); paintFiles(); e.target.value = ''; }
    if (file && e.target.dataset.fileFor) {
      let ok = 0;
      for (const f of files) { toast(`Загружаю ${f.name}…`); if (await uploadFile(Number(e.target.dataset.fileFor), f)) ok++; }
      if (ok) { haptic('success'); toast(ok > 1 ? `Загружено файлов: ${ok}` : 'Файл загружен'); render(); }
    }
    if (file && e.target.dataset.receiptFor) {
      let receipt;
      try { receipt = await readReceipt(file); } catch (err) { return toast(err.message); }
      try {
        await call('payment_receipt', { id: Number(e.target.dataset.receiptFor), receipt }); haptic('success'); toast('Чек сохранён'); render();
      } catch { /* call уже показал ошибку */ }
    }
  });

  // ---------- вставка картинок: Ctrl+V и перетаскивание ----------
  // раздел «Чек и дизайн» перерисовываем точечно, чтобы не сбросить уже введённую сумму
  function paintPaste() {
    const P = S.paste;
    $app.querySelectorAll('[data-zone]').forEach((z) => {
      const k = z.dataset.zone, has = k === 'design' ? P.designs.length > 0 : !!P[k];
      z.classList.toggle('on', P.target === k);
      if (k === 'design') z.querySelector('.designs').innerHTML = designThumbs(P.designs, 'pdesignrm');
      else { const img = z.querySelector('img'); img.hidden = !has; if (has) img.src = P[k]; else img.removeAttribute('src'); }
      z.querySelector('.drop-empty').hidden = has;
      z.querySelector('[data-act=pclear]').hidden = !has;
    });
    const box = document.getElementById('payBox');
    if (box) box.hidden = !P.receipt;
  }
  // Поля «Чек» / «Дизайн» в форме и карточке заказа: выделенное рамкой принимает Ctrl+V
  function paintPz() {
    const zones = [...$app.querySelectorAll('[data-pz]')];
    if (zones.length && !zones.some((z) => z.dataset.pz === S.pz)) S.pz = zones[0].dataset.pz;
    zones.forEach((z) => z.classList.toggle('on', z.dataset.pz === S.pz));
  }
  $app.addEventListener('click', (e) => {
    const z = e.target.closest('[data-pz]');
    if (z) { S.pz = z.dataset.pz; paintPz(); }
  });
  // чек к новой оплате (форма заказа и карточка заказа)
  function showReceipt(data) {
    S.receipt = data;
    const img = document.getElementById('receiptPreview'); img.src = data; img.hidden = false;
    document.getElementById('receiptEmpty').hidden = true;
    haptic('success'); toast('Чек вставлен');
  }
  // миниатюры дизайнов в форме заказа (ещё не сохранены)
  function paintDesigns() {
    const list = document.getElementById('designList');
    if (!list) return;
    list.innerHTML = designThumbs(S.designs, 'designrm');
    document.getElementById('designEmpty').hidden = S.designs.length > 0;
  }
  // повтор заказа: дизайны старого заказа скачиваем по временным ссылкам и кладём в форму как новые
  async function copyDesigns(urls) {
    const list = document.getElementById('designList');
    let failed = 0;
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(res.status);
        const image = await readReceipt(await res.blob(), 2400, 0.9);
        if (!list.isConnected) return; // форму уже закрыли
        S.designs.push(image); paintDesigns();
      } catch { failed++; }
    }
    if (failed) toast(`Не удалось скопировать дизайнов: ${failed} — добавьте их вручную`);
  }
  // файлы дизайна (.cdr, .pdf): сервер даёт подписанную ссылку, файл уходит в хранилище напрямую
  const FILE_MAX = 50 * 1024 * 1024;
  const fileSize = (n) => (n > 1048576 ? (n / 1048576).toFixed(1).replace('.', ',') + ' МБ' : Math.max(1, Math.round(n / 1024)) + ' КБ');
  // у заказа несколько товаров — файл привязывается к своему: в группу цеха уходит только его файл
  // (не выбран — уходит во все группы заказа)
  // группы цехов — в списке всегда: файл уходит в группу, даже если такого товара нет в заказе
  const FILE_GROUPS = ['Визитка', 'Печать', 'Табличка', 'Бейдж', 'Наклейка', 'Сертификат'];
  const fileProduct = (f, products, mode) => `<select class="fileprod" data-file-prod="${f.id ?? f.k}" data-mode="${mode}">
      <option value="">Во все группы</option>${[...new Set([...products, ...FILE_GROUPS])].map((p) => `<option${f.product === p ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select>`;
  const filesList = (list, act, products = []) => list.length ? `<div class="list">${list.map((f, k) => `<div class="row">
      <div class="grow">${f.url ? `<a href="${esc(f.url)}" data-act="link">📄 ${esc(f.name)}</a>` : `📄 ${esc(f.name)}`}<div class="sub">${f.size ? fileSize(f.size) : ''}</div>
      ${fileProduct({ id: f.id, k, product: f.product }, [...new Set(products)], act)}</div>
      <button class="btn sm danger" data-act="${act}" data-id="${f.id ?? k}">✕</button></div>`).join('')}</div>` : '<div class="hint">Файл ещё не прикреплён</div>';
  const paintFiles = () => {
    const box = document.getElementById('newFiles');
    const products = itemRows().map((r) => r.dataset.product);
    S.files.forEach((f) => { if (f.product && !products.includes(f.product) && !FILE_GROUPS.includes(f.product)) f.product = null; }); // товар убрали из заказа
    if (box) box.innerHTML = filesList(S.files, 'filerm', products);
  };
  async function uploadFile(orderId, f, quiet = false) {
    if (f.size > FILE_MAX) { toast(`${f.name}: больше 50 МБ`); return false; }
    try {
      const up = await call('file_upload_url', { order_id: orderId, name: f.name, size: f.size }, { quiet });
      if (!window.IS_DEMO) {
        const body = new FormData(); body.append('cacheControl', '3600'); body.append('', f);
        const res = await fetch(up.url, { method: 'PUT', body });
        if (!res.ok) throw new Error('Файл не загрузился (' + res.status + ')');
      }
      await call('file_add', { order_id: orderId, path: up.path, name: f.name, size: f.size, product: f.product || null }, { quiet });
      return true;
    } catch (err) { if (!quiet) toast(err.message); return false; }
  }
  // дизайны: в карточке заказа сохраняются сразу, в форме — вместе с заказом; можно несколько за раз
  async function putDesigns(files) {
    const images = [];
    for (const f of files) {
      try { images.push(await readReceipt(f, 2400, 0.9)); } catch (err) { toast(err.message); }
    }
    if (!images.length) return;
    const input = $app.querySelector('[data-design-for]');
    if (input) {
      let saved = 0;
      for (const image of images) {
        toast(images.length > 1 ? `Сохраняю дизайн ${saved + 1} из ${images.length}…` : 'Сохраняю дизайн…');
        try { await call('design_add', { order_id: Number(input.dataset.designFor), image }); saved++; }
        catch { break; /* call уже показал ошибку */ }
      }
      if (saved) { haptic('success'); toast(saved > 1 ? `Сохранено дизайнов: ${saved}` : 'Дизайн сохранён'); render(); }
      return;
    }
    S.designs.push(...images);
    paintDesigns();
    haptic('success'); toast(`Дизайнов: ${S.designs.length} — сохранятся вместе с заказом`);
  }
  const isImage = (f) => f.type.startsWith('image/') && !/\.(cdr|ai|eps|psd)$/i.test(f.name);
  async function putAnyDesign(files) {
    const images = files.filter(isImage), others = files.filter((f) => !isImage(f));
    if (others.length) await putDesignFiles(others);
    if (images.length) await putDesigns(images);
  }
  // в карточке заказа файл грузится сразу, в форме — вместе с заказом
  async function putDesignFiles(files) {
    const forId = $app.querySelector('[data-file-for]')?.dataset.fileFor;
    if (forId) {
      let ok = 0;
      for (const f of files) { toast(`Загружаю ${f.name}…`); if (await uploadFile(Number(forId), f)) ok++; }
      if (ok) { haptic('success'); toast(ok > 1 ? `Загружено файлов: ${ok}` : 'Файл загружен'); render(); }
    } else if ($app.querySelector('[data-file-new]')) {
      S.files.push(...files); paintFiles();
      haptic('success'); toast(`Файлов: ${S.files.length} — загрузятся вместе с заказом`);
    } else toast('Откройте заказ, чтобы прикрепить файл дизайна');
  }
  const putPz = async (kind, files) => {
    if (kind === 'design') return putDesigns(files);
    try { showReceipt(await readReceipt(files[0])); } catch (err) { toast(err.message); }
  };
  async function setPaste(k, file) {
    try {
      if (k === 'design') S.paste.designs.push(await readReceipt(file, 2400, 0.9));
      else S.paste[k] = await readReceipt(file);
    } catch (err) { return toast(err.message); }
    paintPaste(); haptic('success');
    toast(k === 'design' ? `Дизайнов: ${S.paste.designs.length}` : S.paste.orderId ? 'Чек вставлен' : 'Чек вставлен — выберите заказ');
  }
  const isPasteTab = () => !S.stack.length && S.tab === 'paste';
  const imageFiles = (dt) => {
    const files = [...((dt && dt.files) || [])].filter((f) => f.type.startsWith('image/'));
    return files.length ? files
      : [...((dt && dt.items) || [])].filter((i) => i.kind === 'file' && i.type.startsWith('image/')).map((i) => i.getAsFile());
  };
  document.addEventListener('paste', async (e) => {
    const files = imageFiles(e.clipboardData);
    if (!files.length) return; // обычный текст вставляется как всегда
    if (isPasteTab()) {
      e.preventDefault();
      for (const f of S.paste.target === 'design' ? files : files.slice(0, 1)) await setPaste(S.paste.target, f);
      return;
    }
    // в карточке заказа и в форме Ctrl+V прикрепляет чек к новой оплате
    paintPz();
    if ($app.querySelector(`[data-pz=${S.pz}]`)) { e.preventDefault(); putPz(S.pz, files); }
    else toast('Здесь некуда вставить картинку — откройте раздел «📎 Чеки»');
  });
  // перетаскивание: файл никогда не открывается в окне Telegram; картинка — в чек или дизайн, .cdr / .pdf — в «Файл дизайна»
  const hasFiles = (e) => [...((e.dataTransfer && e.dataTransfer.types) || [])].includes('Files');
  document.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const z = e.target.closest && e.target.closest(isPasteTab() ? '[data-zone]' : '[data-pz]');
    if (z) z.classList.add('over');
  });
  document.addEventListener('dragleave', (e) => { const z = e.target.closest && e.target.closest('[data-zone], [data-pz]'); if (z) z.classList.remove('over'); });
  document.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    const z = e.target.closest && e.target.closest(isPasteTab() ? '[data-zone]' : '[data-pz]');
    if (z) z.classList.remove('over');
    const all = [...e.dataTransfer.files];
    if (isPasteTab()) {
      const files = all.filter(isImage);
      if (!z || !files.length) return toast('Перетащите картинку в чек или дизайн');
      const k = z.dataset.zone;
      S.paste.target = k;
      (async () => { for (const f of k === 'design' ? files : files.slice(0, 1)) await setPaste(k, f); })();
      return;
    }
    const images = all.filter(isImage), others = all.filter((f) => !isImage(f));
    if (others.length) putDesignFiles(others);
    if (!images.length) return;
    // картинку — туда, куда бросили (чек или дизайн); мимо зон — в дизайн
    const kind = z ? z.dataset.pz : $app.querySelector('[data-pz=design]') ? 'design' : null;
    if (!kind) return toast('Здесь некуда прикрепить картинку');
    S.pz = kind; paintPz(); putPz(kind, images);
  });

  function demoBar() {
    if (!window.IS_DEMO) return '';
    const cur = new URLSearchParams(location.search).get('demo') || 'owner';
    return `<div class="demo-bar">Демо-режим, данные не сохраняются. Смотреть как:
      <select data-demo>${['owner', 'rop', 'spender', 'finance', 'designer', 'MY', 'SH', 'D', 'V'].map((r) => `<option ${r === cur ? 'selected' : ''} value="${r}">${r === 'owner' ? 'руководитель' : r === 'rop' ? 'РОП' : r === 'spender' ? 'расходы' : r === 'finance' ? 'молиячи' : r === 'designer' ? 'дизайнер' : 'менеджер ' + r}</option>`).join('')}</select></div>`;
  }

  // ---------- старт ----------
  async function start() {
    if (tg) { tg.ready(); tg.expand(); if (tg.initData) document.documentElement.classList.add('tg'); }
    if (tg && tg.onEvent) {
      tg.onEvent('fullscreenChanged', () => render());
      tg.onEvent('fullscreenFailed', (e) => toast(e && e.error === 'UNSUPPORTED'
        ? 'Этот Telegram не умеет полный экран — обновите Telegram Desktop' : 'Не удалось открыть на весь экран'));
    }
    if (!window.IS_DEMO && !(tg && tg.initData)) {
      $app.innerHTML = '<div class="center"><h1>Откройте через Telegram</h1><p class="hint">Это приложение работает внутри бота. Для просмотра без Telegram добавьте к адресу <b>?demo</b>.</p></div>';
      return;
    }
    try {
      // список заказов (первая вкладка) грузим одновременно со справочниками, а не после них
      cached('orders', range(S.filters.period)).catch(() => {}); // у роли «Расходы» просто вернёт отказ
      const me = await window.api('me');
      S.user = me.user; setMe(me); $tabs.hidden = false;
      $tabs.querySelector('[data-tab=clients]').hidden = !seesAll(); // клиентская база — руководителю и РОП
      $tabs.querySelector('[data-tab=spend]').hidden = !isRop(); // РОП ўзи билган расходларни киритади (свои)
      if (isSpender()) {
        [...$tabs.children].forEach((b) => { b.hidden = !['spend', 'more'].includes(b.dataset.tab); });
        S.tab = 'spend';
      }
      if (isFinance() || isDelivery() || isPrinter()) {
        [...$tabs.children].forEach((b) => { b.hidden = b.dataset.tab !== 'more'; });
        S.tab = 'more';
      }
      if (new URLSearchParams(location.search).get('tab') === 'more') S.tab = 'more'; // кнопка из уведомления о заявке
      render();
    } catch (e) {
      if (e.error === 'not_registered' || e.message === 'not_registered') {
        // rejected — заявку отклонили; approved — доступ был, но сотрудника отключили
        $app.innerHTML = e.request && e.request !== 'pending'
          ? `<div class="center"><h1>Нет доступа</h1><p class="hint">Доступ закрыт руководителем. Если это ошибка, напишите ему.</p></div>`
          : `<div class="center"><h1>Заявка отправлена</h1><p>Руководитель получил уведомление и откроет вам доступ.</p>
          <p class="hint">Ваш Telegram ID: <b>${esc(e.telegram_id)}</b></p>
          <p class="hint">Когда доступ откроют, бот пришлёт сообщение. Тогда закройте и снова откройте приложение.</p></div>`;
      } else {
        $app.innerHTML = `<div class="center"><h1>Не удалось подключиться</h1><p class="hint">${esc(e.message)}</p><button class="btn" onclick="location.reload()">Повторить</button></div>`;
      }
    }
  }
  start();
})();
