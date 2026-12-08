const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const root = path.resolve(__dirname, '..');
const port = Number(process.env.PORT) || 5173;

// Uploaded images are kept as real files here instead of inline base64 in
// localStorage: a photo library of any size would otherwise blow past the
// browser's ~5-10MB per-origin storage quota.
const IMAGES_DIR = path.join(root, '.data', 'images');

const STATIC_TYPES = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.webp': 'image/webp',
};

const MIME_EXT = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif',
};

const CATEGORY_OPTIONS = ['Portrait', 'Fashion', 'Product', 'Art', 'Cinematic', 'Nature', 'Street', 'Abstract', 'Architecture', 'Still Life'];

const RESULT_SCHEMA = {
  type: 'object',
  required: ['title', 'category', 'prompt', 'tags'],
  additionalProperties: false,
  properties: {
    title: { type: 'string' },
    category: { enum: CATEGORY_OPTIONS },
    prompt: {
      type: 'object',
      required: ['mood', 'color', 'shape', 'texture', 'composition', 'camera'],
      additionalProperties: false,
      properties: {
        mood: { type: 'string' },
        color: { type: 'string' },
        shape: { type: 'string' },
        texture: { type: 'string' },
        composition: { type: 'string' },
        camera: { type: 'string' },
      },
    },
    tags: {
      type: 'object',
      required: ['color', 'light', 'angle', 'mood'],
      additionalProperties: false,
      properties: {
        color: { enum: ['red', 'orange-yellow', 'green', 'blue', 'purple-pink', 'brown', 'neutral', 'mono'] },
        light: { enum: ['hard', 'soft', 'natural', 'flash', 'low'] },
        angle: { enum: ['top-down', 'eye-level', 'close-up', 'wide'] },
        mood: { enum: ['calm', 'dramatic', 'bright', 'moody', 'minimal', 'warm', 'cool'] },
      },
    },
  },
};

// Claude Code loads project hooks/CLAUDE.md/MCP config from its cwd even for
// untrusted content, so the analysis subprocess runs from a neutral, empty
// directory rather than the project root.
const CLAUDE_CWD = path.join(os.tmpdir(), 'prompt-extractor-claude-cwd');

function buildPrompt(imagePath, lang) {
  const languageName = lang === 'en' ? 'English' : 'Korean';
  return `Read the image file at ${imagePath}.

You are extracting a precise, reproducible image-generation prompt from this reference image — written so that another AI image generator (Midjourney / ChatGPT image / Higgsfield) could recreate something visually close to it from your TEXT ALONE, without ever seeing the image itself. That is the test: concrete, literal visual facts, not mood-board poetry. Avoid vague filler words like "느낌", "분위기가 있다" with nothing concrete behind them — every sentence should name specific, usable visual facts.

CRITICAL — the single most common failure mode: omitting WHAT is literally in the image. If you only describe abstract qualities (mood, palette, balance) and never name the actual subjects, a generator reading your text has no idea what to draw and will invent something unrelated. Before anything else, identify and name every distinct, visually significant subject/object/character in the frame — if there are several (e.g. multiple different animals, objects, or figures), name and briefly describe EACH one individually; do not compress a multi-subject scene into one vague sentence. Only after the subjects are named should you describe mood, color, texture, composition and camera.

CRITICAL — do not misclassify what KIND of thing a subject is. Look carefully at whether something is a free-standing object/sculpture, a 2D illustration, or a mask/costume/prop WORN OR HELD BY A PERSON (look for a human body, limbs, hands, clothing/robes, or a visible photo of a person — these mean it's worn, not a statue). Getting this wrong (e.g. calling a worn mask a "sculpture") makes a generator render it as a disconnected floating object instead of a person in costume, which is a bigger error than getting a color wrong. If you are not fully certain what a specific animal/object is, describe it by its concrete visible features (shape, color, pattern, texture) alongside your best-guess label rather than confidently asserting a specific wrong identity — e.g. describing it as "a green horned animal-head mask (looks like a cow or goat)" rather than confidently guessing "frog".

CRITICAL — do not autocomplete toward a familiar visual cliché. When a scene resembles a well-known trope (sci-fi alien, superhero, classic fashion-editorial studio shot, etc.), that recognition bias is exactly what makes models silently substitute the stock version of that trope for what is actually drawn — e.g. reporting "black eyes" on a creature that actually has red eyes because "aliens have black eyes", or "skin-tight latex suit" on a costume that is actually bulky and ruffled because "alien suits are tight latex", or a plain studio wall when the actual background is an outdoor set. Before finalizing each attribute (every color, every texture, every garment's fit/length), re-check it against the image rather than against what that kind of subject usually looks like. Specifically, always verify and state explicitly: (a) each eye/distinctive-feature's actual color, (b) whether each garment/suit is tight-fitted, loose, or voluminous/ruffled/textured (never assume "smooth and tight" by default), (c) each garment's length (ankle/floor-length, knee-length, above-knee, etc.) and silhouette (fitted column, A-line, slit, etc.), and (d) whether the setting is indoors/studio or outdoors, and what the ground/floor and backdrop actually are (sand, concrete, fabric backdrop, architecture, sky visible, etc.) — do not default to a plain wall if there's any sign of an outdoor or built environment.

Respond with one JSON object only, matching the given schema. Each field is ${languageName} text packed with concrete detail — 1-2 dense sentences for a simple single-subject image, but as many sentences/clauses as needed to name every subject when the scene has several (do not drop any):
- prompt.shape: FIRST, literally name and enumerate every distinct subject/object/character visible, including any near the frame edges — what each one actually is (specific animal/object/person/character, and whether it's worn/held by a person vs. a standalone object, not just "a shape"), its form/pose, and roughly where it sits relative to the others (left/right/center/foreground/background). For any person, state each garment's exact length and fit (see cliché-check above). This field is the literal content manifest of the image — treat leaving something out as an error.
- prompt.mood: the atmosphere/emotional tone, grounded in specific visual cues that produce it (lighting quality, color temperature, time-of-day, contrast level) — not just an adjective. Check the light source(s) carefully: if cast shadows (on walls/ground) are hard-edged and directional like sunlight, BUT the subjects' faces/fronts are flatly and evenly bright with little shading falloff across curved surfaces (skin, round masks, draped fabric), that combination means an on-camera or fill flash was used together with the ambient light, not sunlight alone — say so explicitly (e.g. describing it as strong sunlight combined with a frontal fill flash, since the subject's face/front is evenly lit with no shadow falloff) rather than attributing everything to "direct sunlight".
- prompt.color: the exact palette — dominant color(s) and secondary color(s) by name, saturation level, contrast relationships, any color cast/tint/grading; if different subjects have distinct colors, attribute colors to each subject by name, including the actual observed color of eyes/distinctive features (do not default to a stereotype color).
- prompt.texture: exact surface qualities per subject/material present — finish (matte/glossy/rough/smooth/soft/hard/metallic/inflatable-plastic/fabric/stone/skin, etc.), and explicitly whether each garment/surface is tight-fitted & smooth vs. loose/voluminous/ruffled/wrinkled — fine detail level, visible patterns or imperfections.
- prompt.composition: the spatial layout of the named subjects relative to EACH OTHER and to the frame (who/what is left vs right, overlapping, in front of vs behind, centered vs off-center), plus the actual setting/background (indoor studio wall vs outdoor location, ground/floor material, any architectural or natural backdrop, sky if visible) and negative space.
- prompt.camera: camera/lens characteristics, described like camera settings — shot type (close-up/macro/wide/portrait/full shot), camera angle and distance (eye-level/low-angle/high-angle/worm's-eye/top-down/overhead — call out extreme angles explicitly), depth of field (shallow with background blur, or deep with everything in focus), lens feel (wide-angle distortion, telephoto compression, or normal perspective).
- tags: pick the single best-fitting enum value for each of color/light/angle/mood from the schema's enums (these are for filtering a photo library, so pick the closest match even if imperfect). For tags.light, pick "flash" when you detected the fill-flash-plus-sunlight combination described above, not just "hard".
- title: a short ${languageName} title for this image, 2-5 words, naming the main subject concretely (e.g. "Masked parade performers", "Petal-covered bridge") — this becomes the library thumbnail's label, so it must be specific enough to tell this image apart from others at a glance, not generic ("photo", "image" etc.).
- category: pick the single best-fitting enum value from the schema's enum list (${CATEGORY_OPTIONS.join(', ')}) — this groups the image library into sections, so pick the closest match even if imperfect.`;
}

// Sonnet by default: complex multi-subject scenes need it for reliable subject
// recognition (Haiku confidently misidentifies worn masks/costumes as
// sculptures or inflatables). Override with ANALYZE_MODEL=haiku to cut usage.
const ANALYZE_MODEL = process.env.ANALYZE_MODEL || 'sonnet';

function runClaudeAnalysis(imagePath, imageDir, lang) {
  return new Promise((resolve, reject) => {
    const args = [
      '-p', buildPrompt(imagePath, lang),
      '--model', ANALYZE_MODEL,
      '--effort', 'high',
      '--tools', 'Read',
      '--allowedTools', 'Read',
      '--add-dir', imageDir,
      '--permission-mode', 'dontAsk',
      '--max-turns', '4',
      '--no-session-persistence',
      '--output-format', 'json',
      '--json-schema', JSON.stringify(RESULT_SCHEMA),
    ];
    const child = spawn('claude', args, {
      cwd: CLAUDE_CWD,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    // Sonnet + --effort high on a large photo can legitimately take ~140s+;
    // shorter limits were killing real in-flight analyses, not just hung ones.
    const timer = setTimeout(() => {
      console.error('[analyze] timed out after 280s. stderr so far:', stderr.slice(0, 1000));
      child.kill('SIGKILL');
      reject(new Error('analysis timed out'));
    }, 280_000);

    child.stdout.on('data', d => (stdout += d));
    child.stderr.on('data', d => (stderr += d));
    child.on('error', err => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', code => {
      clearTimeout(timer);
      if (code !== 0) {
        console.error(`[analyze] claude exited with ${code}. stderr:`, stderr.slice(0, 2000), 'stdout:', stdout.slice(0, 2000));
        reject(new Error(`claude exited with ${code}: ${(stderr || stdout).slice(0, 500)}`));
        return;
      }
      try {
        const envelope = JSON.parse(stdout);
        if (envelope.is_error) {
          console.error('[analyze] claude reported an error result:', envelope.result);
        }
        if (!envelope.structured_output) {
          throw new Error(`no structured_output in response: ${JSON.stringify(envelope).slice(0, 800)}`);
        }
        resolve(envelope.structured_output);
      } catch (err) {
        console.error('[analyze] parse failure. raw stdout:', stdout.slice(0, 2000));
        reject(new Error(`could not parse claude output: ${err.message}`));
      }
    });
  });
}

async function saveImageToTemp(image, dir) {
  if (image.startsWith('data:')) {
    const match = image.match(/^data:([^;]+);base64,(.*)$/s);
    if (!match) throw new Error('unrecognized data URL');
    const ext = MIME_EXT[match[1]] || '.png';
    const filePath = path.join(dir, `image${ext}`);
    await fsp.writeFile(filePath, Buffer.from(match[2], 'base64'));
    return filePath;
  }
  if (/^https?:\/\//i.test(image)) {
    const res = await fetch(image);
    if (!res.ok) throw new Error(`failed to fetch image url (${res.status})`);
    const contentType = res.headers.get('content-type') || 'image/png';
    const ext = MIME_EXT[contentType.split(';')[0]] || path.extname(new URL(image).pathname) || '.png';
    const filePath = path.join(dir, `image${ext}`);
    await fsp.writeFile(filePath, Buffer.from(await res.arrayBuffer()));
    return filePath;
  }
  throw new Error('unsupported image source');
}

// Resolves an image reference to a file path Claude's Read tool can open,
// plus the directory to grant it access to (and whether that dir is a
// scratch dir this call should clean up afterward).
async function resolveImagePath(image) {
  if (image.startsWith('/images/')) {
    const filePath = path.join(IMAGES_DIR, path.basename(image));
    return { filePath, dir: IMAGES_DIR, cleanup: false };
  }
  const imageDir = path.join(os.tmpdir(), `prompt-extractor-img-${crypto.randomUUID()}`);
  await fsp.mkdir(imageDir, { recursive: true });
  const filePath = await saveImageToTemp(image, imageDir);
  return { filePath, dir: imageDir, cleanup: true };
}

async function handleAnalyze(req, res) {
  let body = '';
  req.on('data', d => (body += d));
  req.on('end', async () => {
    let dir, cleanup;
    try {
      const { image, lang } = JSON.parse(body);
      if (!image) throw new Error('missing image');
      const resolved = await resolveImagePath(image);
      dir = resolved.dir;
      cleanup = resolved.cleanup;
      const result = await runClaudeAnalysis(resolved.filePath, resolved.dir, lang === 'en' ? 'en' : 'ko');
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    } finally {
      if (cleanup) fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

async function handleUpload(req, res) {
  let body = '';
  req.on('data', d => (body += d));
  req.on('end', async () => {
    try {
      const { image } = JSON.parse(body);
      if (!image || !image.startsWith('data:')) throw new Error('expected a data URL');
      const match = image.match(/^data:([^;]+);base64,(.*)$/s);
      if (!match) throw new Error('unrecognized data URL');
      const ext = MIME_EXT[match[1]] || '.png';
      const filename = `${crypto.randomUUID()}${ext}`;
      await fsp.mkdir(IMAGES_DIR, { recursive: true });
      await fsp.writeFile(path.join(IMAGES_DIR, filename), Buffer.from(match[2], 'base64'));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ path: `/images/${filename}` }));
    } catch (err) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: err.message }));
    }
  });
}

function serveStatic(req, res) {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const base = p.startsWith('/images/') ? IMAGES_DIR : root;
  const relative = p.startsWith('/images/') ? p.slice('/images/'.length) : p;
  const filePath = path.join(base, relative);
  if (!filePath.startsWith(base)) {
    res.writeHead(403);
    res.end();
    return;
  }
  fs.readFile(filePath, (err, data) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': STATIC_TYPES[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  });
}

fs.mkdirSync(CLAUDE_CWD, { recursive: true });

http
  .createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/api/analyze') {
      handleAnalyze(req, res);
      return;
    }
    if (req.method === 'POST' && req.url === '/api/upload') {
      handleUpload(req, res);
      return;
    }
    serveStatic(req, res);
  })
  .listen(port, () => console.log(`Serving ${root} at http://localhost:${port}`));
