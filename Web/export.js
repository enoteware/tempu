function exportSpec(type, depth, rate, normalize, rangeOnly) {
  const chosen = regions(),
    clips = chosen.map((x) => region(song, x));
  const a = rangeOnly && clips.length ? Math.min(...clips.map((c) => c[0])) : 0;
  const z =
    rangeOnly && clips.length
      ? Math.min(song.bars * 4, Math.max(...clips.map((c) => c[0] + c[1])))
      : song.bars * 4;
  const seconds = ((z - a) * 60) / song.bpm;
  const files = type === 'stems' ? song.tracks.length : 1;
  return {
    type,
    depth,
    rate,
    normalize,
    a,
    z,
    seconds,
    files,
    size: (((seconds * rate * depth) / 4) * files) / 1e6,
  };
}
async function makeWave(spec, only = -1) {
  const { a, z, seconds, rate, depth, normalize } = spec;
  check(
    seconds > 0 && seconds <= 900,
    'Choose a range between zero and fifteen minutes.',
  );
  const offline = new OfflineAudioContext(2, Math.ceil(seconds * rate), rate);
  graph(offline, song, buffers, a, z, 0, only);
  return wav(await offline.startRendering(), depth, normalize);
}
async function saveToEltron() {
  if (locked()) return;
  if (!song.eltronMixID) return toast('Open a mix from Eltron Studio first.');
  if (!song.tracks.length) return toast('Add audio or notes before saving a mix.');
  busy = true;
  toast('Saving to Eltron Studio…', 0);
  try {
    const data = await makeWave(exportSpec('mix', 24, 44100, false, false));
    await bridge('eltronSave', encode(data), { score: JSON.stringify(song) });
    toast('Saved. Play it under Saved edit on the Eltron mix page.');
  } catch (e) {
    fail(e);
  } finally {
    busy = false;
  }
}
function exportStudio(preselect = 'mix') {
  if (locked()) return;
  if (!song.tracks.length) return toast('Add audio or notes before exporting.');
  const types = [
    ['mix', 'Stereo mix', 'As heard with mute and solo', 'wave'],
    ['stems', 'All stems', song.tracks.length + ' aligned WAV files', 'mix'],
    ['single', 'One layer', track()?.name || 'Choose a layer', 'keys'],
    ['midi', 'MIDI', 'Notes and tempo for your DAW', 'loops'],
  ];
  modal(
    'Export',
    `<div class="exportHead"><div class="record">${icon('mark', 26)}</div><div><strong>${esc(song.title)}</strong><small>${song.bpm} BPM   ·   ${song.bars} bars   ·   ${song.tracks.length} layers</small></div></div>
 <div class="types">${types.map(([key, name, desc, k]) => btn('type' + key, icon(k, 20) + '<span>' + name + '<small>' + esc(desc) + '</small></span>')).join('')}</div>
 <div class="settings"><label id="oneLayer">Layer<select id="one">${song.tracks.map((t, i) => '<option value="' + i + '" ' + (idx === i ? 'selected' : '') + '>' + esc(t.name) + '</option>').join('')}</select></label>
 <div id="waveOptions"><label>Audio format<select id="depth"><option value="24">WAV · 24-bit PCM</option><option value="16">WAV · 16-bit PCM</option></select></label>
 <label>Sample rate<select id="rate"><option value="44100">44.1 kHz</option><option value="48000">48 kHz</option></select></label>
 <label>Time range<select id="range"><option value="all">Entire arrangement</option>${regions().length ? '<option value="selected">Selected time span</option>' : ''}</select></label>
 <label id="normRow">Normalize peaks to −1 dB<input type="checkbox" id="normalize"/></label></div></div>
 <div class="exportFoot"><div id="estimate"></div>${btn('writeMix', 'Continue…', 'light')}</div><progress id="renderProgress" hidden></progress><p role="status" id="exportInfo"></p>`,
    'exporter',
  );
  let type = preselect;
  const spec = () =>
    exportSpec(
      type,
      +$('depth').value,
      +$('rate').value,
      type !== 'stems' && $('normalize').checked,
      $('range').value === 'selected',
    );
  function update() {
    for (const [key] of types)
      $('type' + key).setAttribute('aria-pressed', String(key === type));
    $('typesingle').querySelector('small').textContent =
      $('one').selectedOptions[0].textContent;
    $('oneLayer').hidden = type !== 'single';
    $('waveOptions').hidden = type === 'midi';
    $('normRow').hidden = type === 'stems';
    const s = spec();
    $('estimate').textContent =
      type === 'midi'
        ? 'Standard MIDI · type 1'
        : clock(s.seconds) + '   ·   ' + s.size.toFixed(1) + ' MB';
    $('exportInfo').textContent =
      type === 'stems'
        ? 'Exports every layer individually, including muted layers.'
        : type === 'midi'
          ? 'Audio clips and effects stay in the project.'
          : 'Stereo audio · ' +
            (s.normalize ? 'Peak normalized' : 'Original levels');
  }
  for (let [key] of types)
    on('type' + key, () => {
      type = key;
      update();
    });
  for (let k of ['depth', 'rate', 'range', 'normalize', 'one'])
    $(k).onchange = update;
  update();
  on('writeMix', async () => {
    const s = spec(),
      i = +$('one').value,
      status = $('exportInfo'),
      meter = $('renderProgress'),
      name = song.title;
    busy = true;
    const dialog = $('modal'),
      controls = dialog.querySelectorAll('button,select,input');
    controls.forEach((c) => (c.disabled = true));
    dialog.oncancel = (e) => e.preventDefault();
    try {
      let ok = false;
      if (type === 'midi')
        ok = await bridge('midi', encode(midiFile(song)), { name });
      else if (type === 'stems') {
        const token = await bridge('stemFolder', name);
        if (!token) return;
        meter.hidden = false;
        meter.max = s.files;
        for (let j = 0; j < s.files; j++) {
          status.textContent =
            'Rendering ' +
            (j + 1) +
            ' of ' +
            s.files +
            ' · ' +
            song.tracks[j].name;
          const data = await makeWave(s, j);
          await bridge('stemFile', encode(data), {
            token,
            name: String(j + 1).padStart(2, '0') + ' ' + song.tracks[j].name,
          });
          meter.value = j + 1;
        }
        ok = true;
      } else {
        status.textContent = 'Rendering stereo audio…';
        meter.hidden = false;
        meter.removeAttribute('value');
        const data = await makeWave(s, type === 'single' ? i : -1);
        ok = await bridge('export', encode(data), {
          name: type === 'single' ? song.tracks[i].name : name,
        });
      }
      if (ok) {
        dialog.close();
        toast(
          type === 'stems' ? s.files + ' stems exported.' : 'Export saved.',
        );
      }
    } catch (e) {
      status.textContent = e.message || String(e);
      return;
    } finally {
      busy = false;
      controls.forEach((c) => (c.disabled = false));
      dialog.oncancel = null;
      meter.hidden = true;
    }
    update();
  });
}
