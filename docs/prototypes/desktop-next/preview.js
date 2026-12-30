'use strict';
// Design-only entry. No Neutralino, credentials, Bilibili requests or media IO.
const asset = '../../../apps/extension/public/';
const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const icons = {
  grid: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  palette:
    'M12 3a9 9 0 1 0 0 18h1a2 2 0 0 0 1-4c-1-1 0-3 2-3h2c5 0 3-11-6-11 M7 9h.01 M11 6h.01 M16 8h.01 M6 14h.01',
  settings: 'M4 6h16 M4 12h16 M4 18h16 M8 3v6 M16 9v6 M10 15v6',
  search: 'M16 16l5 5 M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0',
  download: 'M12 3v12 M7 10l5 5 5-5 M4 16v5h16v-5',
  folder: 'M3 7V4h7l2 3h9v13H3z',
  link: 'M10 14l4-4 M8 16l-1 1a4 4 0 0 1-6-6l4-4a4 4 0 0 1 6 0 M13 17a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-1 1',
  play: 'M8 5l11 7-11 7z',
  pause: 'M8 5v14 M16 5v14',
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${
    icons[name] || icons.grid
  }"/></svg>`;
}
$$('[data-icon]').forEach((el) => {
  el.innerHTML = icon(el.dataset.icon);
});
const presets = [
  {
    id: 'flora',
    name: '花间来信',
    caption: '芙洛洛 · 柔和青绿',
    accent: '#34796b',
    tint: '#e5eee8',
    canvas: '#f5f7f3',
    sidebar: '#eef2eb',
    hero: '#dbe6dd',
    ink: '#263d34',
    muted: '#718078',
    line: '#dfe7df',
    art: 'wuwa/fuluoluo_bg.png',
    mascot: 'wuwa/fuluoluo_title.png',
  },
  {
    id: 'ava',
    name: '晚风来信',
    caption: '向晚 · 雾紫',
    accent: '#7367ba',
    tint: '#eeebf7',
    canvas: '#f7f6fa',
    sidebar: '#efedf5',
    hero: '#e5e1f1',
    ink: '#39354c',
    muted: '#807a91',
    line: '#e5e0ee',
    art: 'assets/ava_1.png',
    mascot: 'assets/ava_0.png',
    character: true,
  },
  {
    id: 'diana',
    name: '草莓奶霜',
    caption: '嘉然 · 轻盈樱粉',
    accent: '#b75f7c',
    tint: '#f7e7ec',
    canvas: '#fbf7f7',
    sidebar: '#f5edef',
    hero: '#f1dce3',
    ink: '#4c343c',
    muted: '#957d86',
    line: '#ecdfe3',
    art: 'assets/diana_2.png',
    mascot: 'assets/diana_1.png',
    character: true,
  },
  {
    id: 'bella',
    name: '落日序曲',
    caption: '贝拉 · 暖珊瑚',
    accent: '#ba6959',
    tint: '#f4e8e1',
    canvas: '#faf7f2',
    sidebar: '#f3ece3',
    hero: '#eedbcf',
    ink: '#483b33',
    muted: '#8c7f73',
    line: '#e9e0d5',
    art: 'assets/bella_2.png',
    mascot: 'assets/bella_1.png',
    character: true,
  },
  {
    id: 'eileen',
    name: '月色电台',
    caption: '乃琳 · 静谧蓝',
    accent: '#586a98',
    tint: '#e5eaf4',
    canvas: '#f5f7fb',
    sidebar: '#eaf0f7',
    hero: '#dbe3f1',
    ink: '#2f3d54',
    muted: '#7a869a',
    line: '#dfe5ef',
    art: 'assets/eileen_2.png',
    mascot: 'assets/eileen_1.png',
    character: true,
  },
  {
    id: 'together',
    name: '一起的日常',
    caption: 'A-SOUL · 奶油金',
    accent: '#a47b37',
    tint: '#f6edd9',
    canvas: '#fcfaf4',
    sidebar: '#f3efe1',
    hero: '#f3e7c6',
    ink: '#4d422d',
    muted: '#918671',
    line: '#e9e3d5',
    art: 'assets/all_3.png',
    mascot: 'assets/all_1.png',
    character: true,
  },
  {
    id: 'rococo',
    name: '幕间奇想',
    caption: '洛可可 · 复古绯红',
    accent: '#a45166',
    tint: '#f3e3e7',
    canvas: '#faf7f8',
    sidebar: '#f0e9ed',
    hero: '#e8d3dd',
    ink: '#43323d',
    muted: '#8c7884',
    line: '#e9dfe5',
    art: 'wuwa/luokeke_bg.png',
    mascot: 'wuwa/luokeke_title.png',
  },
  {
    id: 'paper',
    name: '纯净留白',
    caption: '无图片 · 专注收藏',
    accent: '#4a655b',
    tint: '#e7ece7',
    canvas: '#fafbf8',
    sidebar: '#f1f3ed',
    hero: '#e7ece4',
    ink: '#303d35',
    muted: '#788178',
    line: '#e1e6de',
    art: null,
    mascot: null,
  },
];
function readSaved(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) || fallback;
  } catch {
    return fallback;
  }
}
const defaultAppearance = {
  preset: 'flora',
  dark: false,
  art: 35,
  surface: 94,
  radius: 14,
  blur: 0,
  position: 68,
  mascot: true,
  motion: true,
  fit: 'cover',
  scope: 'content',
  sidebarOpacity: 72,
  sidebarBlur: 12,
};
let appearance = {
  ...defaultAppearance,
  ...readSaved('asoul-design-study-appearance', {}),
};
let prefs = readSaved('asoul-design-study-prefs', {
  quality: '4K',
  codec: 'H.264',
  audio: 'AAC',
  path: '下载 / A-SOUL 收藏',
});
let uploadedBackground = null;
let uploadedMascot = null;
function clearUploadedImages() {
  if (uploadedBackground) URL.revokeObjectURL(uploadedBackground);
  if (uploadedMascot) URL.revokeObjectURL(uploadedMascot);
  uploadedBackground = null;
  uploadedMascot = null;
}
function save() {
  try {
    localStorage.setItem(
      'asoul-design-study-appearance',
      JSON.stringify(appearance)
    );
    localStorage.setItem('asoul-design-study-prefs', JSON.stringify(prefs));
  } catch {
    notify('浏览器未允许保存；本次预览仍可使用');
  }
}
let toastTimer;
function notify(text) {
  $('#toast').textContent = text;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 3200);
}
function readableColor(hex) {
  const values = hex
    .slice(1)
    .match(/../g)
    .map((n) => parseInt(n, 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  const luminance =
    values[0] * 0.2126 + values[1] * 0.7152 + values[2] * 0.0722;
  return luminance > 0.179 ? '#17271e' : '#ffffff';
}
function applyAppearance() {
  const p = presets.find((p) => p.id === appearance.preset) || presets[0];
  const style = document.documentElement.style;
  const accent = /^#[0-9a-f]{6}$/i.test(appearance.accent || '')
    ? appearance.accent
    : appearance.dark
    ? lighten(p.accent)
    : p.accent;
  const tokens = appearance.dark
    ? {
        accent,
        tint: '#303b40',
        canvas: '#192227',
        sidebar: '#141d22',
        hero: '#293a3d',
        ink: '#e5eae5',
        muted: '#9caeaa',
        line: '#344247',
      }
    : { ...p, accent };
  for (const key of [
    'accent',
    'tint',
    'canvas',
    'sidebar',
    'ink',
    'muted',
    'line',
  ])
    style.setProperty('--' + key, tokens[key]);
  style.setProperty('--hero-bg', tokens.hero);
  style.setProperty(
    '--surface-rgb',
    appearance.dark ? '34,45,50' : '255,255,252'
  );
  style.setProperty('--accent-ink', readableColor(accent));
  const background = uploadedBackground || (p.art ? asset + p.art : null);
  const mascot = uploadedMascot || (p.mascot ? asset + p.mascot : null);
  style.setProperty('--art', background ? `url("${background}")` : 'none');
  style.setProperty(
    '--mascot',
    appearance.mascot && mascot ? `url("${mascot}")` : 'none'
  );
  style.setProperty(
    '--art-fit',
    appearance.fit === 'contain' ? 'contain' : 'cover'
  );
  style.setProperty('--sidebar-opacity', appearance.sidebarOpacity + '%');
  style.setProperty('--sidebar-blur', appearance.sidebarBlur + 'px');
  $('#app').dataset.backgroundScope =
    appearance.scope === 'workspace' ? 'workspace' : 'content';
  $('#backgroundFit').value = appearance.fit;
  $('#backgroundScope').value = appearance.scope;
  $('#sidebarAppearance').disabled = appearance.scope !== 'workspace';
  $('#sidebarHint').textContent =
    appearance.scope === 'workspace'
      ? '模糊只作用于侧栏背后的图片，菜单文字保持清晰。'
      : '背景范围包含侧栏后，可调整以下效果。';
  for (const [key, suffix] of [
    ['sidebarOpacity', '%'],
    ['sidebarBlur', 'px'],
  ]) {
    $('#' + key).value = appearance[key];
    $('#' + key + 'Value').textContent = appearance[key] + suffix;
  }
  for (const [key, value] of Object.entries({
    '--art-opacity': appearance.art / 100,
    '--surface-alpha': appearance.surface / 100,
    '--radius': appearance.radius + 'px',
    '--art-blur': appearance.blur + 'px',
    '--art-position': appearance.position + '%',
  }))
    style.setProperty(key, value);
  $('#currentTheme').textContent = p.name;
  $('#sceneName').textContent = p.name;
  $('#darkToggle').textContent = appearance.dark ? '切换浅色' : '切换深色';
  $('#accentColor').value = accent;
  for (const [id, key, suffix] of [
    ['artOpacity', 'art', '%'],
    ['surfaceOpacity', 'surface', '%'],
    ['radius', 'radius', 'px'],
    ['artBlur', 'blur', 'px'],
    ['artPosition', 'position', '%'],
  ]) {
    $('#' + id).value = appearance[key];
    $(
      '#' +
        {
          art: 'art',
          surface: 'surface',
          radius: 'radius',
          blur: 'blur',
          position: 'position',
        }[key] +
        'Value'
    ).textContent = appearance[key] + suffix;
  }
  $('#showMascot').checked = appearance.mascot;
  $('#showMascot').disabled = !mascot;
  $('#showMascot').parentElement.title = mascot ? '' : '当前主题不包含侧栏角色';
  $('#motion').checked = appearance.motion;
  document.body.classList.toggle('no-motion', !appearance.motion);
  $$('.theme-tile').forEach((el) => {
    const chosen = el.dataset.preset === p.id;
    el.classList.toggle('active', chosen);
    el.setAttribute('aria-pressed', chosen);
  });
  save();
}
function lighten(hex) {
  return (
    '#' +
    hex
      .slice(1)
      .match(/../g)
      .map((s) =>
        Math.min(255, Math.round(parseInt(s, 16) * 0.45 + 255 * 0.55))
          .toString(16)
          .padStart(2, '0')
      )
      .join('')
  );
}
$('#themeGrid').innerHTML = presets
  .map(
    (p) =>
      `<button class="theme-tile" data-preset="${p.id}" aria-label="应用主题 ${
        p.name
      }"><div class="theme-art ${p.character ? 'character' : ''} ${
        p.art ? '' : 'empty-theme'
      }" style="background-color:${p.hero};${
        p.art ? `background-image:url('${asset + p.art}')` : ''
      }">${
        p.art ? '' : '<span>无背景图片</span>'
      }</div><div class="theme-label"><div><strong>${p.name}</strong><small>${
        p.caption
      }</small></div><span class="theme-colors"><i style="background:${
        p.accent
      }"></i><i style="background:${p.hero}"></i><i style="background:${
        p.canvas
      }"></i></span></div></button>`
  )
  .join('');
$('#themeGrid').addEventListener('click', (e) => {
  const tile = e.target.closest('[data-preset]');
  if (!tile) return;
  appearance.preset = tile.dataset.preset;
  delete appearance.accent;
  clearUploadedImages();
  $('#imageUpload').value = '';
  $('#mascotUpload').value = '';
  applyAppearance();
  notify(
    '已应用「' + presets.find((p) => p.id === appearance.preset).name + '」'
  );
});
$('#accentColor').addEventListener('input', (e) => {
  appearance.accent = e.target.value;
  applyAppearance();
});
for (const [id, key] of [
  ['artOpacity', 'art'],
  ['surfaceOpacity', 'surface'],
  ['radius', 'radius'],
  ['artBlur', 'blur'],
  ['artPosition', 'position'],
])
  $('#' + id).addEventListener('input', (e) => {
    appearance[key] = Number(e.target.value);
    applyAppearance();
  });
for (const [id, key] of [
  ['backgroundFit', 'fit'],
  ['backgroundScope', 'scope'],
])
  $('#' + id).addEventListener('change', (e) => {
    appearance[key] = e.target.value;
    applyAppearance();
  });
for (const key of ['sidebarOpacity', 'sidebarBlur'])
  $('#' + key).addEventListener('input', (e) => {
    appearance[key] = Number(e.target.value);
    applyAppearance();
  });
$('#showMascot').addEventListener('change', (e) => {
  appearance.mascot = e.target.checked;
  applyAppearance();
});
$('#motion').addEventListener('change', (e) => {
  appearance.motion = e.target.checked;
  applyAppearance();
});
$('#darkToggle').addEventListener('click', () => {
  appearance.dark = !appearance.dark;
  delete appearance.accent;
  applyAppearance();
});
$('#resetTheme').addEventListener('click', () => {
  appearance = {
    ...defaultAppearance,
    preset: appearance.preset,
    dark: appearance.dark,
  };
  clearUploadedImages();
  $('#imageUpload').value = '';
  $('#mascotUpload').value = '';
  applyAppearance();
  notify('已恢复当前预设');
});
$('#imageUpload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  ) {
    notify('请选择 12 MB 以内的 PNG、JPEG 或 WebP');
    return;
  }
  if (uploadedBackground) URL.revokeObjectURL(uploadedBackground);
  uploadedBackground = URL.createObjectURL(file);
  applyAppearance();
  notify('本地背景已载入，返回下载任务查看效果');
});
$('#mascotUpload').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  if (
    !['image/png', 'image/jpeg', 'image/webp'].includes(file.type) ||
    file.size > 12 * 1024 * 1024
  ) {
    notify('请选择 12 MB 以内的 PNG、JPEG 或 WebP');
    return;
  }
  if (uploadedMascot) URL.revokeObjectURL(uploadedMascot);
  uploadedMascot = URL.createObjectURL(file);
  appearance.mascot = true;
  applyAppearance();
  notify('本地角色已载入，建议使用透明背景图片');
});
$('#exportTheme').addEventListener('click', () => {
  const blob = new Blob(
    [
      JSON.stringify(
        { schema: 'asoul-design-study-v1', ...appearance },
        null,
        2
      ),
    ],
    { type: 'application/json' }
  );
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'asoul-theme-preview.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
$('#platform').addEventListener('change', (e) => {
  $('#app').dataset.platform = e.target.value;
  $('.add-primary kbd').textContent =
    e.target.value === 'mac' ? '⌘ K' : 'Ctrl K';
});
function view(name) {
  for (const v of ['tasks', 'themes', 'settings'])
    $('#' + v + 'View').hidden = v !== name;
  $$('nav [data-view]').forEach((b) =>
    b.classList.toggle('active', b.dataset.view === name)
  );
  $('#main').scrollTop = 0;
}
$$('[data-view]').forEach((b) =>
  b.addEventListener('click', () => view(b.dataset.view))
);
$('#themeToggle').addEventListener('click', () =>
  view($('#themesView').hidden ? 'themes' : 'tasks')
);

let nextId = 4;
let filter = 'draft';
const tasks = [
  {
    id: 1,
    title: '夏日的晚风，和一起唱过的歌',
    part: 'P1',
    author: 'A-SOUL 官方',
    duration: '04:32',
    size: 512,
    image: 'assets/all_3.png',
    mode: '完整视频',
    quality: '4K',
    codec: 'HEVC',
    audio: 'AAC',
    selected: true,
    state: 'draft',
    progress: 0,
  },
  {
    id: 2,
    title: '向晚 · 把浪漫写进每一个音符',
    part: 'P2',
    author: '向晚大魔王',
    duration: '05:18',
    size: 384,
    image: 'assets/ava_1.png',
    mode: '完整视频',
    quality: '1080P',
    codec: 'H.264',
    audio: 'AAC',
    selected: true,
    state: 'draft',
    progress: 0,
  },
  {
    id: 3,
    title: '嘉然 · 今天也是心动的一天',
    part: 'P3',
    author: '嘉然今天吃什么',
    duration: '03:46',
    size: 405,
    image: 'assets/diana_2.png',
    mode: '完整视频',
    quality: '1080P',
    codec: 'AV1',
    audio: 'FLAC',
    selected: true,
    state: 'draft',
    progress: 0,
  },
];
function escapeText(text) {
  return String(text).replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[
        c
      ])
  );
}
function options(values, current) {
  return values
    .map(
      (v) =>
        `<option${v === current ? ' selected' : ''}>${escapeText(v)}</option>`
    )
    .join('');
}
function taskSize(t) {
  return Math.round(
    t.size *
      (t.mode.includes('音频') ? 0.12 : 1) *
      (t.mode.includes('切片') ? 0.3 : 1) *
      (t.quality === '720P' ? 0.4 : t.quality === '1080P' ? 0.7 : 1)
  );
}
function sizeLabel(mb) {
  return mb >= 1024 ? (mb / 1024).toFixed(2) + ' GB' : mb + ' MB';
}
function visibleTasks() {
  return tasks.filter(
    (t) =>
      (filter === 'draft'
        ? t.state === 'draft'
        : filter === 'done'
        ? t.state === 'done'
        : ['queued', 'running', 'paused'].includes(t.state)) &&
      t.title.toLowerCase().includes($('#search').value.toLowerCase())
  );
}
function render() {
  const visible = visibleTasks();
  $('#taskList').innerHTML = visible.length
    ? visible
        .map(
          (t, i) => `<article class="task-card" data-id="${
            t.id
          }" style="animation-delay:${i * 30}ms">
   <div class="task-top">${
     t.state === 'draft'
       ? `<input type="checkbox" class="task-check" aria-label="选择 ${escapeText(
           t.title
         )}" ${t.selected ? 'checked' : ''}>`
       : '<span class="part-badge">' +
         (t.state === 'done' ? '✓' : '↓') +
         '</span>'
   }
   <div class="task-cover" style="background-image:url('${
     asset + t.image
   }')"><span>${t.duration}</span></div>
   <div class="task-meta"><h3>${escapeText(t.title)}</h3><p><span>${escapeText(
            t.author
          )}</span><span>·</span><span class="part-badge">${
            t.part
          }</span><span>${
            t.state === 'draft'
              ? '待下载'
              : t.state === 'queued'
              ? '排队中'
              : t.state === 'running'
              ? '下载演示中'
              : t.state === 'paused'
              ? '已暂停'
              : '演示完成'
          }</span></p></div>
   ${
     t.state !== 'done'
       ? `<button class="single-start" data-task-action="${
           t.state === 'draft'
             ? 'start'
             : t.state === 'running'
             ? 'pause'
             : t.state === 'paused'
             ? 'resume'
             : 'withdraw'
         }" aria-label="${
           t.state === 'draft'
             ? '开始'
             : t.state === 'running'
             ? '暂停'
             : t.state === 'paused'
             ? '继续'
             : '撤回'
         } ${escapeText(t.title)}">${icon(
           t.state === 'running' ? 'pause' : 'play'
         )}</button>`
       : ''
   }
   <button class="remove-task" data-task-action="remove" aria-label="移除 ${escapeText(
     t.title
   )}">×</button></div>
   ${
     t.state === 'draft'
       ? `<div class="task-options"><label>模式<select data-field="mode" aria-label="${escapeText(
           t.title
         )} 下载模式">${options(
           ['完整视频', '完整音频', '切片视频', '切片音频'],
           t.mode
         )}</select></label>${
           !t.mode.includes('音频')
             ? `<label>画质<select data-field="quality">${options(
                 ['4K', '1080P', '720P'],
                 t.quality
               )}</select></label><label>编码<select data-field="codec">${options(
                 ['H.264', 'HEVC', 'AV1'],
                 t.codec
               )}</select></label>`
             : ''
         }<label>音频<select data-field="audio">${options(
           ['AAC', 'FLAC', 'EC-3'],
           t.audio
         )}</select></label><span class="task-size">约 ${sizeLabel(
           taskSize(t)
         )}</span></div>${
           t.mode.includes('切片')
             ? `<div class="clip-options"><label>起点 <input data-field="start" value="${escapeText(
                 t.start || '00:30'
               )}" aria-label="切片起点"></label><span>→</span><label>终点 <input data-field="end" value="${escapeText(
                 t.end || '01:30'
               )}" aria-label="切片终点"></label><small>示例区间 · 正式版按轨道校验</small></div>`
             : ''
         }`
       : `<div class="task-progress"><div class="progress-track"><i style="width:${
           t.progress
         }%"></i></div><div class="progress-meta"><span>${t.mode} · ${t.audio}${
           t.mode.includes('视频') ? ' · ' + t.codec : ''
         }</span><span>${
           t.state === 'done'
             ? '已完成演示 · 无真实文件'
             : t.state === 'queued'
             ? '等待前一项完成'
             : t.progress + '%'
         }</span></div></div>`
   }
 </article>`
        )
        .join('')
    : `<div class="empty"><b>✦</b>${
        filter === 'draft'
          ? '每一份喜欢，都从添加开始。'
          : filter === 'active'
          ? '暂时没有正在进行的任务'
          : '收藏即将抵达。'
      }<p>${
        filter === 'draft'
          ? '添加一个视频，或者切换查看进行中的任务。'
          : '这里会显示任务的最新状态。'
      }</p></div>`;
  const drafts = tasks.filter((t) => t.state === 'draft');
  const selected = drafts.filter((t) => t.selected);
  $('#draftCount').textContent = drafts.length;
  $('#activeCount').textContent = tasks.filter((t) =>
    ['queued', 'running', 'paused'].includes(t.state)
  ).length;
  $('#doneCount').textContent = tasks.filter((t) => t.state === 'done').length;
  $('#navCount').textContent = tasks.length;
  $('#selectionCount').textContent = `已选 ${selected.length} 项`;
  $('#startLabel').textContent = `下载所选 · ${selected.length}`;
  $('#startSelected').disabled = !selected.length;
  $('#totalSize').textContent =
    '约 ' + sizeLabel(selected.reduce((sum, t) => sum + taskSize(t), 0));
  $('#selectAll').checked =
    visible.length > 0 && visible.every((t) => t.selected);
  $('#selectAll').indeterminate =
    visible.some((t) => t.selected) && !visible.every((t) => t.selected);
  $('.selection-bar').hidden = filter !== 'draft';
  $('.task-footer').hidden = filter !== 'draft';
}
$('#taskList').addEventListener('change', (e) => {
  const card = e.target.closest('[data-id]');
  if (!card) return;
  const task = tasks.find((t) => t.id === Number(card.dataset.id));
  if (e.target.classList.contains('task-check'))
    task.selected = e.target.checked;
  else if (e.target.dataset.field)
    task[e.target.dataset.field] = e.target.value;
  render();
});
$('#taskList').addEventListener('click', (e) => {
  const button = e.target.closest('[data-task-action]');
  if (!button) return;
  const task = tasks.find(
    (t) => t.id === Number(button.closest('[data-id]').dataset.id)
  );
  switch (button.dataset.taskAction) {
    case 'start':
      task.state = 'queued';
      setFilter('active');
      break;
    case 'pause':
      task.state = 'paused';
      break;
    case 'resume':
      task.state = 'queued';
      break;
    case 'withdraw':
      task.state = 'draft';
      break;
    case 'remove':
      tasks.splice(tasks.indexOf(task), 1);
      break;
  }
  render();
});
function setFilter(value) {
  filter = value;
  $$('[data-filter]').forEach((b) => {
    b.classList.toggle('active', b.dataset.filter === filter);
    b.setAttribute('aria-selected', b.dataset.filter === filter);
  });
  render();
}
$$('[data-filter]').forEach((b) =>
  b.addEventListener('click', () => setFilter(b.dataset.filter))
);
$('#search').addEventListener('input', render);
$('#selectAll').addEventListener('change', (e) => {
  visibleTasks().forEach((t) => {
    t.selected = e.target.checked;
  });
  render();
});
$('#startSelected').addEventListener('click', () => {
  tasks
    .filter((t) => t.state === 'draft' && t.selected)
    .forEach((t) => {
      t.state = 'queued';
    });
  setFilter('active');
  notify('已开始下载演示，不会生成真实文件');
});
$('#applyPrefs').addEventListener('click', () => {
  tasks
    .filter((t) => t.state === 'draft' && t.selected)
    .forEach((t) =>
      Object.assign(t, {
        quality: prefs.quality,
        codec: prefs.codec,
        audio: prefs.audio,
      })
    );
  render();
  notify('已对所选任务应用默认质量');
});
for (const [id, key] of [
  ['prefQuality', 'quality'],
  ['prefCodec', 'codec'],
  ['prefAudio', 'audio'],
  ['defaultPath', 'path'],
]) {
  $('#' + id).value = prefs[key];
  $('#' + id).addEventListener('change', (e) => {
    prefs[key] = e.target.value;
    $('#outputPath').textContent = prefs.path;
    save();
    notify('已保存下载偏好');
  });
}
$('#outputPath').textContent = prefs.path;
setInterval(() => {
  if (tasks.some((t) => t.state === 'paused')) {
    $('#runtimeStatus').textContent = '任务已暂停';
    return;
  }
  let running = tasks.find((t) => t.state === 'running');
  if (!running) {
    running = tasks.find((t) => t.state === 'queued');
    if (running) running.state = 'running';
  }
  if (!running) {
    $('#runtimeStatus').textContent = '准备好了，随时开始';
    return;
  }
  running.progress = Math.min(100, running.progress + 7);
  if (running.progress === 100) running.state = 'done';
  $('#runtimeStatus').textContent = '正在演示串行下载';
  if (filter !== 'draft') render();
  else {
    $('#activeCount').textContent = tasks.filter((t) =>
      ['queued', 'running'].includes(t.state)
    ).length;
    $('#doneCount').textContent = tasks.filter(
      (t) => t.state === 'done'
    ).length;
  }
}, 900);

let processing = false;
let prepareGeneration = 0;
function openAdd() {
  if (!$('#addDialog').open) $('#addDialog').showModal();
  $('#videoUrl').focus();
}
$$('[data-action=add]').forEach((b) => b.addEventListener('click', openAdd));
function closeAdd() {
  prepareGeneration++;
  processing = false;
  $('#processing').hidden = true;
  $('#addSubmit').disabled = false;
  $('#videoUrl').disabled = false;
  $('#useExample').disabled = false;
  $('#addDialog').close();
}
$('#closeDialog').addEventListener('click', closeAdd);
$('#addDialog').addEventListener('cancel', (e) => {
  e.preventDefault();
  closeAdd();
});
$('#useExample').addEventListener('click', () => {
  $('#videoUrl').value = 'https://www.bilibili.com/video/BV1XN411K7g9';
  notify('示例会演示添加当前视频的 3 个分 P');
});
$('#addForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (processing) return;
  if (!/BV[0-9A-Za-z]{10}/.test($('#videoUrl').value)) {
    notify('请输入包含有效 BV 号的链接，或使用示例');
    return;
  }
  processing = true;
  const generation = ++prepareGeneration;
  $('#processing').hidden = false;
  $('#addSubmit').disabled = true;
  $('#videoUrl').disabled = true;
  $('#useExample').disabled = true;
  const steps = [
    '正在获取视频基础信息…',
    '正在补齐分 P 与可用轨道…',
    '正在匹配默认质量…',
  ];
  for (let i = 0; i < steps.length; i++) {
    if (generation !== prepareGeneration) return;
    $('#processText').textContent = steps[i];
    $('#processCount').textContent = i + ' / 3';
    $('#processBar').style.width = (i / 3) * 100 + '%';
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  if (generation !== prepareGeneration) return;
  const title = '新收藏 · 一起度过的美好时光';
  for (let i = 0; i < 3; i++)
    tasks.push({
      id: nextId++,
      title: title + ' ' + String(i + 1).padStart(2, '0'),
      part: 'P' + (i + 1),
      author: 'A-SOUL 示例合集',
      duration: '04:20',
      size: 300,
      image: ['assets/all_3.png', 'assets/ava_1.png', 'assets/diana_2.png'][i],
      mode: '完整视频',
      quality: prefs.quality,
      codec: prefs.codec,
      audio: prefs.audio,
      selected: true,
      state: 'draft',
      progress: 0,
    });
  closeAdd();
  view('tasks');
  setFilter('draft');
  notify('已添加 3 项，选择好后即可开始下载');
});
document.addEventListener('keydown', (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    openAdd();
  }
});
applyAppearance();
render();
