/* 小助手 + 设置 —— 羽落星城盘点（纯前端，localStorage 持久化） */
(function () {
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const cfg = () => { try { return JSON.parse(localStorage.getItem('yuluo-assistant') || '{}'); } catch { return {}; } };
  const save = c => { localStorage.setItem('yuluo-assistant', JSON.stringify(c)); };
  let timer = null;
  function startTimer() {
    if (timer) { clearInterval(timer); timer = null; }
    const c = cfg();
    if (!c.restEnabled) return;
    const min = Math.max(1, Number(c.restMin) || 30);
    timer = setInterval(() => {
      try {
        if (typeof Notification === 'function') {
          if (Notification.permission === 'granted') new Notification('羽落星城盘点 · 休息一下', { body: c.restMsg || '该休息了，起来活动一下。' });
          else if (Notification.permission !== 'denied') Notification.requestPermission();
        }
      } catch (e) {}
    }, min * 60 * 1000);
  }
  function renderAssistant() {
    const sec = document.getElementById('assistant');
    if (!sec) return;
    const c = cfg();
    const min = c.restMin || 30;
    const msg = c.restMsg || '该休息了，起来活动一下。';
    const city = c.city || '鞍山';
    sec.innerHTML =
      '<div class="as-wrap">' +
      '<div class="as-title">小助手</div>' +
      '<div class="as-card"><div class="as-card-h">定时休息提醒</div>' +
      '<label class="as-row">间隔（分钟）<input id="as-min" type="number" min="5" max="180" value="' + min + '"></label>' +
      '<label class="as-row">提醒内容<input id="as-msg" type="text" value="' + esc(msg) + '"></label>' +
      '<div class="as-row"><button type="button" id="as-toggle">' + (c.restEnabled ? '已开启 · 点此关闭' : '已关闭 · 点此开启') + '</button></div>' +
      '<div class="as-note" id="as-rest-status">' + (c.restEnabled ? '每 ' + min + ' 分钟提醒一次' : '提醒未开启') + '</div>' +
      '</div>' +
      '<div class="as-card"><div class="as-card-h">天气 · ' + esc(String(city)) + '</div>' +
      '<div id="as-weather" class="pixel-weather">加载中…</div></div>' +
      '<div class="as-card"><div class="as-card-h">记事本</div>' +
      '<textarea id="as-note" class="as-note-box" placeholder="随手记点什么，自动保存…">' + esc(c.note || '') + '</textarea>' +
      '<div class="as-note" id="as-note-saved">自动保存到本机</div></div>' +
      '</div>';
    document.getElementById('as-toggle').onclick = function () { c.restEnabled = !c.restEnabled; save(c); renderAssistant(); startTimer(); };
    document.getElementById('as-min').onchange = function (e) { c.restMin = Number(e.target.value) || 30; save(c); renderAssistant(); startTimer(); };
    document.getElementById('as-msg').onchange = function (e) { c.restMsg = e.target.value; save(c); };
    document.getElementById('as-note').oninput = function (e) { c.note = e.target.value; save(c); document.getElementById('as-note-saved').textContent = '已自动保存 ' + new Date().toLocaleTimeString(); };
    loadWeather();
  }
  function renderSettings() {
    const sec = document.getElementById('settings');
    if (!sec) return;
    const c = cfg();
    const city = c.city || '鞍山';
    sec.innerHTML =
      '<div class="as-wrap">' +
      '<div class="as-title">设置</div>' +
      '<div class="as-card"><div class="as-card-h">天气</div>' +
      '<label class="as-row">城市<input id="set-city" type="text" value="' + esc(city) + '" placeholder="如 鞍山 / 广州"></label>' +
      '<div class="as-note">天气来自免费接口 wttr.in，进入小助手页实时刷新。</div></div>' +
      '<div class="as-card"><div class="as-card-h">提醒</div>' +
      '<label class="as-row">休息间隔（分钟）<input id="set-min" type="number" min="5" max="180" value="' + (c.restMin || 30) + '"></label>' +
      '<label class="as-row">提醒内容<input id="set-msg" type="text" value="' + esc(c.restMsg || '该休息了，起来活动一下。') + '"></label></div>' +
      '<div class="as-card"><div class="as-card-h">关于</div>' +
      '<div class="as-note">羽落星城盘点 v1.0.0 · 本地库存盘点工具</div></div>' +
      '</div>';
    document.getElementById('set-city').onchange = function (e) { c.city = e.target.value; save(c); };
    document.getElementById('set-min').onchange = function (e) { c.restMin = Number(e.target.value) || 30; save(c); startTimer(); };
    document.getElementById('set-msg').onchange = function (e) { c.restMsg = e.target.value; save(c); };
  }
  function loadWeather() {
    const el = document.getElementById('as-weather');
    if (!el) return;
    const c = cfg();
    const city = c.city || '鞍山';
    el.innerHTML = '<div class="as-note">正在获取 ' + esc(String(city)) + ' 天气…</div>';
    fetch('https://wttr.in/' + encodeURIComponent(city) + '?format=j1&lang=zh')
      .then(r => { if (!r.ok) throw new Error('http'); return r.json(); })
      .then(j => {
        const cur = (j.current_condition && j.current_condition[0]) || {};
        const desc = (cur.lang_zh && cur.lang_zh[0] && cur.lang_zh[0].value) || (cur.weatherDesc && cur.weatherDesc[0] && cur.weatherDesc[0].value) || '';
        const temp = cur.temp_C != null ? cur.temp_C + '°C' : '';
        const rain = /雨|雷/i.test(desc);
        const icon = rain ? '\u2614' : (desc.indexOf('云') >= 0 ? '\u2601' : '\u2600');
        el.innerHTML =
          '<div class="pw-main">' +
          '<div class="pw-icon">' + icon + '</div>' +
          '<div class="pw-temp">' + esc(temp || '—') + '</div>' +
          '<div class="pw-desc">' + esc(desc || '—') + '</div>' +
          '</div>' +
          (rain ? '<div class="pw-rain">外面下雨了，记得带伞。</div>' : '');
      })
      .catch(() => { el.innerHTML = '<div class="as-note">天气获取失败（可能无网络）</div>'; });
  }
  window.Assistant = { renderAssistant: renderAssistant, renderSettings: renderSettings, start: startTimer, loadWeather: loadWeather };
})();
