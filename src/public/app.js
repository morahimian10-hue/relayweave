const I18N = {
  en: {
    tagline: 'Local-first multi-provider LLM router',
    checking: 'Checking…',
    healthy: 'Healthy',
    unreachable: 'Unreachable',
    resetCircuits: 'Reset Circuits',
    refresh: 'Refresh',
    tabOverview: 'Overview',
    tabProviders: 'Providers & Vault',
    tabSettings: 'Keys & Routing',
    tabLogs: 'Request Logs',
    kpiRequests: 'Total Requests',
    kpiSuccessRate: 'Success Rate',
    kpiAvgLatency: 'Avg Latency',
    kpiProviders: 'Active Providers',
    latencyChartTitle: 'Recent Request Latency',
    playgroundTitle: 'Routing Playground',
    localOnly: 'Local Gateway',
    labelStrategy: 'Route / Model',
    labelPrompt: 'Prompt',
    sendRequest: 'Send Test Request',
    quickStartTitle: 'Unified Endpoints',
    addProviderTitle: 'Add Provider Route',
    vaultHint: 'API keys are encrypted at rest with AES-256-GCM',
    labelPreset: 'Preset',
    labelName: 'Display Name',
    labelAdapter: 'Adapter',
    labelBaseUrl: 'Base URL',
    labelModels: 'Models (comma-separated)',
    labelApiKey: 'API Key (optional for local/mock)',
    labelPriority: 'Priority (lower first)',
    labelQuality: 'Quality Score (0–100)',
    labelCost: 'Cost per 1M tokens ($)',
    labelDailyCap: 'Daily Request Limit (0=∞)',
    labelMockBehavior: 'Mock Behavior',
    saveProvider: 'Save Provider',
    configuredProviders: 'Configured Providers',
    gatewayKeysTitle: 'Gateway Client Keys',
    createKey: 'Create Key',
    routingPolicyTitle: 'Routing & Circuit Policy',
    defaultStrategyLabel: 'Default Strategy',
    circuitThreshold: 'Circuit Failure Threshold',
    circuitCooldown: 'Circuit Cooldown (ms)',
    fusionFanout: 'Fusion Panel Size',
    fusionJudge: 'Fusion Judge Route',
    enableFusion: 'Enable Fusion mode (model: "fusion")',
    requireAuth: 'Require gateway API key for /v1/* and /api/chat',
    saveSettings: 'Save Policy',
    logsTitle: 'Request Logs (Metadata Only)',
    filterAll: 'All',
    filterOk: 'Success',
    filterErrors: 'Errors',
    privacyNote: 'Prompts, completions, and upstream API keys are never written to SQLite logs.',
    switchLang: 'فارسی',
    noProviders: 'No providers configured yet. Add one above or run "relayweave demo".',
    noKeys: 'No gateway keys created yet.',
    noLogs: 'No requests logged yet. Send a test prompt in the Playground.',
    test: 'Test',
    enable: 'Enable',
    disable: 'Disable',
    delete: 'Delete',
    revoke: 'Revoke',
    copy: 'Copy',
    copied: 'Copied to clipboard',
    saveKeyOnce: 'Save this gateway key now — it will not be shown again:',
  },
  fa: {
    tagline: 'روتر محلی و امن برای مدیریت چند ارائه‌دهنده LLM',
    checking: 'در حال بررسی…',
    healthy: 'فعال و سالم',
    unreachable: 'غیرقابل دسترس',
    resetCircuits: 'بازنشانی Circuit',
    refresh: 'بروزرسانی',
    tabOverview: 'نمای کلی',
    tabProviders: 'سرویس‌ها و گاوصندوق',
    tabSettings: 'کلیدها و مسیریابی',
    tabLogs: 'گزارش درخواست‌ها',
    kpiRequests: 'مجموع درخواست‌ها',
    kpiSuccessRate: 'نرخ موفقیت',
    kpiAvgLatency: 'میانگین تاخیر',
    kpiProviders: 'سرویس‌های فعال',
    latencyChartTitle: 'نمودار تاخیر درخواست‌های اخیر',
    playgroundTitle: 'آزمایشگاه مسیریابی',
    localOnly: 'درگاه محلی',
    labelStrategy: 'استراتژی / مدل',
    labelPrompt: 'پرامپت',
    sendRequest: 'ارسال درخواست آزمایشی',
    quickStartTitle: 'آدرس‌های سازگار',
    addProviderTitle: 'افزودن سرویس جدید',
    vaultHint: 'کلیدهای API با AES-256-GCM رمزنگاری می‌شوند',
    labelPreset: 'الگوی آماده',
    labelName: 'نام نمایشی',
    labelAdapter: 'آداپتور پروتکل',
    labelBaseUrl: 'آدرس پایه (Base URL)',
    labelModels: 'مدل‌ها (با کاما جدا کنید)',
    labelApiKey: 'کلید API (برای محلی/شبیه‌ساز اختیاری)',
    labelPriority: 'اولویت (عدد کمتر = بالاتر)',
    labelQuality: 'امتیاز کیفیت (۰ تا ۱۰۰)',
    labelCost: 'هزینه هر ۱ میلیون توکن ($)',
    labelDailyCap: 'سقف روزانه درخواست (۰ = نامحدود)',
    labelMockBehavior: 'رفتار شبیه‌ساز',
    saveProvider: 'ذخیره سرویس',
    configuredProviders: 'سرویس‌های ثبت‌شده',
    gatewayKeysTitle: 'کلیدهای دسترسی درگاه',
    createKey: 'ساخت کلید',
    routingPolicyTitle: 'تنظیمات مسیریابی و Circuit Breaker',
    defaultStrategyLabel: 'استراتژی پیش‌فرض',
    circuitThreshold: 'آستانه خطای Circuit',
    circuitCooldown: 'زمان خنک‌شدن (میلی‌ثانیه)',
    fusionFanout: 'تعداد مدل‌ها در Fusion',
    fusionJudge: 'مسیر مدل داور در Fusion',
    enableFusion: 'فعال‌سازی حالت ترکیبی (model: "fusion")',
    requireAuth: 'الزامی‌کردن کلید درگاه برای /v1/* و /api/chat',
    saveSettings: 'ذخیره تنظیمات',
    logsTitle: 'گزارش درخواست‌ها (فقط فراداده)',
    filterAll: 'همه',
    filterOk: 'موفق',
    filterErrors: 'خطاها',
    privacyNote: 'متن پرامپت‌ها، پاسخ‌ها و کلیدهای API هرگز در SQLite ذخیره نمی‌شوند.',
    switchLang: 'English',
    noProviders: 'هنوز سرویسی اضافه نشده است. از فرم بالا اضافه کنید یا دستور relayweave demo را اجرا کنید.',
    noKeys: 'هنوز کلیدی برای درگاه ساخته نشده است.',
    noLogs: 'هنوز درخواستی ثبت نشده است. یک پرامپت در آزمایشگاه ارسال کنید.',
    test: 'تست',
    enable: 'فعال',
    disable: 'غیرفعال',
    delete: 'حذف',
    revoke: 'ابطال',
    copy: 'کپی',
    copied: 'در کلیپ‌بورد کپی شد',
    saveKeyOnce: 'این کلید را همین الان ذخیره کنید — دوباره نمایش داده نمی‌شود:',
  },
};

const state = {
  lang: localStorage.getItem('relayweave_lang') === 'fa' ? 'fa' : 'en',
  overview: null,
  presets: [],
};

const $ = (id) => document.getElementById(id);

function t(key) {
  return I18N[state.lang]?.[key] ?? I18N.en[key] ?? key;
}

function el(tag, attrs = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'className') node.className = v;
    else if (k === 'textContent') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') {
      node.addEventListener(k.slice(2).toLowerCase(), v);
    } else {
      node.setAttribute(k, v === true ? '' : String(v));
    }
  }
  for (const child of Array.isArray(children) ? children : [children]) {
    if (child == null) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._timer);
  showToast._timer = setTimeout(() => toast.classList.add('hidden'), 2800);
}

async function api(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && typeof options.body === 'object') {
    headers['content-type'] = 'application/json';
    options.body = JSON.stringify(options.body);
  }
  const res = await fetch(path, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data?.error?.message || `HTTP ${res.status}`);
  }
  return data;
}

function applyLanguage() {
  const isFa = state.lang === 'fa';
  document.documentElement.lang = isFa ? 'fa' : 'en';
  document.documentElement.dir = isFa ? 'rtl' : 'ltr';
  document.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  $('langToggleBtn').textContent = t('switchLang');
  if (state.overview) {
    renderOverview(state.overview);
    renderProviders(state.overview.providers);
    renderKeys(state.overview.gatewayKeys);
  }
}

function renderLatencyChart(series) {
  const svg = $('latencyChart');
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  const NS = 'http://www.w3.org/2000/svg';

  const mk = (tag, attrs) => {
    const n = document.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, String(v));
    return n;
  };

  const w = 640;
  const h = 180;
  const pad = 18;
  for (let i = 0; i <= 3; i++) {
    const y = pad + ((h - pad * 2) * i) / 3;
    svg.appendChild(mk('line', { x1: pad, y1: y, x2: w - pad, y2: y, stroke: '#283440', 'stroke-width': 1 }));
  }

  if (!series || series.length === 0) {
    $('chartCaption').textContent = '—';
    return;
  }

  const maxLat = Math.max(20, ...series.map((s) => s.latencyMs || 0));
  $('chartCaption').textContent = `max ${maxLat} ms (${series.length})`;

  const pts = series.map((s, idx) => {
    const x =
      series.length === 1
        ? w / 2
        : pad + (idx / (series.length - 1)) * (w - pad * 2);
    const y = h - pad - ((s.latencyMs || 0) / maxLat) * (h - pad * 2);
    return { x, y, ok: s.status < 400 };
  });

  if (pts.length >= 2) {
    const d = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    svg.appendChild(
      mk('path', { d, fill: 'none', stroke: '#2dd4bf', 'stroke-width': 2.5, 'stroke-linejoin': 'round' }),
    );
  }
  for (const p of pts) {
    svg.appendChild(
      mk('circle', {
        cx: p.x.toFixed(1),
        cy: p.y.toFixed(1),
        r: 4,
        fill: p.ok ? '#34d399' : '#f87171',
      }),
    );
  }
}

function renderOverview(data) {
  const s = data.summary;
  $('kpiRequests').textContent = String(s.totalRequests);
  $('kpiTokens').textContent = `${(s.totalInputTokens + s.totalOutputTokens).toLocaleString()} tokens`;
  $('kpiSuccessRate').textContent = `${s.successRate}%`;
  $('kpiErrors').textContent = `${s.errorRequests} errors`;
  $('kpiAvgLatency').textContent = `${s.avgLatencyMs} ms`;
  $('kpiStrategy').textContent = data.settings.defaultStrategy;

  const activeProviders = data.providers.filter((p) => p.enabled).length;
  const openCircuits = Object.values(data.circuits || {}).filter((c) => c.status === 'open').length;
  $('kpiProviders').textContent = `${activeProviders}/${data.providers.length}`;
  $('kpiOpenCircuits').textContent = `${openCircuits} open circuits`;

  renderLatencyChart(s.recentSeries);
}

function populatePresets(presets) {
  state.presets = presets;
  const sel = $('provPreset');
  if (sel.children.length > 0) return;
  for (const p of presets) {
    sel.appendChild(el('option', { value: p.id, textContent: p.label }));
  }
  sel.addEventListener('change', () => {
    const preset = state.presets.find((item) => item.id === sel.value);
    if (!preset) return;
    $('provName').value = preset.label;
    $('provAdapter').value = preset.adapter;
    $('provBaseUrl').value = preset.baseUrl;
    $('provModels').value = preset.defaultModels.join(', ');
    $('provQuality').value = String(preset.defaultQuality);
    $('provCost').value = String(preset.defaultCostPer1M);
  });
}

function renderProviders(providers) {
  $('providerCount').textContent = String(providers.length);
  const wrap = $('providersList');
  while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
  if (providers.length === 0) {
    wrap.appendChild(el('div', { className: 'empty-state', textContent: t('noProviders') }));
    return;
  }

  const tbody = el('tbody');
  for (const p of providers) {
    const circuitStatuses = (p.routes || []).map((r) => r.circuit?.status || 'closed');
    const worstCircuit = circuitStatuses.includes('open')
      ? 'open'
      : circuitStatuses.includes('half_open')
        ? 'half_open'
        : 'closed';
    const circuitBadgeClass =
      worstCircuit === 'open' ? 'badge badge-err' : worstCircuit === 'half_open' ? 'badge badge-warn' : 'badge badge-ok';

    const tr = el('tr', {}, [
      el('td', {}, [
        el('div', { textContent: p.name }),
        el('code', { textContent: p.id }),
      ]),
      el('td', {}, [el('span', { className: 'badge', textContent: p.adapter })]),
      el('td', {}, [
        el('div', { textContent: p.models.join(', ') }),
        el('span', { className: 'muted small', textContent: `prio ${p.priority} · Q${p.qualityScore} · $${p.costPer1M}/1M` }),
      ]),
      el('td', {}, [el('code', { textContent: p.keyPreview || '—' })]),
      el('td', {}, [
        el('span', { className: circuitBadgeClass, textContent: worstCircuit }),
        p.dailyRequestLimit > 0
          ? el('div', { className: 'muted small', textContent: `${p.dailyUsed}/${p.dailyRequestLimit}` })
          : null,
      ]),
      el('td', {}, [
        el('div', { className: 'row-actions' }, [
          el('button', {
            className: 'btn btn-ghost btn-sm',
            textContent: t('test'),
            onClick: async () => {
              try {
                const res = await api(`/api/providers/${p.id}/test`, { method: 'POST' });
                showToast(
                  res.ok
                    ? `${p.name}: OK (${res.latencyMs}ms)`
                    : `${p.name}: FAIL (${res.error})`,
                );
                await loadAll();
              } catch (err) {
                showToast(err.message);
              }
            },
          }),
          el('button', {
            className: 'btn btn-ghost btn-sm',
            textContent: p.enabled ? t('disable') : t('enable'),
            onClick: async () => {
              await api(`/api/providers/${p.id}`, {
                method: 'PATCH',
                body: { enabled: !p.enabled },
              });
              await loadAll();
            },
          }),
          el('button', {
            className: 'btn btn-danger btn-sm',
            textContent: t('delete'),
            onClick: async () => {
              await api(`/api/providers/${p.id}`, { method: 'DELETE' });
              showToast(`${p.name} removed`);
              await loadAll();
            },
          }),
        ]),
      ]),
    ]);
    tbody.appendChild(tr);
  }

  const table = el('table', {}, [
    el('thead', {}, [
      el('tr', {}, [
        el('th', { textContent: 'Provider' }),
        el('th', { textContent: 'Adapter' }),
        el('th', { textContent: 'Models / Policy' }),
        el('th', { textContent: 'Vault Key' }),
        el('th', { textContent: 'Circuit' }),
        el('th', { textContent: 'Actions' }),
      ]),
    ]),
    tbody,
  ]);
  wrap.appendChild(table);
}

function renderKeys(keys) {
  const wrap = $('keysList');
  while (wrap.firstChild) wrap.removeChild(wrap.firstChild);
  if (keys.length === 0) {
    wrap.appendChild(el('div', { className: 'empty-state', textContent: t('noKeys') }));
    return;
  }
  const tbody = el('tbody');
  for (const k of keys) {
    tbody.appendChild(
      el('tr', {}, [
        el('td', { textContent: k.label }),
        el('td', {}, [el('code', { textContent: k.keyPrefix })]),
        el('td', {}, [
          el('span', {
            className: k.revoked ? 'badge badge-err' : 'badge badge-ok',
            textContent: k.revoked ? 'revoked' : 'active',
          }),
        ]),
        el('td', {}, [
          k.revoked
            ? el('span', { className: 'muted', textContent: '—' })
            : el('button', {
                className: 'btn btn-danger btn-sm',
                textContent: t('revoke'),
                onClick: async () => {
                  await api(`/api/keys/${k.id}`, { method: 'DELETE' });
                  await loadAll();
                },
              }),
        ]),
      ]),
    );
  }
  wrap.appendChild(
    el('table', {}, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { textContent: 'Label' }),
          el('th', { textContent: 'Prefix' }),
          el('th', { textContent: 'Status' }),
          el('th', { textContent: 'Action' }),
        ]),
      ]),
      tbody,
    ]),
  );
}

function renderSettings(settings) {
  $('setDefaultStrategy').value = settings.defaultStrategy;
  $('setCircuitThreshold').value = String(settings.circuitFailureThreshold);
  $('setCircuitCooldown').value = String(settings.circuitCooldownMs);
  $('setFusionFanout').value = String(settings.fusionFanout);
  $('setFusionJudge').value = settings.fusionJudgeModel;
  $('setFusionEnabled').checked = Boolean(settings.fusionEnabled);
  $('setRequireAuth').checked = Boolean(settings.requireAuth);
}

async function loadLogs() {
  const status = $('logFilter').value;
  const data = await api(`/api/logs?limit=80${status ? `&status=${encodeURIComponent(status)}` : ''}`);
  const wrap = $('logsList');
  while (wrap.firstChild) wrap.removeChild(wrap.firstChild);

  if (data.logs.length === 0) {
    wrap.appendChild(el('div', { className: 'empty-state', textContent: t('noLogs') }));
    return;
  }

  const tbody = el('tbody');
  for (const l of data.logs) {
    const hopCount = Array.isArray(l.attempts) ? l.attempts.length : 0;
    tbody.appendChild(
      el('tr', {}, [
        el('td', {}, [el('span', { className: 'muted small', textContent: l.ts.slice(11, 19) })]),
        el('td', {}, [el('span', { className: 'badge', textContent: l.protocol })]),
        el('td', {}, [el('code', { textContent: l.strategy })]),
        el('td', {}, [
          el('div', { textContent: l.selectedProviderName || '—' }),
          el('code', { textContent: l.selectedModel || l.errorCode || '—' }),
        ]),
        el('td', { textContent: hopCount > 1 ? `${hopCount} (failover)` : String(hopCount) }),
        el('td', {}, [
          el('span', {
            className: l.status < 400 ? 'badge badge-ok' : 'badge badge-err',
            textContent: String(l.status),
          }),
        ]),
        el('td', { textContent: `${l.latencyMs} ms` }),
        el('td', { textContent: `${l.inputTokens}/${l.outputTokens}` }),
      ]),
    );
  }
  wrap.appendChild(
    el('table', {}, [
      el('thead', {}, [
        el('tr', {}, [
          el('th', { textContent: 'Time' }),
          el('th', { textContent: 'Proto' }),
          el('th', { textContent: 'Strategy' }),
          el('th', { textContent: 'Selected Route' }),
          el('th', { textContent: 'Hops' }),
          el('th', { textContent: 'Status' }),
          el('th', { textContent: 'Latency' }),
          el('th', { textContent: 'In/Out' }),
        ]),
      ]),
      tbody,
    ]),
  );
}

async function loadAll() {
  try {
    const data = await api('/api/overview');
    state.overview = data;
    $('healthPill').textContent = t('healthy');
    $('healthPill').className = 'pill pill-live';
    populatePresets(data.presets || []);
    renderOverview(data);
    renderProviders(data.providers || []);
    renderKeys(data.gatewayKeys || []);
    renderSettings(data.settings);
    await loadLogs();
  } catch (err) {
    $('healthPill').textContent = t('unreachable');
    $('healthPill').className = 'pill pill-err';
    showToast(err.message);
  }
}

document.querySelectorAll('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
    document.querySelectorAll('.panel').forEach((x) => x.classList.remove('active'));
    tab.classList.add('active');
    $(`panel-${tab.dataset.tab}`).classList.add('active');
  });
});

$('langToggleBtn').addEventListener('click', () => {
  state.lang = state.lang === 'en' ? 'fa' : 'en';
  localStorage.setItem('relayweave_lang', state.lang);
  applyLanguage();
});

$('refreshBtn').addEventListener('click', loadAll);
$('resetCircuitsBtn').addEventListener('click', async () => {
  try {
    await api('/api/circuits/reset', { method: 'POST' });
    showToast('Circuit breakers reset');
    await loadAll();
  } catch (err) {
    showToast(err.message);
  }
});

$('logFilter').addEventListener('change', loadLogs);

$('playgroundForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = $('playSendBtn');
  const out = $('playOutput');
  btn.disabled = true;
  out.classList.remove('hidden');
  out.textContent = '…';
  try {
    const data = await api('/api/playground', {
      method: 'POST',
      body: {
        model: $('playModel').value,
        prompt: $('playPrompt').value.trim() || 'Explain circuit breakers in two sentences.',
      },
    });
    const content = data?.choices?.[0]?.message?.content ?? '';
    const meta = data?.relayweave ?? {};
    out.textContent = `${content}\n\n— route: ${meta.route || '—'} | strategy: ${meta.strategy || '—'} | latency: ${meta.latencyMs ?? 0}ms | failover: ${Boolean(meta.failover)}`;
    await loadAll();
  } catch (err) {
    out.textContent = `Error: ${err.message}`;
  } finally {
    btn.disabled = false;
  }
});

$('providerForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/providers', {
      method: 'POST',
      body: {
        name: $('provName').value,
        adapter: $('provAdapter').value,
        baseUrl: $('provBaseUrl').value,
        models: $('provModels').value,
        apiKey: $('provApiKey').value,
        priority: Number($('provPriority').value),
        qualityScore: Number($('provQuality').value),
        costPer1M: Number($('provCost').value),
        dailyRequestLimit: Number($('provDailyCap').value),
        mockBehavior: $('provMock').value,
      },
    });
    $('provApiKey').value = '';
    showToast('Provider saved (key encrypted with AES-256-GCM)');
    await loadAll();
  } catch (err) {
    showToast(err.message);
  }
});

$('keyForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const res = await api('/api/keys', {
      method: 'POST',
      body: { label: $('keyLabel').value.trim() || 'Local Client' },
    });
    $('keyLabel').value = '';
    const banner = $('newKeyBanner');
    while (banner.firstChild) banner.removeChild(banner.firstChild);
    banner.classList.remove('hidden');
    banner.appendChild(el('span', { textContent: t('saveKeyOnce') }));
    banner.appendChild(
      el('div', { className: 'row-actions' }, [
        el('code', { textContent: res.key.apiKey }),
        el('button', {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: t('copy'),
          onClick: async () => {
            await navigator.clipboard.writeText(res.key.apiKey);
            showToast(t('copied'));
          },
        }),
      ]),
    );
    await loadAll();
  } catch (err) {
    showToast(err.message);
  }
});

$('settingsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await api('/api/settings', {
      method: 'PATCH',
      body: {
        defaultStrategy: $('setDefaultStrategy').value,
        circuitFailureThreshold: Number($('setCircuitThreshold').value),
        circuitCooldownMs: Number($('setCircuitCooldown').value),
        fusionFanout: Number($('setFusionFanout').value),
        fusionJudgeModel: $('setFusionJudge').value,
        fusionEnabled: $('setFusionEnabled').checked,
        requireAuth: $('setRequireAuth').checked,
      },
    });
    showToast('Routing policy updated');
    await loadAll();
  } catch (err) {
    showToast(err.message);
  }
});

applyLanguage();
loadAll();
