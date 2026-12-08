const STORAGE_KEY = 'promptExtractor.library';
const LANG_KEY = 'promptExtractor.lang';

const CATEGORY_LABELS = [
  { key: 'mood', label: 'Mood' },
  { key: 'color', label: 'Color' },
  { key: 'shape', label: 'Subject/Form' },
  { key: 'texture', label: 'Texture' },
  { key: 'composition', label: 'Composition' },
  { key: 'camera', label: 'Camera' },
];

let library = loadLibrary();
let selectedId = library[0] ? library[0].id : null;
let filters = { color: 'all', light: 'all', angle: 'all', mood: 'all' };
let viewMode = 'categories'; // 'categories' | 'all' | 'list'
let mixItems = [];
let promptLang = localStorage.getItem(LANG_KEY) === 'en' ? 'en' : 'ko';

const galleryEl = document.getElementById('gallery');
const detailEl = document.getElementById('detail');
const dropzone = document.getElementById('dropzone');
const fileInput = document.getElementById('fileInput');
const searchInput = document.getElementById('searchInput');

function loadLibrary() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveLibrary() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(library));
  } catch (err) {
    // Storage can fill up (e.g. legacy entries still holding inline image
    // data); don't let that masquerade as an analysis/upload failure.
    console.warn('failed to persist library to localStorage:', err);
  }
}

// One-time migration: older versions of this app stored full base64 images
// directly in localStorage, which runs out of quota fast. Move any leftover
// ones to the server's file-backed /images/ store.
async function migrateLegacyImages() {
  const legacy = library.filter(i => i.src.startsWith('data:'));
  if (!legacy.length) return;
  for (const item of legacy) {
    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: item.src }),
      });
      const data = await res.json();
      if (res.ok) item.src = data.path;
    } catch {
      // leave this one as-is; it'll just keep eating storage quota
    }
  }
  saveLibrary();
  renderGallery();
  renderDetail();
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function todayISO() {
  return new Date().toISOString().slice(0, 10);
}

function addImage(src, title) {
  const item = {
    id: uid(),
    title: title || 'Untitled',
    dateAdded: todayISO(),
    src,
    category: null,
    tags: { color: null, light: null, angle: null, mood: null },
    prompt: { mood: null, color: null, shape: null, texture: null, composition: null, camera: null },
  };
  library.unshift(item);
  saveLibrary();
  selectedId = item.id;
  renderGallery();
  renderDetail();
}

function addImageFromFile(file) {
  const reader = new FileReader();
  reader.onload = async () => {
    const title = file.name.replace(/\.[^.]+$/, '');
    try {
      const res = await fetch('/api/upload', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image: reader.result }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'upload failed');
      addImage(data.path, title);
    } catch (err) {
      alert('Image upload failed: ' + err.message);
    }
  };
  reader.readAsDataURL(file);
}

function addImageFromUrl(url) {
  addImage(url, url.split('/').pop().slice(0, 40) || 'From URL');
}

// ---------- drop zone ----------

dropzone.addEventListener('click', () => fileInput.click());

fileInput.addEventListener('change', () => {
  [...fileInput.files].forEach(addImageFromFile);
  fileInput.value = '';
});

['dragover', 'dragenter'].forEach(evt =>
  dropzone.addEventListener(evt, e => {
    e.preventDefault();
    dropzone.classList.add('dragover');
  })
);
['dragleave', 'drop'].forEach(evt =>
  dropzone.addEventListener(evt, () => dropzone.classList.remove('dragover'))
);
dropzone.addEventListener('drop', e => {
  e.preventDefault();
  const files = [...(e.dataTransfer.files || [])].filter(f => f.type.startsWith('image/'));
  if (files.length) {
    files.forEach(addImageFromFile);
    return;
  }
  const url = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
  if (url) addImageFromUrl(url.trim());
});

document.addEventListener('paste', e => {
  const items = [...(e.clipboardData?.items || [])];
  const imageItem = items.find(i => i.type.startsWith('image/'));
  if (imageItem) {
    addImageFromFile(imageItem.getAsFile());
    return;
  }
  const text = e.clipboardData?.getData('text/plain')?.trim();
  if (text && /^https?:\/\/\S+\.(png|jpe?g|webp|gif|avif)$/i.test(text)) {
    addImageFromUrl(text);
  }
});

// ---------- filters ----------

document.querySelectorAll('.filter-group').forEach(group => {
  const key = group.dataset.filter;
  group.querySelectorAll('li').forEach(li => {
    li.addEventListener('click', () => {
      if (key === 'view') {
        group.querySelectorAll('li').forEach(x => x.classList.remove('active'));
        li.classList.add('active');
        viewMode = li.dataset.value;
        renderGallery();
        return;
      }
      group.querySelectorAll('li').forEach(x => x.classList.remove('active'));
      li.classList.add('active');
      filters[key] = li.dataset.value;
      renderGallery();
    });
  });
});

searchInput.addEventListener('input', renderGallery);

// ---------- gallery ----------

function visibleItems() {
  const q = searchInput.value.trim().toLowerCase();
  return library.filter(item => {
    if (q && !item.title.toLowerCase().includes(q)) return false;
    for (const key of ['color', 'light', 'angle', 'mood']) {
      if (filters[key] !== 'all' && item.tags[key] !== filters[key]) return false;
    }
    return true;
  });
}

function renderThumb(item) {
  const div = document.createElement('div');
  div.className = 'thumb' + (item.id === selectedId ? ' selected' : '');
  div.innerHTML = `
    <img src="${item.src}" alt="${item.title}">
    <span class="thumb-title">${item.title}</span>`;
  div.addEventListener('click', () => {
    selectedId = item.id;
    renderGallery();
    renderDetail();
  });
  return div;
}

function renderGallery() {
  const items = visibleItems();
  galleryEl.innerHTML = '';
  galleryEl.className = 'gallery' + (viewMode === 'list' ? ' list' : '');
  if (!items.length) {
    galleryEl.innerHTML = '<div class="gallery-empty">No images yet. Drop one above.</div>';
    return;
  }

  if (viewMode === 'categories') {
    const groups = new Map();
    items.forEach(item => {
      const key = item.category || 'Uncategorized';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(item);
    });
    for (const [category, groupItems] of groups) {
      const section = document.createElement('div');
      section.className = 'gallery-section';
      section.innerHTML = `<div class="gallery-section-header">${category} <span class="count">${groupItems.length}</span></div>`;
      const grid = document.createElement('div');
      grid.className = 'gallery-grid';
      groupItems.forEach(item => grid.appendChild(renderThumb(item)));
      section.appendChild(grid);
      galleryEl.appendChild(section);
    }
    return;
  }

  const grid = document.createElement('div');
  grid.className = 'gallery-grid';
  items.forEach(item => grid.appendChild(renderThumb(item)));
  galleryEl.appendChild(grid);
}

// ---------- detail / prompt panel ----------

async function analyzeImage(item, btn) {
  const original = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'Analyzing...';
  try {
    const res = await fetch('/api/analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: item.src, lang: promptLang }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'analyze failed');
    item.prompt = data.prompt;
    item.tags = data.tags;
    if (data.title) item.title = data.title;
    if (data.category) item.category = data.category;
    saveLibrary();
    renderGallery();
    renderDetail();
  } catch (err) {
    btn.disabled = false;
    btn.textContent = original;
    alert('Analysis failed: ' + err.message);
  }
}

function copyText(text) {
  navigator.clipboard?.writeText(text).catch(() => {});
}

function fullPromptText(item) {
  return CATEGORY_LABELS
    .map(c => `[${c.label}] ${item.prompt[c.key] || ''}`)
    .join('\n');
}

function renderDetail() {
  const item = library.find(i => i.id === selectedId);
  if (!item) {
    detailEl.innerHTML = '<div class="empty-state">Add an image, or select one from the gallery on the left</div>';
    return;
  }

  const hasPrompt = Object.values(item.prompt).some(Boolean);

  const blocksHtml = CATEGORY_LABELS.map(c => {
    const text = item.prompt[c.key];
    return `
      <div class="prompt-block">
        <div class="prompt-block-head">
          <span class="prompt-block-label">[${c.label}]</span>
          <div class="prompt-block-actions">
            <button data-action="mix" data-key="${c.key}" ${text ? '' : 'disabled'}>+ Mix</button>
            <button data-action="copy" data-key="${c.key}" ${text ? '' : 'disabled'}>Copy</button>
          </div>
        </div>
        <div class="prompt-block-text ${text ? '' : 'pending'}">${text || 'Not analyzed yet'}</div>
      </div>`;
  }).join('');

  detailEl.innerHTML = `
    <div class="detail-card">
      <div class="detail-image-wrap"><img src="${item.src}" alt="${item.title}"></div>
      <div class="detail-meta">
        <div>
          <div class="detail-title">${item.title}</div>
          <div class="detail-date">${item.dateAdded}</div>
        </div>
        <div class="detail-actions">
          <div class="lang-toggle" id="langToggle">
            <button type="button" data-lang="ko" class="${promptLang === 'ko' ? 'active' : ''}">KR</button>
            <button type="button" data-lang="en" class="${promptLang === 'en' ? 'active' : ''}">EN</button>
          </div>
          <button id="analyzeBtn" ${hasPrompt ? '' : 'class="primary"'}>${hasPrompt ? 'Re-analyze' : 'Analyze'}</button>
          <button id="copyAllBtn" ${hasPrompt ? '' : 'disabled'}>Copy all</button>
          <button id="deleteBtn">Delete</button>
        </div>
      </div>
      ${blocksHtml}
    </div>`;

  document.getElementById('analyzeBtn').addEventListener('click', e => analyzeImage(item, e.currentTarget));
  document.getElementById('copyAllBtn')?.addEventListener('click', () => copyText(fullPromptText(item)));
  document.querySelectorAll('#langToggle button').forEach(btn =>
    btn.addEventListener('click', () => {
      promptLang = btn.dataset.lang;
      localStorage.setItem(LANG_KEY, promptLang);
      renderDetail();
    })
  );
  document.getElementById('deleteBtn').addEventListener('click', () => {
    if (!confirm('Delete this image?')) return;
    library = library.filter(i => i.id !== item.id);
    saveLibrary();
    selectedId = library[0] ? library[0].id : null;
    renderGallery();
    renderDetail();
  });

  detailEl.querySelectorAll('[data-action="copy"]').forEach(btn =>
    btn.addEventListener('click', () => copyText(item.prompt[btn.dataset.key]))
  );
  detailEl.querySelectorAll('[data-action="mix"]').forEach(btn =>
    btn.addEventListener('click', () => addToMix(item, btn.dataset.key))
  );
}

// ---------- mix tray ----------

const mixTray = document.getElementById('mixTray');
const mixItemsEl = document.getElementById('mixItems');

function addToMix(item, key) {
  const label = CATEGORY_LABELS.find(c => c.key === key).label;
  mixItems.push({ id: uid(), label, text: item.prompt[key], src: item.src, title: item.title });
  renderMix();
}

function renderMix() {
  mixTray.hidden = mixItems.length === 0;
  const countEl = document.getElementById('mixCount');
  if (countEl) countEl.textContent = mixItems.length;
  mixItemsEl.innerHTML = mixItems.map(m => `
    <div class="mix-chip" title="${m.title || ''}">
      <img src="${m.src}" alt="">
      <span>${m.label}</span>
      <button data-id="${m.id}">✕</button>
    </div>`).join('');
  mixItemsEl.querySelectorAll('button').forEach(btn =>
    btn.addEventListener('click', () => {
      mixItems = mixItems.filter(m => m.id !== btn.dataset.id);
      renderMix();
    })
  );
}

document.getElementById('copyMixBtn').addEventListener('click', () => {
  copyText(mixItems.map(m => `[${m.label}] ${m.text}`).join('\n'));
});
document.getElementById('clearMixBtn').addEventListener('click', () => {
  mixItems = [];
  renderMix();
});

// ---------- init ----------

renderGallery();
renderDetail();
renderMix();
migrateLegacyImages();
