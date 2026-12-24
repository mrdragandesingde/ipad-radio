let currentAudio = null;
let audioCtx = null;
let analyser = null;
let sourceNodes = {};
let eqFilters = {};
const audios = Array.from(document.querySelectorAll("audio"));

audios.forEach(a => a.volume = 0.1);

// Učitavanje spremljene teme pri pokretanju
window.addEventListener('DOMContentLoaded', () => {
    const savedTheme = localStorage.getItem('vmma_theme');
    if (savedTheme) {
        document.body.classList.remove('theme-green', 'theme-blue', 'theme-black');
        document.body.classList.add(savedTheme);
    }
    initFavoritesUI();
    initEqualizerUI();
    loadLastEqualizerState(); // <-- Učitavanje spremljenih EQ postavki pri pokretanju
    
    // Pamćenje zadnje stanice (već je radilo, ovdje osiguravamo pokretanje)
    const lastStationId = localStorage.getItem('vmma_last_station');
    if (lastStationId) {
        const player = document.getElementById(lastStationId);
        if (player) {
            const container = player.closest('.radio-player-container');
            const stationName = container ? container.getAttribute('data-name') : 'Radio stanica';
            
            showToast(`Zadnja stanica: ${stationName}. Klikni bilo gdje za početak!`, "mute");

            const startOnFirstClick = () => {
                setupAudioVisualizer(player);
                player.play().then(() => {
                    currentAudio = player;
                    if (container) container.classList.add('active-station');
                    setOnAirStatus(true);
                    showToast(`Reprodukcija: ${stationName}`);
                }).catch(err => {
                    console.log("Greška pri reprodukciji:", err);
                });

                window.removeEventListener('click', startOnFirstClick);
                window.removeEventListener('keydown', startOnFirstClick);
            };

            window.addEventListener('click', startOnFirstClick);
            window.addEventListener('keydown', startOnFirstClick);
        }
    }
});

// Praćenje stanja učitavanja (loader spinneri) za svaku stanicu
audios.forEach(player => {
    player.addEventListener('playing', () => {
        const container = player.closest('.radio-player-container');
        if (container) {
            const spinner = container.querySelector('.loading-spinner');
            if (spinner) spinner.style.display = 'none';
        }
    });

    player.addEventListener('waiting', () => {
        const container = player.closest('.radio-player-container');
        if (container) {
            const spinner = container.querySelector('.loading-spinner');
            if (spinner) spinner.style.display = 'inline-block';
        }
    });
});

function togglePlayPause(playerId) {
    const player = document.getElementById(playerId);
    if (!player) return;

    const container = player.closest('.radio-player-container');
    const stationName = container ? container.getAttribute('data-name') : 'Radio stanica';

    if (currentAudio && currentAudio !== player) {
        currentAudio.pause();
        currentAudio.currentTime = 0;
        document.querySelectorAll('.radio-player-container').forEach(c => c.classList.remove('active-station'));
    }

    if (player.paused) {
        setupAudioVisualizer(player);
        player.play().catch(e => {
            console.log("Greška pri reprodukciji:", e);
            showToast("Greška pri pokretanju streama!", "mute");
            const spinner = container.querySelector('.loading-spinner');
            if (spinner) spinner.style.display = 'none';
        });
        currentAudio = player;
        container.classList.add('active-station');
        setOnAirStatus(true);
        showToast(`Reprodukcija: ${stationName}`);
        
        localStorage.setItem('vmma_last_station', playerId);
    } else {
        player.pause();
        currentAudio = null;
        container.classList.remove('active-station');
        setOnAirStatus(false);
        showToast(`Zaustavljeno: ${stationName}`, "mute");
        
        localStorage.removeItem('vmma_last_station');
    }
}

function stopAudio(playerId) {
    const player = document.getElementById(playerId);
    if (!player) return;
    const container = player.closest('.radio-player-container');
    const stationName = container ? container.getAttribute('data-name') : 'Radio stanica';

    player.pause();
    player.currentTime = 0;
    if (currentAudio === player) currentAudio = null;
    container.classList.remove('active-station');
    setOnAirStatus(false);
    showToast(`Zaustavljeno: ${stationName}`, "mute");
    
    const spinner = container.querySelector('.loading-spinner');
    if (spinner) spinner.style.display = 'none';

    localStorage.removeItem('vmma_last_station');
}

function setOnAirStatus(isLive) {
    const indicator = document.getElementById('on-air-indicator');
    if (indicator) {
        if (isLive) indicator.classList.add('live');
        else indicator.classList.remove('live');
    }
}

function setupAudioVisualizer(audioElement) {
    if (!audioCtx) {
        const AudioContext = window.AudioContext || window.webkitAudioContext;
        audioCtx = new AudioContext();
    }
    if (audioCtx.state === 'suspended') {
        audioCtx.resume();
    }
    
    if (!sourceNodes[audioElement.id]) {
        try {
            const srcNode = audioCtx.createMediaElementSource(audioElement);
            
            // Kreiranje EQ filtera (60Hz, 250Hz, 1kHz, 4kHz, 12kHz)
            const bands = [60, 250, 1000, 4000, 12000];
            let lastNode = srcNode;
            
            bands.forEach(freq => {
                const filter = audioCtx.createBiquadFilter();
                filter.type = 'peaking';
                filter.frequency.value = freq;
                filter.gain.value = 0;
                filter.Q.value = 1;
                lastNode.connect(filter);
                lastNode = filter;
                eqFilters[freq] = filter;
            });

            analyser = audioCtx.createAnalyser();
            analyser.fftSize = 256;
            lastNode.connect(analyser);
            analyser.connect(audioCtx.destination);

            sourceNodes[audioElement.id] = srcNode;

            // Odmah primijeni spremljene EQ vrijednosti na novokreirane filtere ako postoje
            loadLastEqualizerState();

        } catch(e) {
            console.log("Audio visualizer / EQ greška:", e);
        }
    }
    visualize();
}

function visualize() {
    const canvas = document.getElementById('audio-visualizer');
    if (!canvas) return;
    const canvasCtx = canvas.getContext('2d');
    
    // Povećanje rezolucije platna za oštriji prikaz na Retina/HiDPI ekranima
    const dpr = window.devicePixelRatio || 1;
    const rect = canvas.getBoundingClientRect();
    if (canvas.width !== rect.width * dpr || canvas.height !== rect.height * dpr) {
        canvas.width = rect.width * dpr;
        canvas.height = rect.height * dpr;
        canvasCtx.scale(dpr, dpr);
    }

    const width = rect.width;
    const height = rect.height;
    
    const bufferLength = 48; // Optimalan broj stupića za čist pro izgled
    const dataArray = new Uint8Array(analyser ? analyser.frequencyBinCount : bufferLength);
    
    // Spremanje vrhova (peak caps) za efekt padanja
    let peaks = new Array(bufferLength).fill(0);

    function draw() {
        requestAnimationFrame(draw);
        if (analyser) analyser.getByteFrequencyData(dataArray);

        // Pozadina s efektom blagog motion blur-a
        canvasCtx.fillStyle = 'rgba(3, 5, 4, 0.35)';
        canvasCtx.fillRect(0, 0, width, height);

        const totalBars = bufferLength;
        const gap = 3;
        const totalGaps = gap * (totalBars - 1);
        const barWidth = (width - 20 - totalGaps) / totalBars;
        let x = 10;

        const primaryColor = getComputedStyle(document.body).getPropertyValue('--primary-color').trim() || '#00ff66';

        for (let i = 0; i < totalBars; i++) {
            // Uzimamo frekvencijski uzorak
            let dataIndex = Math.floor((i / totalBars) * (dataArray.length / 1.5));
            let barHeight = (dataArray[dataIndex] / 255) * (height - 20);

            // Ograničavanje i glumljenje "peak" vrha koji polako pada
            if (barHeight > peaks[i]) {
                peaks[i] = barHeight;
            } else {
                peaks[i] = Math.max(0, peaks[i] - 1.2);
            }

            // Crtanje glavnog stupića s linearnim gradijentom
            let gradient = canvasCtx.createLinearGradient(0, height - 10, 0, 10);
            gradient.addColorStop(0, 'rgba(0, 0, 0, 0.2)');
            gradient.addColorStop(0.3, primaryColor);
            gradient.addColorStop(1, '#ffffff');

            canvasCtx.fillStyle = gradient;
            // Zaobljeniji vrhovi stupića
            if (canvasCtx.roundRect) {
                canvasCtx.beginPath();
                canvasCtx.roundRect(x, (height - 10) - barHeight, barWidth, Math.max(2, barHeight), [3, 3, 0, 0]);
                canvasCtx.fill();
            } else {
                canvasCtx.fillRect(x, (height - 10) - barHeight, barWidth, Math.max(2, barHeight));
            }

            // Crtanje lebdećeg vrha (peak cap)
            let peakY = (height - 10) - peaks[i] - 3;
            canvasCtx.fillStyle = '#ffffff';
            canvasCtx.fillRect(x, Math.max(2, peakY), barWidth, 2);

            x += barWidth + gap;
        }
    }
    draw();
}

function updateClock() {
    const now = new Date();
    const clockEl = document.getElementById('clock');
    if (clockEl) clockEl.textContent = now.toTimeString().split(' ')[0];
}
setInterval(updateClock, 1000);
updateClock();

const globalVolume = document.getElementById("global-volume");
const muteButton = document.getElementById("mute-btn");
let isMuted = false;

if (globalVolume) {
    globalVolume.addEventListener("input", function () {
        const vol = parseFloat(this.value);
        if (!isMuted) {
            audios.forEach(a => a.volume = vol);
        }
    });
}

if (muteButton) {
    muteButton.addEventListener("click", () => {
        isMuted = !isMuted;
        audios.forEach(a => a.muted = isMuted);
        muteButton.textContent = isMuted ? "🔇" : "🔊";
        if (isMuted) {
            showToast("Zvuk je utišan (Mute)", "mute");
        } else {
            showToast("Zvuk je uključen");
        }
    });
}

// UPRAVLJANJE TEMAMA I PAMĆENJE ZADNJE TEME
const themes = ['theme-green', 'theme-blue', 'theme-black'];
const themeNames = { 'theme-green': 'Zelena', 'theme-blue': 'Plava', 'theme-black': 'Crna' };
const themeToggleBtn = document.getElementById('theme-toggle-btn');

if (themeToggleBtn) {
    themeToggleBtn.addEventListener('click', () => {
        let current = themes.find(t => document.body.classList.contains(t)) || 'theme-green';
        let next = themes[(themes.indexOf(current) + 1) % themes.length];
        document.body.classList.remove(...themes);
        document.body.classList.add(next);
        localStorage.setItem('vmma_theme', next);
        showToast(`Tema promijenjena: ${themeNames[next]}`);
    });
}

const refreshBtn = document.getElementById('refresh-btn');
if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
        showToast("Osvježavanje playera...");
        setTimeout(() => location.reload(), 500);
    });
}

let showFavoritesOnly = false;
const filterBtn = document.getElementById('favorites-filter-btn');

function toggleFavorite(stationId, btn) {
    let favs = JSON.parse(localStorage.getItem('vmma_favs') || '[]');
    const idx = favs.indexOf(stationId);
    const container = document.querySelector(`[data-id="${stationId}"]`);
    const stationName = container ? container.getAttribute('data-name') : 'Stanica';

    if (idx > -1) {
        favs.splice(idx, 1);
        btn.textContent = '☆';
        showToast(`Uklonjeno iz favorita: ${stationName}`, "mute");
    } else {
        favs.push(stationId);
        btn.textContent = '⭐';
        showToast(`Dodano u favorite: ${stationName}`);
    }
    localStorage.setItem('vmma_favs', JSON.stringify(favs));
    updateFavCount();
    if (showFavoritesOnly) applyFavoriteFilter();
}

function updateFavCount() {
    let favs = JSON.parse(localStorage.getItem('vmma_favs') || '[]');
    if (filterBtn) filterBtn.textContent = `⭐ Favoriti (${favs.length})`;
}

function applyFavoriteFilter() {
    let favs = JSON.parse(localStorage.getItem('vmma_favs') || '[]');
    document.querySelectorAll('.radio-player-container').forEach(card => {
        const id = card.getAttribute('data-id');
        if (showFavoritesOnly) {
            if (favs.includes(id)) {
                card.classList.remove('hidden');
            } else {
                card.classList.add('hidden');
            }
        } else {
            card.classList.remove('hidden');
        }
    });
}

if (filterBtn) {
    filterBtn.addEventListener('click', () => {
        showFavoritesOnly = !showFavoritesOnly;
        filterBtn.style.borderColor = showFavoritesOnly ? 'var(--primary-color)' : '';
        applyFavoriteFilter();
        showToast(showFavoritesOnly ? "Prikazuju se samo favoriti" : "Prikazuju se sve stanice");
    });
}

function initFavoritesUI() {
    let favs = JSON.parse(localStorage.getItem('vmma_favs') || '[]');
    document.querySelectorAll('.radio-player-container').forEach(card => {
        const id = card.getAttribute('data-id');
        const btn = card.querySelector('.favorite-btn');
        if (favs.includes(id) && btn) {
            btn.textContent = '⭐';
        }
    });
    updateFavCount();
}

// ŽIVA PRETRAGA STANICA
const searchInput = document.getElementById('station-search');
if (searchInput) {
    searchInput.addEventListener('input', (e) => {
        const term = e.target.value.toLowerCase().trim();
        document.querySelectorAll('.radio-player-container').forEach(card => {
            const name = card.getAttribute('data-name').toLowerCase();
            if (name.includes(term)) {
                card.classList.remove('hidden');
            } else {
                card.classList.add('hidden');
            }
        });
    });
}

const stationListToggleBtn = document.getElementById('station-list-toggle');
if (stationListToggleBtn) {
    let isListVisible = true;
    stationListToggleBtn.addEventListener('click', () => {
        isListVisible = !isListVisible;
        document.querySelectorAll('.country-column').forEach(col => {
            col.style.display = isListVisible ? '' : 'none';
        });
        stationListToggleBtn.setAttribute('aria-expanded', isListVisible);
        showToast(isListVisible ? "Lista stanica je prikazana" : "Lista stanica je skrivena");
    });
}

// SKROLANJE MIŠEM BILO GDJE NA GLAVNOM PLAYERU ZA GLASNOĆU
const mainPlayer = document.getElementById("main-player");
if (mainPlayer) {
    mainPlayer.addEventListener("wheel", (e) => {
        e.preventDefault();
        let currentVol = parseFloat(globalVolume.value);
        if (e.deltaY < 0) {
            currentVol = Math.min(1, currentVol + 0.01); // Pojačavanje pri skrolanju gore
        } else {
            currentVol = Math.max(0, currentVol - 0.01); // Smanjivanje pri skrolanju dolje
        }
        globalVolume.value = currentVol;
        if (!isMuted) {
            audios.forEach(a => a.volume = currentVol);
        }
        
        const percent = Math.round(currentVol * 100);
        showToast(`Glasnoća: ${percent}%`);
    }, { passive: false });
}

// EQUALIZER LOGIKA
const eqOpenBtn = document.getElementById('eq-open-btn');
const equalizerOverlay = document.getElementById('equalizer-overlay');
const closeEqualizerBtn = document.getElementById('close-equalizer');
const eqSliders = document.querySelectorAll('.pro-eq-slider');

if (eqOpenBtn && equalizerOverlay) {
    eqOpenBtn.addEventListener('click', () => equalizerOverlay.classList.remove('hidden'));
}
if (closeEqualizerBtn && equalizerOverlay) {
    closeEqualizerBtn.addEventListener('click', () => equalizerOverlay.classList.add('hidden'));
}

const presets = {
    flat: { 60: 0, 250: 0, 1000: 0, 4000: 0, 12000: 0 },
    rock: { 60: 5, 250: 3, 1000: -1, 4000: 4, 12000: 6 },
    pop: { 60: -1, 250: 3, 1000: 4, 4000: 2, 12000: -1 },
    speech: { 60: -10, 250: -4, 1000: 5, 4000: 3, 12000: -5 },
    bassBoost: { 60: 12, 250: 7, 1000: 0, 4000: -2, 12000: -4 }
};

// Funkcije za spremanje i učitavanje zadnjeg stanja equalizera
function saveLastEqualizerState() {
    let currentValues = {};
    eqSliders.forEach(slider => {
        currentValues[slider.getAttribute('data-band')] = parseFloat(slider.value);
    });
    localStorage.setItem('vmma_last_eq', JSON.stringify(currentValues));
}

function loadLastEqualizerState() {
    const savedEq = localStorage.getItem('vmma_last_eq');
    if (savedEq) {
        try {
            const parsedEq = JSON.parse(savedEq);
            eqSliders.forEach(slider => {
                const band = slider.getAttribute('data-band');
                if (parsedEq[band] !== undefined) {
                    slider.value = parsedEq[band];
                    updateSliderAndFilter(slider);
                }
            });
            drawEqCurve();
        } catch(e) {
            console.log("Greška pri učitavanju zadnjeg EQ-a:", e);
        }
    }
}

function applyPresetValues(presetObj) {
    eqSliders.forEach(slider => {
        const band = slider.getAttribute('data-band');
        if (presetObj[band] !== undefined) {
            slider.value = presetObj[band];
            updateSliderAndFilter(slider);
        }
    });
    drawEqCurve();
    saveLastEqualizerState(); // Spremi i nakon primjene preseta
}

function updateSliderAndFilter(slider) {
    const band = slider.getAttribute('data-band');
    const val = parseFloat(slider.value);
    const valSpan = slider.parentElement.querySelector('.eq-val');
    if (valSpan) valSpan.textContent = `${val > 0 ? '+' : ''}${val} dB`;

    if (eqFilters[band]) {
        eqFilters[band].gain.value = val;
    }
}

eqSliders.forEach(slider => {
    slider.addEventListener('input', () => {
        updateSliderAndFilter(slider);
        drawEqCurve();
        saveLastEqualizerState(); // Spremi promjenu pri svakom pomicanju klizača
    });
});

document.querySelectorAll('.eq-preset-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        const presetName = btn.getAttribute('data-preset');
        if (presets[presetName]) {
            applyPresetValues(presets[presetName]);
            showToast(`EQ Preset: ${btn.textContent}`);
        }
    });
});

// Spremanje prilagođenih preseta u localStorage
const saveUserPresetBtn = document.getElementById('save-user-preset-btn');
const userPresetNameInput = document.getElementById('user-preset-name-input');
const userPresetsList = document.getElementById('user-presets-list');

if (saveUserPresetBtn) {
    saveUserPresetBtn.addEventListener('click', () => {
        const name = userPresetNameInput.value.trim();
        if (!name) {
            showToast("Unesi naziv preseta!", "mute");
            return;
        }
        let customPresets = JSON.parse(localStorage.getItem('vmma_custom_eq') || '{}');
        let currentValues = {};
        eqSliders.forEach(slider => {
            currentValues[slider.getAttribute('data-band')] = parseFloat(slider.value);
        });
        customPresets[name] = currentValues;
        localStorage.setItem('vmma_custom_eq', JSON.stringify(customPresets));
        userPresetNameInput.value = '';
        initEqualizerUI();
        showToast(`Spremljen EQ: ${name}`);
    });
}

function initEqualizerUI() {
    if (!userPresetsList) return;
    userPresetsList.innerHTML = '';
    let customPresets = JSON.parse(localStorage.getItem('vmma_custom_eq') || '{}');
    
    Object.keys(customPresets).forEach(name => {
        const btn = document.createElement('button');
        btn.className = 'eq-preset-btn';
        btn.textContent = name;
        btn.addEventListener('click', () => {
            applyPresetValues(customPresets[name]);
            showToast(`Učitan EQ: ${name}`);
        });
        userPresetsList.appendChild(btn);
    });
}

function drawEqCurve() {
    const canvas = document.getElementById('eq-curve-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = getComputedStyle(document.body).getPropertyValue('--primary-color').trim() || '#00ff66';
    ctx.lineWidth = 2;
    ctx.beginPath();

    const points = [];
    eqSliders.forEach((slider, index) => {
        const val = parseFloat(slider.value);
        // Mapiranje -20 do +20 dB na visinu canvasa
        const x = (index / (eqSliders.length - 1)) * canvas.width;
        const y = canvas.height / 2 - (val / 20) * (canvas.height / 2 - 10);
        points.push({ x, y });
    });

    if (points.length > 0) {
        ctx.moveTo(points[0].x, points[0].y);
        for (let i = 0; i < points.length - 1; i++) {
            let xc = (points[i].x + points[i + 1].x) / 2;
            let yc = (points[i].y + points[i + 1].y) / 2;
            ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
        }
        ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);
        ctx.stroke();
    }
}
drawEqCurve();

function showToast(message, type = '') {
    const container = document.getElementById('toast-box');
    if (!container) return;

    container.innerHTML = '';

    const toast = document.createElement('div');
    toast.className = `toast-notification ${type}`;
    toast.textContent = message;

    container.appendChild(toast);

    requestAnimationFrame(() => {
        toast.classList.add('show');
    });

    setTimeout(() => {
        toast.classList.remove('show');
        setTimeout(() => {
            toast.remove();
        }, 250);
    }, 2000);
}