const SONGS_2026 = window.SONGS_2026 || [];

// ================= ESTADO DO JOGO =================
const state = {
  category: 'mix',
  size: 128,
  chatMode: false,
  shuffle: true,

  // rounds[r] = array of matches { a: song|null, b: song|null, winner: song|null }
  rounds: [],
  currentRound: 0,
  currentMatch: 0,
  history: [], // pilha para desfazer

  // player
  playingSide: null, // 1 | 2 | 'champ' | null
  isVotingLocked: false,
  chorusOnly: true, // modo Só Refrão ativado por padrão (35s)

  // chat simulation
  chatInterval: null,
  pollVotes1: 0,
  pollVotes2: 0
};

// Cache de metadados do iTunes (capa + fallback) e YouTube (clipe oficial)
const mediaCache = new Map();
const ytCache = new Map();
const ytVideoIndex = { 1: 0, 2: 0, champ: 0 };
let activeYtSide = null;
let activeYtPlayer = null;
let activeYtSong = null;
let ytPollTimer = null;
let ytApiReady = !!(window.YT && window.YT.Player);
const CHORUS_DURATION = 35; // segundos de refrão

window.onYouTubeIframeAPIReady = () => {
  ytApiReady = true;
};

try {
  const saved = JSON.parse(localStorage.getItem('copa2026_media_cache_v3') || '{}');
  Object.entries(saved).forEach(([k, v]) => mediaCache.set(k, v));
} catch (_) {}

function persistCache() {
  try {
    const obj = Object.fromEntries(mediaCache.entries());
    localStorage.setItem('copa2026_media_cache_v3', JSON.stringify(obj));
  } catch (_) {}
}

async function fetchYouTubeVideos(song) {
  if (!song) return [];
  // Prioridade máxima: IDs oficiais já embutidos no songs.js (0ms, funciona 100% na Vercel sem API!)
  if (Array.isArray(song.ytIds) && song.ytIds.length > 0) {
    return song.ytIds;
  }
  if (ytCache.has(song.id)) return ytCache.get(song.id);
  try {
    const suffix = song.category === 'brasil' ? 'clipe oficial' : 'official music video';
    const baseQuery = song.query || `${song.title} ${song.artist}`;
    const finalQuery = /clipe|official|mv|ao vivo/i.test(baseQuery) ? baseQuery : `${baseQuery} ${suffix}`;
    const res = await fetch(`/api/yt?q=${encodeURIComponent(finalQuery)}`);
    if (!res.ok) return [];
    const data = await res.json();
    const list = Array.isArray(data.videos) ? data.videos : data.videoId ? [data.videoId] : [];
    if (list.length > 0) ytCache.set(song.id, list);
    return list;
  } catch (_) {
    return [];
  }
}

// ================= ELEMENTOS DOM =================
const $ = (id) => document.getElementById(id);

const screens = {
  setup: $('setup-screen'),
  arena: $('arena-screen'),
  champion: $('champion-screen')
};

const audio = $('audio-player');
audio.volume = 0.7;

// ================= UTILITÁRIOS =================
function showScreen(name) {
  Object.entries(screens).forEach(([k, el]) => {
    el.classList.toggle('active', k === name);
  });
}

function showToast(msg) {
  const toast = $('toast');
  toast.textContent = msg;
  toast.classList.remove('hidden');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.add('hidden'), 2400);
}

function shuffleArray(arr) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function getPhaseName(matchCount) {
  if (matchCount === 1) return 'FINAL';
  if (matchCount === 2) return 'SEMI';
  if (matchCount === 4) return 'QUARTAS';
  if (matchCount === 8) return 'OITAVAS';
  return `FASE DE ${matchCount * 2}`;
}

function getPhaseShortName(matchCount) {
  if (matchCount === 1) return 'FINAL';
  if (matchCount === 2) return 'SEMI';
  if (matchCount === 4) return 'QUARTAS';
  if (matchCount === 8) return 'OITAVAS';
  return String(matchCount * 2);
}

function formatTime(sec) {
  if (!sec || isNaN(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

function getYouTubeSearchUrl(song) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(`${song.title} ${song.artist} clipe oficial`)}`;
}

// ================= BUSCA DE CAPA, CLIPE & PRÉVIA (ITUNES API) =================
async function fetchSongMedia(song) {
  if (!song) return null;
  if (mediaCache.has(song.id)) return mediaCache.get(song.id);

  try {
    const q = encodeURIComponent(song.query);
    const [songRes, mvBrRes, mvUsRes] = await Promise.all([
      fetch(`https://itunes.apple.com/search?term=${q}&media=music&entity=song&country=BR&limit=3`).catch(() => null),
      fetch(`https://itunes.apple.com/search?term=${q}&media=musicVideo&entity=musicVideo&country=BR&limit=3`).catch(() => null),
      fetch(`https://itunes.apple.com/search?term=${q}&media=musicVideo&entity=musicVideo&country=US&limit=2`).catch(() => null)
    ]);

    const songData = songRes && songRes.ok ? await songRes.json() : { results: [] };
    const mvBrData = mvBrRes && mvBrRes.ok ? await mvBrRes.json() : { results: [] };
    const mvUsData = mvUsRes && mvUsRes.ok ? await mvUsRes.json() : { results: [] };

    const songMatch = (songData.results || []).find((r) => r.previewUrl) || (songData.results || [])[0];
    const mvMatch =
      (mvBrData.results || []).find((r) => r.previewUrl) ||
      (mvUsData.results || []).find((r) => r.previewUrl) ||
      null;

    const rawArt = songMatch?.artworkUrl100 || mvMatch?.artworkUrl100 || null;
    const info = {
      artwork: rawArt ? rawArt.replace('100x100bb', '600x600bb') : null,
      previewUrl: songMatch?.previewUrl || null,
      videoUrl: mvMatch?.previewUrl || null
    };

    mediaCache.set(song.id, info);
    persistCache();
    return info;
  } catch (_) {
    return { artwork: null, previewUrl: null, videoUrl: null };
  }
}

// ================= SETUP INTERAÇÕES =================
function updateSizeAvailability() {
  const poolCount = getFilteredSongs().length;
  document.querySelectorAll('#size-options .option-btn').forEach((btn) => {
    const sz = Number(btn.dataset.size);
    const disabled = sz > poolCount;
    btn.disabled = disabled;
    if (disabled && state.size === sz) {
      state.size = 64 <= poolCount ? 64 : 32 <= poolCount ? 32 : 16;
      document.querySelectorAll('#size-options .option-btn').forEach((b) => {
        b.classList.toggle('active', Number(b.dataset.size) === state.size);
      });
    }
  });
}

function getFilteredSongs() {
  if (state.category === 'mix') return SONGS_2026;
  return SONGS_2026.filter((s) => s.category === state.category);
}

document.querySelectorAll('#category-options .option-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.category = btn.dataset.category;
    document.querySelectorAll('#category-options .option-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    updateSizeAvailability();
  });
});

document.querySelectorAll('#size-options .option-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    if (btn.disabled) return;
    state.size = Number(btn.dataset.size);
    document.querySelectorAll('#size-options .option-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

$('btn-start-tournament').addEventListener('click', () => {
  state.chatMode = $('toggle-chat-mode').checked;
  state.shuffle = $('toggle-shuffle').checked;
  startTournament();
});

// ================= CONSTRUÇÃO DO TORNEIO =================
function startTournament() {
  stopAudio();
  stopChatSim();

  let pool = getFilteredSongs();
  if (state.shuffle) {
    pool = shuffleArray(pool);
  }
  const participants = pool.slice(0, state.size);

  // Construir todas as fases
  const totalRounds = Math.log2(state.size);
  state.rounds = [];

  // Primeira fase preenchida
  const firstRound = [];
  for (let i = 0; i < participants.length; i += 2) {
    firstRound.push({ a: participants[i], b: participants[i + 1], winner: null });
  }
  state.rounds.push(firstRound);

  // Fases seguintes vazias
  let prevCount = firstRound.length;
  for (let r = 1; r < totalRounds; r++) {
    const count = prevCount / 2;
    const round = [];
    for (let i = 0; i < count; i++) {
      round.push({ a: null, b: null, winner: null });
    }
    state.rounds.push(round);
    prevCount = count;
  }

  state.currentRound = 0;
  state.currentMatch = 0;
  state.history = [];
  state.isVotingLocked = false;

  $('live-panel').classList.toggle('hidden', !state.chatMode);
  showScreen('arena');
  renderArena();
}

function getCurrentMatchObj() {
  return state.rounds[state.currentRound]?.[state.currentMatch] || null;
}

function getCompletedMatchesCount() {
  let done = 0;
  for (const r of state.rounds) {
    for (const m of r) {
      if (m.winner) done++;
    }
  }
  return done;
}

// ================= RENDER DA ARENA =================
function renderProgressHeader() {
  const container = $('rounds-progress');
  container.innerHTML = '';

  state.rounds.forEach((round, rIdx) => {
    const seg = document.createElement('div');
    seg.className = 'round-seg';
    if (rIdx < state.currentRound) seg.classList.add('done');
    if (rIdx === state.currentRound) seg.classList.add('active');

    const completedInRound = round.filter((m) => m.winner).length;
    const pct = Math.round((completedInRound / round.length) * 100);

    seg.innerHTML = `
      <div class="round-bar"><div class="round-bar-fill" style="width:${pct}%"></div></div>
      <div class="round-name">${getPhaseShortName(round.length)}</div>
    `;
    container.appendChild(seg);
  });

  const totalGames = state.size - 1;
  const currentGameNum = Math.min(getCompletedMatchesCount() + 1, totalGames);
  $('match-total-counter').textContent = `Jogo ${currentGameNum} de ${totalGames}`;
}

async function applyCardVisuals(side, song) {
  $(`title-${side}`).textContent = song.title;
  $(`artist-${side}`).textContent = song.artist;
  $(`genre-${side}`).textContent = song.genre;

  const img = $(`cover-img-${side}`);
  const fallback = $(`cover-fallback-${side}`);
  const vinylLabel = $(`vinyl-label-${side}`);
  const extLink = $(`ext-link-${side}`);
  const mediaBadge = $(`media-badge-${side}`);

  // Fallback gradient imediato enquanto carrega a capa real
  const [c1, c2] = song.colors || ['#1e293b', '#0f172a'];
  fallback.style.background = `linear-gradient(135deg, ${c1}, ${c2})`;
  fallback.textContent = song.title;
  fallback.classList.remove('hidden');
  img.classList.add('hidden');
  vinylLabel.style.backgroundImage = '';
  vinylLabel.style.background = `linear-gradient(135deg, ${c1}, ${c2})`;
  extLink.href = getYouTubeSearchUrl(song);
  mediaBadge.classList.add('hidden');

  const media = await fetchSongMedia(song);
  // Garantir que ainda estamos no mesmo confronto
  const activeMatch = getCurrentMatchObj();
  if (!activeMatch) return;
  const expectedSong = side === 1 ? activeMatch.a : activeMatch.b;
  if (!expectedSong || expectedSong.id !== song.id) return;

  if (media?.artwork) {
    img.src = media.artwork;
    img.onload = () => {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
      vinylLabel.style.backgroundImage = `url(${media.artwork})`;
    };
  }

  // Pré-carregar IDs de clipe do YouTube em segundo plano
  const ytIds = await fetchYouTubeVideos(song);
  if (ytIds.length > 0) {
    mediaBadge.textContent = state.chorusOnly ? '🎯 CLIPE • REFRÃO' : '🎬 CLIPE COMPLETO';
    mediaBadge.classList.remove('hidden');
  } else if (media?.videoUrl) {
    mediaBadge.textContent = '🎬 CLIPE (30s)';
    mediaBadge.classList.remove('hidden');
  } else if (media?.previewUrl) {
    mediaBadge.textContent = '🎵 ÁUDIO (30s)';
    mediaBadge.classList.remove('hidden');
  }
}

function preloadNextMatch() {
  const round = state.rounds[state.currentRound];
  const next = round?.[state.currentMatch + 1];
  if (next?.a) fetchSongMedia(next.a);
  if (next?.b) fetchSongMedia(next.b);
}

function renderArena() {
  stopAudio();
  renderProgressHeader();

  const round = state.rounds[state.currentRound];
  const match = getCurrentMatchObj();
  if (!match) return;

  $('phase-label').textContent = getPhaseName(round.length);
  $('match-sub-counter').textContent = `CONFRONTO ${state.currentMatch + 1} DE ${round.length}`;
  $('btn-undo').disabled = state.history.length === 0;

  $('card-1').classList.remove('winner-flash', 'loser-fade', 'playing');
  $('card-2').classList.remove('winner-flash', 'loser-fade', 'playing');

  applyCardVisuals(1, match.a);
  applyCardVisuals(2, match.b);
  preloadNextMatch();

  if (state.chatMode) {
    startChatSim(match.a, match.b);
  }
}

// ================= VOTAÇÃO E AVANÇO =================
function vote(side) {
  if (state.isVotingLocked) return;
  const match = getCurrentMatchObj();
  if (!match) return;

  state.isVotingLocked = true;
  const winner = side === 1 ? match.a : match.b;
  const winCard = $(`card-${side}`);
  const loseCard = $(`card-${side === 1 ? 2 : 1}`);

  winCard.classList.add('winner-flash');
  loseCard.classList.add('loser-fade');

  // Salvar snapshot no histórico para desfazer
  state.history.push({
    roundIdx: state.currentRound,
    matchIdx: state.currentMatch
  });

  match.winner = winner;

  // Colocar vencedor na próxima fase
  const nextRoundIdx = state.currentRound + 1;
  if (nextRoundIdx < state.rounds.length) {
    const nextMatchIdx = Math.floor(state.currentMatch / 2);
    const slot = state.currentMatch % 2 === 0 ? 'a' : 'b';
    state.rounds[nextRoundIdx][nextMatchIdx][slot] = winner;
  }

  setTimeout(() => {
    stopAudio();
    const currentRoundArr = state.rounds[state.currentRound];
    if (state.currentMatch + 1 < currentRoundArr.length) {
      state.currentMatch++;
      state.isVotingLocked = false;
      renderArena();
    } else if (nextRoundIdx < state.rounds.length) {
      state.currentRound++;
      state.currentMatch = 0;
      state.isVotingLocked = false;
      showToast(`🔥 Avançando para: ${getPhaseName(state.rounds[state.currentRound].length)}!`);
      renderArena();
    } else {
      // TEMOS UMA CAMPEÃ!
      state.isVotingLocked = false;
      stopChatSim();
      showChampionScreen(winner);
    }
  }, 420);
}

function undoLastVote() {
  if (state.history.length === 0 || state.isVotingLocked) return;
  const last = state.history.pop();

  // Limpar o vencedor na rodada registrada e na próxima rodada
  const match = state.rounds[last.roundIdx][last.matchIdx];
  match.winner = null;

  const nextRoundIdx = last.roundIdx + 1;
  if (nextRoundIdx < state.rounds.length) {
    const nextMatchIdx = Math.floor(last.matchIdx / 2);
    const slot = last.matchIdx % 2 === 0 ? 'a' : 'b';
    state.rounds[nextRoundIdx][nextMatchIdx][slot] = null;
  }

  state.currentRound = last.roundIdx;
  state.currentMatch = last.matchIdx;
  renderArena();
  showToast('↩ Último voto desfeito');
}

// ================= PLAYER DE ÁUDIO & VIDEOCLIPE =================
let activeMediaEl = audio; // pode ser <audio> ou <video id="clip-video-1|2|champ">

function getVideoEl(side) {
  return $(`clip-video-${side}`);
}

function bindMediaEvents(el) {
  el.addEventListener('timeupdate', () => {
    if (el !== activeMediaEl || !el.duration) return;
    const pct = (el.currentTime / el.duration) * 100;
    $('player-seek').value = pct;
    $('time-current').textContent = formatTime(el.currentTime);
    $('time-duration').textContent = formatTime(el.duration);
  });
  el.addEventListener('ended', () => {
    if (el !== activeMediaEl) return;
    updatePlayUI();
  });
}

bindMediaEvents(audio);
['1', '2', 'champ'].forEach((s) => bindMediaEvents(getVideoEl(s)));

function updatePlayUI() {
  const isAnyHtmlMediaPlaying = activeMediaEl && !activeMediaEl.paused && !!activeMediaEl.src;
  const isAnyPlaying = isAnyHtmlMediaPlaying || activeYtSide !== null;

  [1, 2].forEach((side) => {
    const isYtThis = activeYtSide === side;
    const isThisSide = state.playingSide === side;
    const isPlayingThis = isYtThis || (isThisSide && isAnyHtmlMediaPlaying);
    const vid = getVideoEl(side);
    const isVideoMode = isYtThis || (isThisSide && activeMediaEl === vid && !!vid.src);

    $(`card-${side}`).classList.toggle('playing', isPlayingThis);
    $(`vinyl-${side}`).classList.toggle('spinning', isPlayingThis && !isVideoMode);
    $(`eq-${side}`).classList.toggle('hidden', !isPlayingThis || isVideoMode);
    $(`cover-box-${side}`).classList.toggle('video-active', isVideoMode);
    $(`cover-stage-${side}`).classList.toggle('widescreen-active', isVideoMode);
    $(`yt-wrap-${side}`).classList.toggle('hidden', !isYtThis);
    $(`clip-controls-${side}`).classList.toggle('hidden', !isYtThis);
    vid.classList.toggle('hidden', isYtThis || !isVideoMode);

    const btn = $(`play-btn-${side}`);
    btn.classList.toggle('hidden', isYtThis);
    btn.querySelector('.icon-play').classList.toggle('hidden', isPlayingThis);
    btn.querySelector('.icon-pause').classList.toggle('hidden', !isPlayingThis);
  });

  const champVid = getVideoEl('champ');
  const isChampYt = activeYtSide === 'champ';
  const isChampVideo = state.playingSide === 'champ' && activeMediaEl === champVid && !!champVid.src;
  champVid.classList.toggle('hidden', isChampYt || !isChampVideo);
  $('yt-wrap-champ').classList.toggle('hidden', !isChampYt);
  const champWrap = document.querySelector('.champion-cover-wrap');
  if (champWrap) champWrap.classList.toggle('yt-expanded', isChampYt);

  const barBtn = $('player-toggle-btn');
  barBtn.disabled = (!activeMediaEl || !activeMediaEl.src) && activeYtSide === null;
  barBtn.querySelector('.icon-play').classList.toggle('hidden', isAnyPlaying);
  barBtn.querySelector('.icon-pause').classList.toggle('hidden', !isAnyPlaying);

  const champBtn = $('btn-play-champ');
  if (champBtn) {
    const isChampPlaying = isChampYt || (state.playingSide === 'champ' && isAnyHtmlMediaPlaying);
    champBtn.textContent = isChampPlaying ? '⏹ Fechar Clipe da Campeã' : '▶ Assistir Clipe Completo da Campeã';
  }
}

function getChorusStart(song) {
  return typeof song?.chorusStart === 'number' ? song.chorusStart : 45;
}

function clearYtPoll() {
  if (ytPollTimer) {
    clearInterval(ytPollTimer);
    ytPollTimer = null;
  }
}

function startYtPoll(song) {
  clearYtPoll();
  const startSec = state.chorusOnly ? getChorusStart(song) : 0;
  const endSec = state.chorusOnly ? startSec + CHORUS_DURATION : null;

  ytPollTimer = setInterval(() => {
    if (!activeYtPlayer || typeof activeYtPlayer.getCurrentTime !== 'function') return;
    const cur = activeYtPlayer.getCurrentTime() || 0;
    const dur = activeYtPlayer.getDuration() || 0;

    if (state.chorusOnly && endSec) {
      const elapsed = Math.max(0, cur - startSec);
      const pct = Math.min(100, (elapsed / CHORUS_DURATION) * 100);
      $('player-seek').value = pct;
      $('time-current').textContent = formatTime(cur);
      $('time-duration').textContent = formatTime(Math.min(endSec, dur || endSec));

      if (cur >= endSec && activeYtPlayer.getPlayerState?.() === 1) {
        activeYtPlayer.pauseVideo();
        $('player-status').textContent = '🎯 Fim do refrão — clique em 🎯 Refrão para repetir ou vote!';
        updatePlayUI();
      }
    } else if (dur > 0) {
      $('player-seek').value = (cur / dur) * 100;
      $('time-current').textContent = formatTime(cur);
      $('time-duration').textContent = formatTime(dur);
    }
  }, 300);
}

function mountYouTubeIframe(side, videoId, song) {
  const wrap = $(`yt-wrap-${side}`);
  if (!wrap) return;

  if (activeYtPlayer && typeof activeYtPlayer.destroy === 'function') {
    try { activeYtPlayer.destroy(); } catch (_) {}
  }
  activeYtPlayer = null;
  clearYtPoll();

  const startSec = state.chorusOnly ? getChorusStart(song) : 0;
  activeYtSide = side;
  activeYtSong = song;
  state.playingSide = side;

  if (ytApiReady && window.YT && window.YT.Player) {
    const holderId = `yt-player-${side}-${Date.now()}`;
    wrap.innerHTML = `<div id="${holderId}"></div>`;
    const vol = Math.round(Number($('player-volume').value) * 100);

    activeYtPlayer = new window.YT.Player(holderId, {
      videoId,
      playerVars: {
        autoplay: 1,
        start: startSec,
        rel: 0,
        modestbranding: 1,
        playsinline: 1
      },
      events: {
        onReady: (e) => {
          try {
            e.target.setVolume(vol);
            if (state.chorusOnly) e.target.seekTo(startSec, true);
            e.target.playVideo();
          } catch (_) {}
          $('player-seek').disabled = false;
          startYtPoll(song);
          updatePlayUI();
        },
        onStateChange: () => {
          updatePlayUI();
        },
        onError: () => {
          // Vídeo bloqueado para embed -> pula automaticamente para o próximo da lista!
          autoFallbackNextVideo(side, song);
        }
      }
    });
  } else {
    // Fallback para iframe padrão caso a API do YouTube ainda não tenha carregado
    const startParam = state.chorusOnly ? `&start=${startSec}&end=${startSec + CHORUS_DURATION}` : '';
    wrap.innerHTML = `<iframe src="https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0&modestbranding=1${startParam}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`;
  }
}

async function autoFallbackNextVideo(side, song) {
  if (activeYtSide !== side || !song) return;
  const list = await fetchYouTubeVideos(song);
  if (ytVideoIndex[side] + 1 < list.length) {
    ytVideoIndex[side]++;
    $('player-status').textContent = `🔁 Clipe indisponível — carregando alternativa (${ytVideoIndex[side] + 1}/${list.length})...`;
    mountYouTubeIframe(side, list[ytVideoIndex[side]], song);
  } else {
    // Se nenhum vídeo do YouTube liberou embed, tenta prévia de vídeo/áudio do iTunes!
    showToast(`Clipe bloqueado no YouTube — tocando prévia oficial de "${song.title}"`);
    const media = await fetchSongMedia(song);
    const srcUrl = media?.videoUrl || media?.previewUrl;
    if (srcUrl) {
      stopAudio();
      const isVideo = !!media?.videoUrl;
      const targetEl = isVideo ? getVideoEl(side) : audio;
      activeMediaEl = targetEl;
      targetEl.volume = Number($('player-volume').value);
      targetEl.src = srcUrl;
      state.playingSide = side;
      $('player-track').textContent = `${song.title} — ${song.artist}`;
      $('player-status').textContent = isVideo ? '🎬 Reproduzindo clipe (prévia 30s)' : '🎵 Reproduzindo áudio (prévia 30s)';
      $('player-seek').disabled = false;
      targetEl.play().catch(() => {});
      updatePlayUI();
    }
  }
}

function seekYtRelative(deltaSec) {
  if (!activeYtPlayer || typeof activeYtPlayer.getCurrentTime !== 'function') return;
  const target = Math.max(0, (activeYtPlayer.getCurrentTime() || 0) + deltaSec);
  activeYtPlayer.seekTo(target, true);
  activeYtPlayer.playVideo();
}

function jumpToChorus(side) {
  const match = getCurrentMatchObj();
  const song = activeYtSong || (side === 1 ? match?.a : match?.b);
  if (!activeYtPlayer || !song) return;
  const startSec = getChorusStart(song);
  activeYtPlayer.seekTo(startSec, true);
  activeYtPlayer.playVideo();
  $('player-status').textContent = `🎯 Tocando refrão (${formatTime(startSec)} – ${formatTime(startSec + CHORUS_DURATION)})`;
  startYtPoll(song);
}

async function switchYouTubeAlternative(side) {
  const match = getCurrentMatchObj();
  const song = side === 1 ? match?.a : match?.b;
  if (!song) return;
  const list = await fetchYouTubeVideos(song);
  if (list.length <= 1) {
    showToast('Sem outro vídeo alternativo — use "Abrir clipe no YouTube"');
    return;
  }
  ytVideoIndex[side] = (ytVideoIndex[side] + 1) % list.length;
  mountYouTubeIframe(side, list[ytVideoIndex[side]], song);
  showToast(`🔁 Carregando clipe alternativo (${ytVideoIndex[side] + 1}/${list.length})`);
  updatePlayUI();
}

async function togglePlaySong(side, songOverride = null) {
  const match = getCurrentMatchObj();
  const song = songOverride || (side === 1 ? match?.a : match?.b);
  if (!song) return;

  // Se o YouTube já está aberto neste lado, pausa/retoma (ou fecha se sem API)
  if (activeYtSide === side) {
    if (activeYtPlayer && typeof activeYtPlayer.getPlayerState === 'function') {
      const st = activeYtPlayer.getPlayerState();
      if (st === 1) activeYtPlayer.pauseVideo();
      else activeYtPlayer.playVideo();
      updatePlayUI();
    } else {
      stopAudio();
    }
    return;
  }

  // Se já está tocando áudio/vídeo HTML5 no mesmo lado, pausa/retoma
  if (state.playingSide === side && activeMediaEl && activeMediaEl.src) {
    if (activeMediaEl.paused) {
      activeMediaEl.play().catch(() => {});
    } else {
      activeMediaEl.pause();
    }
    updatePlayUI();
    return;
  }

  stopAudio();
  $('player-track').textContent = `${song.title} — ${song.artist}`;
  $('player-status').textContent = 'Carregando clipe oficial no YouTube...';

  // 1) Prioridade: Clipe no YouTube (no refrão ou completo)
  const ytIds = await fetchYouTubeVideos(song);
  if (ytIds.length > 0) {
    ytVideoIndex[side] = 0;
    mountYouTubeIframe(side, ytIds[0], song);
    const startSec = getChorusStart(song);
    $('player-status').textContent = state.chorusOnly
      ? `🎯 Clipe no refrão (${formatTime(startSec)} – ${formatTime(startSec + CHORUS_DURATION)})`
      : '🎬 Clipe completo do YouTube';
    updatePlayUI();
    return;
  }

  // 2) Fallback: Prévia oficial iTunes (vídeo ou áudio 30s)
  const media = await fetchSongMedia(song);
  const srcUrl = media?.videoUrl || media?.previewUrl;

  if (!srcUrl) {
    $('player-status').textContent = 'Clique em "Abrir clipe no YouTube" para assistir';
    showToast(`Clique em "Abrir clipe no YouTube" para ouvir "${song.title}"!`);
    return;
  }

  const isVideo = !!media?.videoUrl;
  const targetEl = isVideo ? getVideoEl(side) : audio;
  activeMediaEl = targetEl;
  targetEl.volume = Number($('player-volume').value);
  targetEl.src = srcUrl;
  targetEl.currentTime = 0;

  state.playingSide = side;
  $('player-seek').disabled = false;

  try {
    await targetEl.play();
    $('player-status').textContent = isVideo ? '🎬 Reproduzindo clipe (prévia 30s)' : '🎵 Reproduzindo áudio (prévia 30s)';
  } catch (_) {
    $('player-status').textContent = 'Clique em Play para reproduzir';
  }
  updatePlayUI();
}

function stopAudio() {
  clearYtPoll();
  if (activeYtPlayer && typeof activeYtPlayer.destroy === 'function') {
    try { activeYtPlayer.destroy(); } catch (_) {}
  }
  activeYtPlayer = null;
  activeYtSong = null;

  [audio, getVideoEl(1), getVideoEl(2), getVideoEl('champ')].forEach((el) => {
    if (!el) return;
    el.pause();
    el.removeAttribute('src');
    el.load();
  });
  ['1', '2', 'champ'].forEach((s) => {
    const w = $(`yt-wrap-${s}`);
    if (w) w.innerHTML = '';
  });
  activeYtSide = null;
  activeMediaEl = audio;
  state.playingSide = null;
  $('player-track').textContent = 'NADA TOCANDO';
  $('player-status').textContent = state.chorusOnly
    ? 'Clique na capa ou aperte Q / E para assistir ao refrão do clipe'
    : 'Clique na capa ou aperte Q / E para assistir ao clipe completo';
  $('player-seek').value = 0;
  $('player-seek').disabled = true;
  $('time-current').textContent = '0:00';
  $('time-duration').textContent = state.chorusOnly ? '0:35' : 'FULL';
  updatePlayUI();
}

$('player-seek').addEventListener('input', (e) => {
  const pct = Number(e.target.value) / 100;
  if (activeYtPlayer && typeof activeYtPlayer.seekTo === 'function') {
    if (state.chorusOnly && activeYtSong) {
      const startSec = getChorusStart(activeYtSong);
      activeYtPlayer.seekTo(startSec + pct * CHORUS_DURATION, true);
    } else {
      const dur = activeYtPlayer.getDuration?.() || 0;
      if (dur > 0) activeYtPlayer.seekTo(pct * dur, true);
    }
    return;
  }
  if (!activeMediaEl || !activeMediaEl.duration) return;
  activeMediaEl.currentTime = pct * activeMediaEl.duration;
});

$('player-volume').addEventListener('input', (e) => {
  const v = Number(e.target.value);
  if (activeYtPlayer && typeof activeYtPlayer.setVolume === 'function') {
    activeYtPlayer.setVolume(Math.round(v * 100));
  }
  [audio, getVideoEl(1), getVideoEl(2), getVideoEl('champ')].forEach((el) => {
    if (el) el.volume = v;
  });
});

$('player-toggle-btn').addEventListener('click', () => {
  if (activeYtSide !== null) {
    if (activeYtPlayer && typeof activeYtPlayer.getPlayerState === 'function') {
      if (activeYtPlayer.getPlayerState() === 1) activeYtPlayer.pauseVideo();
      else activeYtPlayer.playVideo();
      updatePlayUI();
    } else {
      stopAudio();
    }
    return;
  }
  if (!activeMediaEl || !activeMediaEl.src) return;
  if (activeMediaEl.paused) activeMediaEl.play().catch(() => {});
  else activeMediaEl.pause();
  updatePlayUI();
});

$('btn-chorus-mode').addEventListener('click', () => {
  state.chorusOnly = !state.chorusOnly;
  const btn = $('btn-chorus-mode');
  btn.classList.toggle('active', state.chorusOnly);
  btn.textContent = state.chorusOnly ? '🎯 Só Refrão' : '🎬 Clipe Completo';
  showToast(state.chorusOnly ? '🎯 Modo Só Refrão ativado (35s)' : '🎬 Modo Clipe Completo ativado');
  if (activeYtPlayer && activeYtSong) {
    startYtPoll(activeYtSong);
  }
});

// ================= SIMULAÇÃO DE CHAT AO VIVO =================
const CHAT_USERS = [
  { name: 'mzrcelo', color: '#38bdf8' },
  { name: 'Kalucas', color: '#f43f5e' },
  { name: 'luck_br', color: '#4ade80' },
  { name: 'Slvdrrr', color: '#a855f7' },
  { name: 'oFubaz', color: '#fbbf24' },
  { name: 'Salahzin', color: '#ec4899' },
  { name: 'jotajogadas', color: '#22d3ee' },
  { name: 'allan_live', color: '#fb923c' },
  { name: 'gabi_sp', color: '#c084fc' },
  { name: 'pedrin011', color: '#34d399' }
];

const CHAT_LINES_1 = ['1111111', '1 fácil demais', '1 sem pensar!', 'A 1 amassa muito 🔥', '1 é hit do ano', 'DIGITA 1 CHAT'];
const CHAT_LINES_2 = ['2222222', '2 com certeza!', 'A 2 é braba demais 🔥', '2 leva fácil', 'voto 2', '2 SEM DÚVIDA'];

function startChatSim(songA, songB) {
  stopChatSim();
  state.pollVotes1 = 5 + Math.floor(Math.random() * 8);
  state.pollVotes2 = 5 + Math.floor(Math.random() * 8);

  $('poll-name-1').textContent = songA.title;
  $('poll-name-2').textContent = songB.title;
  $('live-chat-feed').innerHTML = '';
  updatePollUI();

  // Peso aleatório para deixar cada confronto diferente
  const bias = 0.35 + Math.random() * 0.3;

  state.chatInterval = setInterval(() => {
    const isOne = Math.random() < bias;
    if (isOne) state.pollVotes1++;
    else state.pollVotes2++;
    updatePollUI();

    const user = CHAT_USERS[Math.floor(Math.random() * CHAT_USERS.length)];
    const pool = isOne ? CHAT_LINES_1 : CHAT_LINES_2;
    const text = pool[Math.floor(Math.random() * pool.length)];

    const feed = $('live-chat-feed');
    const div = document.createElement('div');
    div.className = 'chat-msg';
    div.innerHTML = `<span class="chat-user" style="color:${user.color}">${user.name}:</span>${text}`;
    feed.appendChild(div);
    if (feed.children.length > 28) feed.removeChild(feed.firstChild);
    feed.scrollTop = feed.scrollHeight;
  }, 650);
}

function updatePollUI() {
  const total = Math.max(1, state.pollVotes1 + state.pollVotes2);
  const p1 = Math.round((state.pollVotes1 / total) * 100);
  const p2 = 100 - p1;
  $('poll-pct-1').textContent = `${p1}%`;
  $('poll-pct-2').textContent = `${p2}%`;
  $('poll-fill-1').style.width = `${p1}%`;
  $('poll-fill-2').style.width = `${p2}%`;
}

function stopChatSim() {
  if (state.chatInterval) {
    clearInterval(state.chatInterval);
    state.chatInterval = null;
  }
}

// ================= TELA DA CAMPEÃ =================
async function showChampionScreen(champion) {
  showScreen('champion');

  $('champ-title').textContent = champion.title;
  $('champ-artist').textContent = champion.artist;
  $('champ-genre').textContent = champion.genre;

  const [c1, c2] = champion.colors || ['#f59e0b', '#78350f'];
  const img = $('champ-cover-img');
  const fallback = $('champ-cover-fallback');
  const vLabel = $('champ-vinyl-label');

  fallback.style.background = `linear-gradient(135deg, ${c1}, ${c2})`;
  fallback.textContent = champion.title;
  fallback.classList.remove('hidden');
  img.classList.add('hidden');

  const media = await fetchSongMedia(champion);
  if (media?.artwork) {
    img.src = media.artwork;
    img.onload = () => {
      img.classList.remove('hidden');
      fallback.classList.add('hidden');
      vLabel.style.backgroundImage = `url(${media.artwork})`;
    };
  }

  // Pódio (Vice e Semifinalistas)
  const finalMatch = state.rounds[state.rounds.length - 1][0];
  const runnerUp = finalMatch.a.id === champion.id ? finalMatch.b : finalMatch.a;
  $('runnerup-title').textContent = runnerUp.title;
  $('runnerup-artist').textContent = runnerUp.artist;

  const semiRound = state.rounds[state.rounds.length - 2];
  if (semiRound && semiRound.length === 2) {
    const semiLoser1 = semiRound[0].winner.id === semiRound[0].a.id ? semiRound[0].b : semiRound[0].a;
    const semiLoser2 = semiRound[1].winner.id === semiRound[1].a.id ? semiRound[1].b : semiRound[1].a;
    $('semi1-title').textContent = semiLoser1.title;
    $('semi1-artist').textContent = semiLoser1.artist;
    $('semi2-title').textContent = semiLoser2.title;
    $('semi2-artist').textContent = semiLoser2.artist;
  }

  // Caminho da Campeã
  const journeyEl = $('champion-journey');
  journeyEl.innerHTML = '';
  state.rounds.forEach((round) => {
    const m = round.find((x) => x.winner?.id === champion.id);
    if (!m) return;
    const opp = m.a.id === champion.id ? m.b : m.a;
    const item = document.createElement('div');
    item.className = 'journey-item';
    item.innerHTML = `
      <div class="journey-phase">${getPhaseName(round.length)}</div>
      <div class="journey-vs">Venceu <strong>${opp.title}</strong> (${opp.artist})</div>
    `;
    journeyEl.appendChild(item);
  });

  // Botão ouvir campeã
  $('btn-play-champ').onclick = () => togglePlaySong('champ', champion);

  // Copiar pódio
  $('btn-copy-result').onclick = () => {
    const text = `🏆 Copa do Mundo das Músicas 2026\n🥇 Campeã: ${champion.title} — ${champion.artist}\n🥈 Vice: ${runnerUp.title} — ${runnerUp.artist}`;
    navigator.clipboard?.writeText(text).then(() => showToast('📋 Pódio copiado para a área de transferência!'));
  };

  launchConfetti();
}

// ================= CONFETTI =================
function launchConfetti() {
  const canvas = $('confetti-canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ['#fbbf24', '#22d3ee', '#ec4899', '#4ade80', '#ffffff'];
  const pieces = Array.from({ length: 130 }, () => ({
    x: Math.random() * canvas.width,
    y: Math.random() * -canvas.height,
    w: 6 + Math.random() * 6,
    h: 10 + Math.random() * 8,
    color: colors[Math.floor(Math.random() * colors.length)],
    vy: 2.2 + Math.random() * 3.5,
    vx: (Math.random() - 0.5) * 2.2,
    rot: Math.random() * Math.PI * 2,
    vrot: (Math.random() - 0.5) * 0.14
  }));

  let frames = 0;
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    pieces.forEach((p) => {
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    frames++;
    if (frames < 220) requestAnimationFrame(tick);
    else ctx.clearRect(0, 0, canvas.width, canvas.height);
  }
  tick();
}

// ================= MODAL DE CHAVEAMENTO =================
function openBracketModal() {
  const tree = $('bracket-tree');
  tree.innerHTML = '';

  state.rounds.forEach((round, rIdx) => {
    const col = document.createElement('div');
    col.className = 'bracket-col';
    col.innerHTML = `<div class="bracket-col-title">${getPhaseName(round.length)}</div>`;

    round.forEach((m, mIdx) => {
      const box = document.createElement('div');
      box.className = 'bracket-match';
      if (rIdx === state.currentRound && mIdx === state.currentMatch && !m.winner) {
        box.classList.add('current');
      }

      const renderSlot = (song) => {
        if (!song) return `<div class="bracket-slot tbd"><span class="bracket-song-name">A definir...</span></div>`;
        let cls = 'bracket-slot';
        if (m.winner) {
          cls += m.winner.id === song.id ? ' winner' : ' loser';
        }
        return `<div class="${cls}"><span class="bracket-song-name" title="${song.title} - ${song.artist}">${song.title}</span>${m.winner?.id === song.id ? '<span>✓</span>' : ''}</div>`;
      };

      box.innerHTML = renderSlot(m.a) + renderSlot(m.b);
      col.appendChild(box);
    });

    tree.appendChild(col);
  });

  $('bracket-modal').classList.remove('hidden');
}

function closeBracketModal() {
  $('bracket-modal').classList.add('hidden');
}

// ================= EVENT LISTENERS =================
$('vote-btn-1').addEventListener('click', () => vote(1));
$('vote-btn-2').addEventListener('click', () => vote(2));
$('qv-1').addEventListener('click', () => vote(1));
$('qv-2').addEventListener('click', () => vote(2));

$('cover-box-1').addEventListener('click', (e) => {
  if (activeYtSide === 1) return;
  togglePlaySong(1);
});
$('cover-box-2').addEventListener('click', (e) => {
  if (activeYtSide === 2) return;
  togglePlaySong(2);
});
$('yt-back-1').addEventListener('click', () => seekYtRelative(-10));
$('yt-chorus-1').addEventListener('click', () => jumpToChorus(1));
$('yt-fwd-1').addEventListener('click', () => seekYtRelative(10));
$('yt-next-1').addEventListener('click', () => switchYouTubeAlternative(1));
$('yt-stop-1').addEventListener('click', stopAudio);

$('yt-back-2').addEventListener('click', () => seekYtRelative(-10));
$('yt-chorus-2').addEventListener('click', () => jumpToChorus(2));
$('yt-fwd-2').addEventListener('click', () => seekYtRelative(10));
$('yt-next-2').addEventListener('click', () => switchYouTubeAlternative(2));
$('yt-stop-2').addEventListener('click', stopAudio);

$('btn-undo').addEventListener('click', undoLastVote);
$('btn-open-bracket').addEventListener('click', openBracketModal);
$('btn-champ-bracket').addEventListener('click', openBracketModal);
$('btn-close-bracket').addEventListener('click', closeBracketModal);
$('bracket-backdrop').addEventListener('click', closeBracketModal);

$('btn-back-home').addEventListener('click', () => {
  stopAudio();
  stopChatSim();
  showScreen('setup');
});

$('btn-play-again').addEventListener('click', () => {
  stopAudio();
  showScreen('setup');
});

// Atalhos de teclado
document.addEventListener('keydown', (e) => {
  if (!$('bracket-modal').classList.contains('hidden')) {
    if (e.key === 'Escape') closeBracketModal();
    return;
  }
  if (!screens.arena.classList.contains('active')) return;

  if (e.key === '1') vote(1);
  else if (e.key === '2') vote(2);
  else if (e.key.toLowerCase() === 'q') togglePlaySong(1);
  else if (e.key.toLowerCase() === 'e') togglePlaySong(2);
  else if (e.key.toLowerCase() === 'b') openBracketModal();
  else if (e.code === 'Space') {
    e.preventDefault();
    if (activeYtSide !== null && activeYtPlayer && typeof activeYtPlayer.getPlayerState === 'function') {
      if (activeYtPlayer.getPlayerState() === 1) activeYtPlayer.pauseVideo();
      else activeYtPlayer.playVideo();
      updatePlayUI();
    } else if (activeMediaEl && activeMediaEl.src) {
      if (activeMediaEl.paused) activeMediaEl.play().catch(() => {});
      else activeMediaEl.pause();
      updatePlayUI();
    } else {
      togglePlaySong(1);
    }
  }
});

// Inicializar estado de disponibilidade
updateSizeAvailability();
