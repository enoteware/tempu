let eltronLibraryTab = 'mixes';
let eltronTrackSearch = '';

function showEltronLibrary() {
  const dialog = $('modal');
  if (!window.eltronStudio || dialog.open || locked()) return;
  halt();
  paintTransport();
  stopCrate();
  stopReference();
  modal('Library', `
    <div class="library-nav">
      <div class="library-tabs" role="group" aria-label="Library section">
        <button id="libraryMixes">Mixes</button><button id="libraryTracks">Tracks</button>
      </div>
      <form id="librarySearchForm" role="search" hidden>
        <input id="librarySearch" type="search" placeholder="Search title, artist, or album" aria-label="Search tracks" maxlength="200">
        <button type="submit">Search</button>
      </form>
    </div>
    <p id="libraryStatus" class="library-status" role="status"></p>
    <div id="libraryRows" class="library-rows" role="list"></div>
    <div id="libraryPages" class="library-pages" hidden>
      <button id="libraryPrev">Previous</button><button id="libraryNext">Next</button>
    </div>
    <section class="library-player" id="libraryPlayer" aria-label="Library playback" hidden>
      <div><strong id="libraryPlayingTitle"></strong><div id="libraryPlayingVersion"></div></div>
      <button id="libraryToggle" aria-label="Pause">Pause</button>
      <input id="librarySeek" type="range" min="0" step="any" aria-label="Playback position" disabled>
      <span id="libraryTime"></span><span id="libraryPlayerError" role="status"></span>
    </section>`, 'eltron-library');

  let offset = 0;
  let listRequest = 0;
  let audioRequest = 0;
  let ticker;
  let searchTimer;
  const query = $('librarySearch');
  query.value = eltronTrackSearch;
  const state = $('libraryStatus');
  const rows = $('libraryRows');
  const seek = $('librarySeek');
  const audio = $('libraryPlayer');
  const playerError = $('libraryPlayerError');

  function paintPlayer(s) {
    const toggle = $('libraryToggle');
    toggle.textContent = s.playing ? 'Pause' : 'Play';
    toggle.setAttribute('aria-label', toggle.textContent);
    seek.disabled = !s.duration;
    seek.max = s.duration || 1;
    if (document.activeElement !== seek) seek.value = s.current;
    $('libraryTime').textContent = clock(s.current) + ' / ' + (s.duration ? clock(s.duration) : '–:––');
  }
  async function playerAction(action, value = '', options = {}) {
    const request = ++audioRequest;
    try {
      const s = await bridge('eltronLibrary' + action, value, options);
      if (dialog.open && request === audioRequest) paintPlayer(s);
    } catch (e) {
      if (!dialog.open || request !== audioRequest) return;
      clearInterval(ticker);
      playerError.textContent = e.message || String(e);
      $('libraryToggle').disabled = true;
      seek.disabled = true;
    }
  }
  function preview(item, kind) {
    clearInterval(ticker);
    audio.hidden = false;
    $('libraryToggle').disabled = false;
    $('libraryPlayingTitle').textContent = item.title;
    $('libraryPlayingVersion').textContent = kind === 'saved' ? 'Saved edit' : kind === 'original' ? 'Original mix' : (item.artist || 'Track');
    playerError.textContent = '';
    paintPlayer({ playing: true, current: 0, duration: 0 });
    void playerAction('Play', item.id || item.assetId, { kind });
    ticker = setInterval(() => playerAction('State'), 300);
  }

  function showRows(items, tracks) {
    rows.innerHTML = items.map((item, i) => {
      const byline = [tracks ? item.artist : `Mix ${item.id}`, item.bpm ? `${Number(item.bpm).toFixed(1).replace(/\.0$/, '')} BPM` : '', item.key, item.duration ? clock(item.duration) : ''].filter(Boolean).join(' · ');
      const sections = tracks
        ? (item.playable ? btn('libTrack' + i, 'Play') + btn('libImport' + i, 'Add to editor') : '<span class="library-status">Unavailable</span>')
        : btn('libOriginal' + i, 'Play original') + (item.saved ? btn('libSaved' + i, 'Play saved edit') : '') + btn('libOpen' + i, 'Open in editor', 'light');
      return `<div class="library-row" role="listitem"><div><strong>${esc(item.title)}</strong>${byline ? `<small>${esc(byline)}</small>` : ''}</div><div class="library-row-actions">${sections}</div></div>`;
    }).join('');
    items.forEach((item, i) => {
      if (tracks) {
        if (!item.playable) return;
        on('libTrack' + i, () => preview(item, 'track'));
        on('libImport' + i, () => {
          dialog.close();
          void addAudio(undefined, item.assetId);
        });
      } else {
        on('libOriginal' + i, () => preview(item, 'original'));
        if (item.saved) on('libSaved' + i, () => preview(item, 'saved'));
        on('libOpen' + i, () => {
          dialog.close();
          void openEltronSession(item.id);
        });
      }
    });
  }

  async function load() {
    const request = ++listRequest;
    const tracks = eltronLibraryTab === 'tracks';
    const pages = $('libraryPages');
    $('libraryMixes').setAttribute('aria-pressed', String(!tracks));
    $('libraryTracks').setAttribute('aria-pressed', String(tracks));
    $('librarySearchForm').hidden = !tracks;
    pages.hidden = true;
    rows.replaceChildren();
    state.textContent = tracks ? 'Loading tracks…' : 'Loading mixes…';
    try {
      const data = tracks
        ? await bridge('eltronLibraryTracks', eltronTrackSearch, { offset })
        : await bridge('eltronLibraryMixes');
      if (!dialog.open || request !== listRequest) return;
      const items = tracks ? data.items : data;
      showRows(items, tracks);
      state.textContent = !items.length ? (tracks ? 'No matching tracks.' : 'No mixes available.')
        : tracks ? `${offset + 1}–${offset + items.length} of ${data.total.toLocaleString()} tracks` : '';
      if (tracks && data.total > 25) {
        pages.hidden = false;
        $('libraryPrev').disabled = offset === 0;
        $('libraryNext').disabled = offset + items.length >= data.total;
      }
      rows.scrollTop = 0;
    } catch (e) {
      if (dialog.open && request === listRequest) state.textContent = e.message || String(e);
    }
  }
  function selectTab(tab) {
    clearTimeout(searchTimer);
    eltronLibraryTab = tab;
    offset = 0;
    void load();
  }
  function search() {
    eltronTrackSearch = query.value.trim();
    offset = 0;
    void load();
  }
  $('librarySearchForm').onsubmit = (e) => { e.preventDefault(); clearTimeout(searchTimer); search(); };
  query.oninput = () => { clearTimeout(searchTimer); searchTimer = setTimeout(search, 220); };
  on('libraryMixes', () => selectTab('mixes'));
  on('libraryTracks', () => selectTab('tracks'));
  on('libraryPrev', () => { offset = Math.max(0, offset - 25); void load(); });
  on('libraryNext', () => { offset += 25; void load(); });
  on('libraryToggle', () => playerAction('Toggle'));
  seek.onchange = () => { void playerAction('Seek', seek.value); };
  dialog.addEventListener('close', () => {
    ++listRequest;
    ++audioRequest;
    clearInterval(ticker);
    clearTimeout(searchTimer);
    void bridge('eltronLibraryStop').catch(fail);
  }, { once: true });
  void load();
}
