/* ============================================================
   Silver Player — UI Controller (v1.0)
   يستخدم SilverAudioEngine من audio-engine.js
   ============================================================ */

(function () {
    'use strict';
    // ============ إضافة نظام اللغات ============
    window.setLanguage = function(lang) {
        localStorage.setItem('silver_player_lang', lang);
        
        document.documentElement.dir = (lang === 'ar') ? 'rtl' : 'ltr';
        document.documentElement.lang = lang;

        document.querySelectorAll('[data-i18n]').forEach(element => {
            const key = element.getAttribute('data-i18n');
            if (typeof translations !== 'undefined' && translations[lang] && translations[lang][key]) {
                // الحفاظ على الأيقونات: نغير النص فقط
                if (element.children.length > 0) {
                    for (let i = element.childNodes.length - 1; i >= 0; i--) {
                        if (element.childNodes[i].nodeType === Node.TEXT_NODE && element.childNodes[i].textContent.trim() !== '') {
                            element.childNodes[i].textContent = ' ' + translations[lang][key];
                            break;
                        }
                    }
                } else {
                    element.textContent = translations[lang][key];
                }
            }
        });

        const overlay = document.getElementById('langOverlay');
        if (overlay) overlay.classList.add('hidden');
        
        if (typeof lucide !== 'undefined') lucide.createIcons();
    };
    // =========================================

    if (typeof SilverAudioEngine === 'undefined') {
        console.error('SilverAudioEngine مش محمّل. تأكد من ترتيب الملفات في HTML.');
        return;
    }

    // ============ (1) الحالة العامة ============
    const audio = new Audio();
    const engine = new SilverAudioEngine();

    let songs = [];
    let currentIndex = 0;
    let isPlaying = false;
    let isRepeating = false;
    let isShuffling = false;
    let isCameraRotating = false;
    let rotationAngle = 0;
    let cameraId = null;
    let palaceEnabled = false;
    let powerSave = false;

    let visualizerBars = [];
    let visualizerAnimId = null;
    let spectrumAnimId = null;
    let waveDrawAnimationId = null;
    let waveformLoopActive = false;
    let waveformData = null;

    let autoResumeEnabled = true;
    let userPaused = false;
    let resumeTimeout = null;
    let resumeAttempts = 0;
    const MAX_RESUME_ATTEMPTS = 3;
    const RESUME_INTERVAL = 10000;

    // Lyrics state
    const songLyricsMap = new Map();
    let allObjectURLs = [];
    let srtCues = [];
    let wordTimeline = [];
    let rawLyricsContent = null;
    let rawLyricsFileName = null;
    let currentMode = 'word';
    let lastStageIndex = -1;
    let stageTransitionTimeout = null;
    let _lastWordIdx = -1;
    let _lastCueIdx = -1;

    // EQ canvas state
    let eqCanvas = null;
    let eqCtx = null;
    let eqPoints = [];
    let activeEqIndex = -1;

    // ============ (2) دوال مساعدة ============
    const $ = (id) => document.getElementById(id);

    function formatTime(sec) {
        if (isNaN(sec)) return '0:00';
        const m = Math.floor(sec / 60);
        const s = Math.floor(sec % 60);
        return m + ':' + (s < 10 ? '0' : '') + s;
    }

    function showToast(msg) {
        const existing = document.querySelector('.toast');
        if (existing) existing.remove();
        const toast = document.createElement('div');
        toast.className = 'toast';
        toast.textContent = msg;
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), 2500);
    }

    let _saveTimer = null;
    function scheduleSave() {
        if (_saveTimer) clearTimeout(_saveTimer);
        _saveTimer = setTimeout(saveSettings, 300);
    }

    // ============ (3) عناصر DOM ============
    const playPauseBtn        = $('playPauseBtn');
    const prevBtn             = $('prevBtn');
    const nextBtn             = $('nextBtn');
    const repeatBtn           = $('repeatBtn');
    const shuffleBtn          = $('shuffleBtn');
    const currentTimeSpan     = $('currentTime');
    const durationSpan        = $('duration');
    const volumeSlider        = $('volumeSlider');
    const volumeProgress      = $('volumeProgress');
    const fileInput           = $('fileInput');
    const playlistDiv         = $('playlist');
    const songTitleSpan       = $('songTitle');
    const songArtistSpan      = $('songArtist');
    const albumImage          = $('albumImage');
    const albumContainer      = $('albumArtContainer');
    const loadingOverlay      = $('loadingOverlay');
    const lyricsWordDiv       = $('lyricsWord');
    const stageContainer      = $('stageContainer');
    const prevWordDiv         = $('prevWord');
    const currentWordDiv      = $('currentWord');
    const nextWordDiv         = $('nextWord');
    const srtInput            = $('srtInput');
    const clearSrtBtn         = $('clearSrtBtn');
    const toggleModeBtn       = $('toggleModeBtn');
    const srtStatusMsg        = $('srtStatusMsg');
    const waveformCanvas      = $('waveformCanvas');
    const waveformContainer   = $('waveformContainer');
    const waveformClickTarget = $('waveformClickTarget');
    const visualizerDiv       = $('visualizer');
    const spectrumCanvas      = $('spectrumCanvas');
    const spectrumCtx         = spectrumCanvas ? spectrumCanvas.getContext('2d') : null;
    const advancedSection     = $('advancedSection');
    const advancedToggleChip  = $('advancedToggleChip');
    const palaceControls      = $('palaceEffectControls');
    const playerSection       = $('playerSection');
    const dropOverlay         = $('dropOverlay');
    const burgerMenuBtn       = $('burgerMenuBtn');
    const burgerDropdown      = $('burgerDropdown');
    const playlistCountSpan   = $('playlistCount');
    const musicPlayerContainer= $('musicPlayerContainer');
    const eqTooltip           = $('eqTooltip');
    const resetEqBtn          = $('resetEqBtn');

    const waveformCtx = waveformCanvas.getContext('2d');
    let advancedPanelVisible = true;

    // ============ (4) Media Session ============
    function initMediaSessionHandlers() {
        if (!('mediaSession' in navigator)) return;
        const safeSet = (action, handler) => {
            try { navigator.mediaSession.setActionHandler(action, handler); } catch (_) {}
        };
        safeSet('play', () => { if (!isPlaying) playPauseBtn.click(); });
        safeSet('pause', () => { if (isPlaying) playPauseBtn.click(); });
        safeSet('previoustrack', () => prevBtn.click());
        safeSet('nexttrack', () => nextBtn.click());
        safeSet('seekbackward', () => { audio.currentTime = Math.max(0, audio.currentTime - 10); });
        safeSet('seekforward', () => { audio.currentTime = Math.min(audio.duration || 0, audio.currentTime + 10); });
    }

    function updateMediaSession() {
        if (!('mediaSession' in navigator)) return;
        const song = songs[currentIndex];
        if (!song) { navigator.mediaSession.metadata = null; return; }
        try {
            navigator.mediaSession.metadata = new MediaMetadata({
                title: song.title || 'أغنية غير معروفة',
                artist: song.artist || 'فنان فضي',
                album: 'المشغل الفضي',
                artwork: song.cover ? [{ src: song.cover, sizes: '200x200', type: 'image/png' }] : []
            });
        } catch (_) {}
    }

    // ============ (5) الموجة الصوتية ============
    function resizeWaveformCanvas() {
        const rect = waveformContainer.getBoundingClientRect();
        const dpr = window.devicePixelRatio || 1;
        waveformCanvas.width = rect.width * dpr;
        waveformCanvas.height = rect.height * dpr;
        waveformCtx.setTransform(1, 0, 0, 1, 0, 0);
        waveformCtx.scale(dpr, dpr);
        if (waveformData) drawWaveform();
    }

    window.addEventListener('resize', () => {
        resizeWaveformCanvas();
        if (waveformData) drawWaveform();
    });
    setTimeout(resizeWaveformCanvas, 100);

    function drawWaveform(currentTime = audio.currentTime || 0, duration = audio.duration || 1) {
        if (!waveformData || !waveformCtx) return;
        const dpr = window.devicePixelRatio || 1;
        const w = waveformCanvas.width / dpr;
        const h = waveformCanvas.height / dpr;
        waveformCtx.clearRect(0, 0, w, h);
        waveformCtx.fillStyle = '#0A0A0D';
        waveformCtx.fillRect(0, 0, w, h);

        const barWidth = w / waveformData.length;
        const centerY = h / 2;
        const progressX = (currentTime / duration) * w;

        for (let i = 0; i < waveformData.length; i++) {
            const x = i * barWidth;
            const peak = waveformData[i];
            const barHeight = peak * (0.8 * h);
            waveformCtx.fillStyle = x < progressX
                ? 'rgba(210,210,240,1)'
                : 'rgba(180,180,210,0.7)';
            waveformCtx.fillRect(x, centerY - barHeight / 2, barWidth - 1, barHeight);
        }
        waveformCtx.beginPath();
        waveformCtx.strokeStyle = '#FFFFFF';
        waveformCtx.lineWidth = 2;
        waveformCtx.moveTo(progressX, 0);
        waveformCtx.lineTo(progressX, h);
        waveformCtx.stroke();
    }

    function startWaveformProgress() {
        if (waveformLoopActive) return;
        waveformLoopActive = true;
        function loop() {
            if (!waveformLoopActive) return;
            if (!audio.paused && waveformData && audio.duration) {
                drawWaveform(audio.currentTime, audio.duration);
            }
            waveDrawAnimationId = requestAnimationFrame(loop);
        }
        loop();
    }

    function stopWaveformProgress() {
        waveformLoopActive = false;
        if (waveDrawAnimationId) {
            cancelAnimationFrame(waveDrawAnimationId);
            waveDrawAnimationId = null;
        }
    }

    // ============ (6) الاستئناف التلقائي ============
    function startAutoResume() {
        if (!autoResumeEnabled || !isPlaying || songs.length === 0) return;
        stopAutoResume();
        resumeAttempts = 0;
        attemptResume();
    }

    function attemptResume() {
        if (resumeAttempts >= MAX_RESUME_ATTEMPTS) { stopAutoResume(); return; }
        resumeAttempts++;
        resumeTimeout = setTimeout(async () => {
            if (!userPaused && autoResumeEnabled && songs.length && audio.paused) {
                try {
                    await audio.play();
                    isPlaying = true;
                    playPauseBtn.innerHTML = '<i data-lucide="pause"></i>';
                    if (typeof lucide !== 'undefined') lucide.createIcons();
                    startAlbumRotation();
                    enableSlow3D(true);
                    startVisualizerLoop();
                    startSpectrumLoop();
                    startWaveformProgress();
                    updateMediaSession();
                    stopAutoResume();
                    showToast('تم استئناف الموسيقى تلقائياً');
                } catch (_) {
                    attemptResume();
                }
            } else {
                stopAutoResume();
            }
        }, RESUME_INTERVAL);
    }

    function stopAutoResume() {
        if (resumeTimeout) { clearTimeout(resumeTimeout); resumeTimeout = null; }
        resumeAttempts = 0;
    }

    // ============ (7) السحب على الموجة ============
    function handleWaveformSeek(clientX) {
        if (audio.duration && waveformData) {
            const rect = waveformContainer.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
            audio.currentTime = ratio * audio.duration;
            resetLyricsCache();
            updateLyricsByTime(audio.currentTime);
        }
    }

    waveformClickTarget.addEventListener('click', e => handleWaveformSeek(e.clientX));

    waveformClickTarget.addEventListener('mousedown', e => {
        if (!audio.duration || !waveformData) return;
        const rect = waveformContainer.getBoundingClientRect();
        const onMove = ev => {
            const ratio = Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width));
            audio.currentTime = ratio * audio.duration;
            resetLyricsCache();
            updateLyricsByTime(audio.currentTime);
        };
        const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
        handleWaveformSeek(e.clientX);
    });

    waveformClickTarget.addEventListener('touchstart', e => {
        if (!audio.duration || !waveformData) return;
        const rect = waveformContainer.getBoundingClientRect();
        const onMove = ev => {
            const ratio = Math.min(1, Math.max(0, (ev.touches[0].clientX - rect.left) / rect.width));
            audio.currentTime = ratio * audio.duration;
            resetLyricsCache();
            updateLyricsByTime(audio.currentTime);
        };
        const onEnd = () => {
            document.removeEventListener('touchmove', onMove);
            document.removeEventListener('touchend', onEnd);
        };
        document.addEventListener('touchmove', onMove, { passive: true });
        document.addEventListener('touchend', onEnd);
        handleWaveformSeek(e.touches[0].clientX);
    }, { passive: true });

    // ============ (8) إيماءات اللمس ============
    let touchStartX = 0, touchStartY = 0, touchHandled = false;

    musicPlayerContainer.addEventListener('touchstart', e => {
        if (e.target.closest('.playlist-item, button, input, label, .waveform-click-target, .volume-slider, canvas')) {
            touchHandled = true;
            return;
        }
        touchStartX = e.touches[0].clientX;
        touchStartY = e.touches[0].clientY;
        touchHandled = false;
    }, { passive: true });

    musicPlayerContainer.addEventListener('touchmove', e => {
        if (touchHandled) return;
        if (Math.abs(e.touches[0].clientY - touchStartY) >= 30) return;
        const diffX = e.touches[0].clientX - touchStartX;
        if (Math.abs(diffX) > 60) {
            touchHandled = true;
            if (diffX < -40) { playNext(); showToast('الأغنية التالية'); }
            else { playPrev(); showToast('الأغنية السابقة'); }
        }
    }, { passive: true });

    musicPlayerContainer.addEventListener('touchend', () => { touchHandled = false; });

    // ============ (9) نظام الكلمات ============
    function resetLyricsCache() {
        _lastWordIdx = -1;
        _lastCueIdx = -1;
        lastStageIndex = -1;
    }

    function updateLyricsByTime(currentTime) {
        if (currentMode === 'word') {
            if (!wordTimeline.length) {
                if (lyricsWordDiv.textContent !== 'ارفع SRT/LRC')
                    lyricsWordDiv.textContent = 'ارفع SRT/LRC';
                return;
            }
            while (_lastWordIdx + 1 < wordTimeline.length && wordTimeline[_lastWordIdx + 1].time <= currentTime) _lastWordIdx++;
            while (_lastWordIdx >= 0 && wordTimeline[_lastWordIdx].time > currentTime) _lastWordIdx--;
            const foundWord = _lastWordIdx >= 0 ? wordTimeline[_lastWordIdx].word : null;
            const newText = foundWord || 'استعد';
            if (lyricsWordDiv.textContent !== newText) lyricsWordDiv.textContent = newText;
        } else if (currentMode === 'sentence') {
            if (!srtCues.length) {
                if (lyricsWordDiv.textContent !== 'ارفع SRT/LRC') lyricsWordDiv.textContent = 'ارفع SRT/LRC';
                return;
            }
            while (_lastCueIdx + 1 < srtCues.length && srtCues[_lastCueIdx + 1].start <= currentTime) _lastCueIdx++;
            while (_lastCueIdx >= 0 && srtCues[_lastCueIdx].start > currentTime) _lastCueIdx--;
            let foundCue = null;
            if (_lastCueIdx >= 0) {
                const c = srtCues[_lastCueIdx];
                if (currentTime >= c.start && currentTime <= c.end) foundCue = c;
            }
            let newText = 'يترقب';
            if (foundCue) {
                newText = foundCue.text.length > 85 ? foundCue.text.substring(0, 85) + '...' : foundCue.text;
            }
            if (lyricsWordDiv.textContent !== newText) lyricsWordDiv.textContent = newText;
        } else if (currentMode === 'stage') {
            if (!wordTimeline.length) {
                prevWordDiv.textContent = '';
                currentWordDiv.textContent = 'ارفع SRT/LRC';
                nextWordDiv.textContent = '';
                return;
            }
            while (_lastWordIdx + 1 < wordTimeline.length && wordTimeline[_lastWordIdx + 1].time <= currentTime) _lastWordIdx++;
            while (_lastWordIdx >= 0 && wordTimeline[_lastWordIdx].time > currentTime) _lastWordIdx--;
            if (_lastWordIdx !== lastStageIndex) {
                updateStageWords(_lastWordIdx);
                lastStageIndex = _lastWordIdx;
            }
        }
    }

    function updateStageWords(index) {
        prevWordDiv.classList.remove('prev-exit');
        currentWordDiv.classList.remove('current-enter');
        nextWordDiv.classList.remove('next-enter');
        void prevWordDiv.offsetWidth;

        const prev = index > 0 ? wordTimeline[index - 1].word : '';
        const curr = (index >= 0 && index < wordTimeline.length) ? wordTimeline[index].word : '';
        const next = (index >= 0 && index < wordTimeline.length - 1) ? wordTimeline[index + 1].word : '';

        if (lastStageIndex === -1) {
            prevWordDiv.textContent = prev;
            currentWordDiv.textContent = curr;
            nextWordDiv.textContent = next;
            prevWordDiv.style.opacity = prev ? '0.45' : '0';
            currentWordDiv.style.opacity = '1';
            nextWordDiv.style.opacity = next ? '0.45' : '0';
            return;
        }
        prevWordDiv.textContent = prev;
        if (prev) prevWordDiv.classList.add('prev-exit');
        else prevWordDiv.style.opacity = '0';
        currentWordDiv.textContent = curr;
        currentWordDiv.classList.add('current-enter');
        nextWordDiv.textContent = next;
        if (next) nextWordDiv.classList.add('next-enter');
        else nextWordDiv.style.opacity = '0';

        if (stageTransitionTimeout) clearTimeout(stageTransitionTimeout);
        stageTransitionTimeout = setTimeout(() => {
            prevWordDiv.classList.remove('prev-exit');
            currentWordDiv.classList.remove('current-enter');
            nextWordDiv.classList.remove('next-enter');
            prevWordDiv.style.opacity = prev ? '0.45' : '0';
            currentWordDiv.style.opacity = '1';
            nextWordDiv.style.opacity = next ? '0.45' : '0';
        }, 500);
    }

    function enableSlow3D(enable) {
        lyricsWordDiv.classList.toggle('rotate-3d-active', enable);
    }

    function switchUIMode() {
        if (currentMode === 'stage') {
            lyricsWordDiv.style.visibility = 'hidden';
            lyricsWordDiv.style.position = 'absolute';
            stageContainer.style.visibility = 'visible';
            stageContainer.style.position = 'relative';
            [prevWordDiv, currentWordDiv, nextWordDiv].forEach(el =>
                el.classList.remove('prev-exit', 'current-enter', 'next-enter'));
        } else {
            lyricsWordDiv.style.visibility = 'visible';
            lyricsWordDiv.style.position = 'relative';
            stageContainer.style.visibility = 'hidden';
            stageContainer.style.position = 'absolute';
        }
    }

    function toggleMode() {
        if (currentMode === 'word') { currentMode = 'sentence'; toggleModeBtn.textContent = 'وضع: جملة'; }
        else if (currentMode === 'sentence') { currentMode = 'stage'; toggleModeBtn.textContent = 'وضع: مسرح'; }
        else { currentMode = 'word'; toggleModeBtn.textContent = 'وضع: كلمة'; }
        resetLyricsCache();
        switchUIMode();
        enableSlow3D(isPlaying);
        if (!isNaN(audio.currentTime)) updateLyricsByTime(audio.currentTime);
    }

    function clearSRT() {
        const songId = getCurrentSongId();
        if (songId) songLyricsMap.delete(songId);
        srtCues = [];
        wordTimeline = [];
        rawLyricsContent = null;
        rawLyricsFileName = null;
        srtInput.value = '';
        srtStatusMsg.textContent = 'تم مسح الترجمة - ارفع SRT أو LRC جديد';
        resetLyricsCache();
        if (currentMode === 'stage') {
            prevWordDiv.textContent = '';
            currentWordDiv.textContent = 'تم المسح';
            nextWordDiv.textContent = '';
        } else {
            lyricsWordDiv.textContent = 'تم المسح';
        }
    }

    function processLyricsFile(content, fileName) {
        const songId = getCurrentSongId();
        const duration = (audio.duration && isFinite(audio.duration) && audio.duration > 0) ? audio.duration : 300;
        const result = loadLyricsData(content, fileName, duration);

        if (result && songId) {
            songLyricsMap.set(songId, { cues: result.cues, words: result.words, content, fileName });
            srtCues = result.cues;
            wordTimeline = result.words;
            rawLyricsContent = content;
            rawLyricsFileName = fileName;
            srtStatusMsg.textContent = 'تم تحميل ' + result.cues.length + ' مقطع (' + result.words.length + ' كلمة) - ' + fileName;
            resetLyricsCache();
            if (!isNaN(audio.currentTime)) updateLyricsByTime(audio.currentTime);
        } else if (!songId) {
            srtStatusMsg.textContent = 'أضف أغنية أولاً قبل رفع الترجمة';
        } else {
            srtStatusMsg.textContent = 'خطأ في تنسيق الملف';
        }
    }

    // ==== دوال تحليل SRT/LRC ====
    function parseTime(str) {
        if (typeof str !== 'string') return NaN;
        const t = str.trim().replace(',', '.').split(':');
        let val;
        if (t.length === 3) val = 3600 * parseFloat(t[0]) + 60 * parseFloat(t[1]) + parseFloat(t[2]);
        else if (t.length === 2) val = 60 * parseFloat(t[0]) + parseFloat(t[1]);
        else val = parseFloat(t[0]);
        return isNaN(val) ? NaN : val;
    }

    function parseLRC(content) {
        const lines = content.split(/\r?\n/);
        const entries = [];
        const regex = /\[(\d{2}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
        for (const line of lines) {
            regex.lastIndex = 0;
            let match;
            const times = [];
            while ((match = regex.exec(line)) !== null) {
                const minutes = parseInt(match[1], 10);
                const seconds = parseInt(match[2], 10);
                let frac = 0;
                if (match[3]) frac = parseInt(match[3], 10) / Math.pow(10, match[3].length);
                times.push(60 * minutes + seconds + frac);
            }
            const text = line.replace(/\[\d{2}:\d{2}(?:[.:]\d{1,3})?\]/g, '').trim();
            if (times.length > 0 && text !== '') {
                for (const t of times) entries.push({ time: t, text });
            }
        }
        return entries.sort((a, b) => a.time - b.time);
    }

    function convertLRCtoSRTlike(lrcEntries, fallbackDuration) {
        const cues = [];
        for (let i = 0; i < lrcEntries.length; i++) {
            const start = lrcEntries[i].time;
            let end = (i + 1 < lrcEntries.length) ? lrcEntries[i + 1].time : start + fallbackDuration;
            if (end - start > 15) end = start + 5;
            cues.push({ start, end, text: lrcEntries[i].text });
        }
        return cues;
    }

    function loadLyricsData(content, fileName, audioDuration) {
        const nameLower = fileName.toLowerCase();
        const fallbackDuration = (audioDuration && isFinite(audioDuration) && audioDuration > 0) ? audioDuration : 300;

        if (nameLower.endsWith('.lrc') || nameLower.endsWith('.txt')) {
            const lrcEntries = parseLRC(content);
            if (lrcEntries.length === 0) return false;
            const cues = convertLRCtoSRTlike(lrcEntries, fallbackDuration);
            return { cues, words: parseSRTtoWords(cues), content, fileName };
        }

        const blocks = content.split(/\r?\n\r?\n/);
        const cues = [];
        for (const block of blocks) {
            const lines = block.split(/\r?\n/);
            if (lines.length < 2) continue;
            const timingLine = lines[1];
            if (!timingLine.includes('-->')) continue;
            const parts = timingLine.split('-->');
            if (parts.length !== 2) continue;
            const start = parseTime(parts[0]);
            const end = parseTime(parts[1]);
            if (isNaN(start) || isNaN(end)) continue;
            const text = lines.slice(2).join(' ').replace(/<[^>]*>/g, '').trim();
            if (text) cues.push({ start, end, text });
        }
        if (cues.length === 0) return false;
        return { cues, words: parseSRTtoWords(cues), content, fileName };
    }

    function parseSRTtoWords(cues) {
        const words = [];
        for (const cue of cues) {
            const tokens = cue.text.split(/\s+/);
            if (tokens.length === 0) continue;
            const durPerWord = (cue.end - cue.start) / tokens.length;
            for (let i = 0; i < tokens.length; i++) {
                const word = tokens[i].replace(/[،,.;؟!]/g, '');
                if (word.length > 0) words.push({ time: cue.start + i * durPerWord, word });
            }
        }
        return words.sort((a, b) => a.time - b.time);
    }

    function getCurrentSongId() { return songs[currentIndex]?.src || null; }

    function loadLyricsForCurrentSong() {
        const songId = getCurrentSongId();
        if (songId && songLyricsMap.has(songId)) {
            const saved = songLyricsMap.get(songId);
            srtCues = saved.cues;
            wordTimeline = saved.words;
            rawLyricsContent = saved.content;
            rawLyricsFileName = saved.fileName;
            srtStatusMsg.textContent = 'ترجمة محفوظة: ' + saved.cues.length + ' مقطع (' + saved.words.length + ' كلمة) - ' + saved.fileName;
        } else {
            srtCues = [];
            wordTimeline = [];
            rawLyricsContent = null;
            rawLyricsFileName = null;
            srtStatusMsg.textContent = 'لا توجد ترجمة لهذه الأغنية.';
        }
        resetLyricsCache();
        updateLyricsByTime(audio.currentTime || 0);
        switchUIMode();
    }

    srtInput.addEventListener('change', e => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = ev => processLyricsFile(ev.target.result, file.name);
        reader.readAsText(file, 'UTF-8');
    });
    clearSrtBtn.addEventListener('click', clearSRT);
    toggleModeBtn.addEventListener('click', toggleMode);

    // ============ (10) قائمة التشغيل ============
    function getAudioDuration(file) {
        return new Promise(resolve => {
            const tempAudio = new Audio();
            const url = URL.createObjectURL(file);
            tempAudio.src = url;
            const cleanup = () => URL.revokeObjectURL(url);
            tempAudio.addEventListener('loadedmetadata', () => {
                const dur = tempAudio.duration;
                cleanup();
                resolve(isFinite(dur) && dur > 0 ? dur : 0);
            });
            tempAudio.addEventListener('error', () => { cleanup(); resolve(0); });
        });
    }

    function updatePlaylistCount() {
        playlistCountSpan.textContent = songs.length;
    }

    function renderPlaylistItem(index) {
        const song = songs[index];
        const div = document.createElement('div');
        div.className = 'playlist-item';
        div.draggable = true;
        div.dataset.index = index;

        const handle = document.createElement('span');
        handle.className = 'drag-handle';
        handle.title = 'اسحب لإعادة الترتيب';
        handle.textContent = '⋮⋮';

        const idxSpan = document.createElement('span');
        idxSpan.className = 'song-index';
        idxSpan.textContent = index + 1;

        const nameSpan = document.createElement('span');
        nameSpan.className = 'song-name';
        nameSpan.title = song.title;
        nameSpan.textContent = song.title;

        const durSpan = document.createElement('span');
        durSpan.className = 'song-duration';
        durSpan.textContent = song.duration > 0 ? formatTime(song.duration) : '--:--';

        const delBtn = document.createElement('button');
        delBtn.className = 'delete-song-btn';
        delBtn.title = 'حذف الأغنية';
        delBtn.dataset.index = index;
        delBtn.textContent = '×';

        div.append(handle, idxSpan, nameSpan, durSpan, delBtn);
        if (index === currentIndex) div.classList.add('active');

        div.addEventListener('click', e => {
            if (!e.target.closest('.delete-song-btn') && !e.target.closest('.drag-handle')) {
                currentIndex = index;
                loadSong(currentIndex);
                if (isPlaying) audio.play().catch(() => {});
                updatePlaylistActive();
            }
        });
        delBtn.addEventListener('click', e => { e.stopPropagation(); deleteSong(index); });

        div.addEventListener('dragstart', e => {
            e.dataTransfer.setData('text/plain', index.toString());
            div.classList.add('dragging');
        });
        div.addEventListener('dragend', () => div.classList.remove('dragging'));
        div.addEventListener('dragover', e => { e.preventDefault(); div.classList.add('drag-over'); });
        div.addEventListener('dragleave', () => div.classList.remove('drag-over'));
        div.addEventListener('drop', e => {
            e.preventDefault();
            div.classList.remove('drag-over');
            const from = parseInt(e.dataTransfer.getData('text/plain'), 10);
            const to = parseInt(div.dataset.index, 10);
            if (!isNaN(from) && !isNaN(to) && from !== to) moveSong(from, to);
        });

        let tStartY = 0;
        handle.addEventListener('touchstart', e => {
            tStartY = e.touches[0].clientY;
            div.style.transition = 'none';
        }, { passive: true });
        handle.addEventListener('touchmove', e => {
            const diff = e.touches[0].clientY - tStartY;
            div.style.transform = 'translateY(' + diff + 'px)';
            div.style.zIndex = '10';
            div.style.opacity = '0.8';
            const items = [...playlistDiv.querySelectorAll('.playlist-item')];
            items.forEach(it => it.classList.remove('drag-over'));
            const target = items.find(it => {
                const r = it.getBoundingClientRect();
                return e.touches[0].clientY >= r.top && e.touches[0].clientY <= r.bottom && it !== div;
            });
            if (target) target.classList.add('drag-over');
        }, { passive: true });
        handle.addEventListener('touchend', e => {
            div.style.transition = 'all 0.2s';
            div.style.transform = '';
            div.style.zIndex = '';
            div.style.opacity = '';
            const items = [...playlistDiv.querySelectorAll('.playlist-item')];
            items.forEach(it => it.classList.remove('drag-over'));
            const target = items.find(it => {
                const r = it.getBoundingClientRect();
                return e.changedTouches[0].clientY >= r.top && e.changedTouches[0].clientY <= r.bottom && it !== div;
            });
            if (target) {
                const from = parseInt(div.dataset.index, 10);
                const to = parseInt(target.dataset.index, 10);
                if (!isNaN(from) && !isNaN(to) && from !== to) moveSong(from, to);
            }
        });
        return div;
    }

    function refreshPlaylist() {
        playlistDiv.innerHTML = '';
        if (songs.length === 0) {
            const empty = document.createElement('div');
            empty.className = 'playlist-empty';
            empty.textContent = 'لا توجد أغانٍ - أضف ملفات موسيقية';
            playlistDiv.appendChild(empty);
        } else {
            const frag = document.createDocumentFragment();
            songs.forEach((_, i) => frag.appendChild(renderPlaylistItem(i)));
            playlistDiv.appendChild(frag);
        }
        updatePlaylistCount();
    }

    function updatePlaylistActive() {
        const items = playlistDiv.querySelectorAll('.playlist-item');
        items.forEach((item, i) => item.classList.toggle('active', i === currentIndex));
    }

    function deleteSong(index) {
        if (index < 0 || index >= songs.length) return;
        const song = songs[index];
        const currentSrc = songs[currentIndex]?.src;
        if (song.src && song.src !== currentSrc && allObjectURLs.includes(song.src)) {
            URL.revokeObjectURL(song.src);
            allObjectURLs = allObjectURLs.filter(u => u !== song.src);
        }
        if (song.src) { songLyricsMap.delete(song.src); }

        songs.splice(index, 1);

        if (songs.length === 0) {
            currentIndex = 0;
            audio.src = '';
            songTitleSpan.textContent = 'أضف موسيقى';
            songArtistSpan.textContent = 'فنان فضي';
            albumImage.src = 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'200\' viewBox=\'0 0 200 200\'%3E%3Crect width=\'200\' height=\'200\' fill=\'%232A2A38\'/%3E%3C/svg%3E';
            waveformData = null;
            drawWaveform(0, 1);
            srtCues = [];
            wordTimeline = [];
            resetLyricsCache();
            updateMediaSession();
        } else {
            if (index < currentIndex) currentIndex--;
            if (currentIndex >= songs.length) currentIndex = songs.length - 1;
            loadSong(currentIndex);
            if (isPlaying) audio.play().catch(() => {});
        }
        refreshPlaylist();
        updatePlaylistActive();
        showToast('تم حذف الأغنية');
    }

    function moveSong(from, to) {
        if (from === to) return;
        const item = songs.splice(from, 1)[0];
        songs.splice(to, 0, item);
        if (currentIndex === from) currentIndex = to;
        else if (from < currentIndex && to >= currentIndex) currentIndex--;
        else if (from > currentIndex && to <= currentIndex) currentIndex++;
        refreshPlaylist();
        updatePlaylistActive();
    }

    function clearAllPlaylist() {
        if (songs.length === 0) return;
        if (!confirm('هل أنت متأكد من مسح قائمة التشغيل بالكامل؟')) return;

        const currentSrc = songs[currentIndex]?.src;
        for (const song of songs) {
            if (song.src && song.src !== currentSrc && allObjectURLs.includes(song.src)) {
                URL.revokeObjectURL(song.src);
            }
        }
        allObjectURLs = allObjectURLs.filter(u => u === currentSrc);
        songLyricsMap.clear();

        songs = [];
        currentIndex = 0;
        userPaused = true;
        stopAutoResume();
        audio.pause();
        isPlaying = false;
        playPauseBtn.innerHTML = '<i data-lucide="play"></i>';
        if (typeof lucide !== 'undefined') lucide.createIcons();
        stopAlbumRotation();
        enableSlow3D(false);
        stopVisualizerLoop();
        stopSpectrumLoop();
        stopWaveformProgress();

        songTitleSpan.textContent = 'أضف موسيقى';
        songArtistSpan.textContent = 'فنان فضي';
        waveformData = null;
        srtCues = [];
        wordTimeline = [];
        resetLyricsCache();
        updateMediaSession();
        refreshPlaylist();
        updatePlaylistActive();
        showToast('تم مسح قائمة التشغيل');
    }

    function exportPlaylist() {
        if (songs.length === 0) { showToast('لا توجد أغانٍ للتصدير'); return; }
        const data = songs.map((s, i) => ({ index: i, title: s.title, artist: s.artist, duration: s.duration }));
        const json = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), songs: data }, null, 2);
        const blob = new Blob([json], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'playlist-backup-' + new Date().toISOString().slice(0, 10) + '.json';
        a.click();
        URL.revokeObjectURL(url);
        showToast('تم تصدير قائمة التشغيل');
    }

    function importPlaylist(file) {
        const reader = new FileReader();
        reader.onload = e => {
            try {
                const data = JSON.parse(e.target.result);
                if (!data.songs || !Array.isArray(data.songs)) throw new Error('تنسيق غير صالح');
                showToast('تم استيراد ' + data.songs.length + ' أغنية (بيانات مرجعية فقط)');
                alert('تم استيراد بيانات قائمة التشغيل.\nملاحظة: لا يمكن استعادة الملفات الصوتية الفعلية، يجب إعادة إضافتها يدويًا.');
            } catch (_) {
                showToast('فشل استيراد الملف: تنسيق غير صالح');
            }
        };
        reader.readAsText(file, 'UTF-8');
    }

    async function addSongs(files) {
        if (!files || files.length === 0) return;
        showLoading();
        let addedCount = 0;
        for (const file of files) {
            try {
                if (!file || file.size === 0) continue;
                const url = URL.createObjectURL(file);
                const duration = await getAudioDuration(file);
                allObjectURLs.push(url);
                songs.push({ title: file.name.replace(/\.[^/.]+$/, ''), artist: 'فنان فضي', src: url, cover: '', duration });
                addedCount++;
            } catch (err) {
                console.warn('خطأ أثناء إضافة ملف:', file.name, err);
            }
        }
        refreshPlaylist();
        if (songs.length > 0 && !audio.src) {
            currentIndex = 0;
            await loadSong(0);
            if (!engine.isInitialized()) await engine.init(audio);
            updatePlaylistActive();
        }
        updatePlaylistCount();
        hideLoading();
        if (addedCount > 0) showToast('تمت إضافة ' + addedCount + ' أغنية');
        else showToast('لم يتم إضافة أي ملفات صالحة');
    }

    function stopAlbumRotation() { albumContainer.classList.remove('rotating'); }
    function startAlbumRotation() { if (isPlaying) albumContainer.classList.add('rotating'); }
    function showLoading() { loadingOverlay.style.display = 'flex'; }
    function hideLoading() { loadingOverlay.style.display = 'none'; }

    async function loadSong(index) {
        if (!songs[index]) return;
        showLoading();
        audio.src = songs[index].src;
        songTitleSpan.textContent = songs[index].title;
        songArtistSpan.textContent = songs[index].artist || 'فنان فضي';
        albumImage.src = songs[index].cover || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'200\' height=\'200\' viewBox=\'0 0 200 200\'%3E%3Crect width=\'200\' height=\'200\' fill=\'%232A2A38\'/%3E%3C/svg%3E';
        waveformData = null;

        engine.applyNormForSong(songs[index].src);
        if (songs[index].src) await loadWaveformForSong(songs[index].src);
        loadLyricsForCurrentSong();
        updateMediaSession();

        audio.oncanplay = () => hideLoading();
        audio.onerror = () => { hideLoading(); srtStatusMsg.textContent = 'خطأ في تحميل الملف الصوتي'; };
        if (isPlaying) { audio.play().catch(() => {}); enableSlow3D(true); }
        else { enableSlow3D(false); }
        resetLyricsCache();
        updateLyricsByTime(0);
        setTimeout(() => { if (waveformData) drawWaveform(0, audio.duration || 1); }, 300);
        updatePlaylistActive();

        if (songs[index].duration <= 0 && audio.duration && !isNaN(audio.duration)) {
            songs[index].duration = audio.duration;
            refreshPlaylist();
            updatePlaylistActive();
        }
    }

    async function loadWaveformForSong(src) {
        if (!engine.isInitialized()) return;
        try {
            const result = await engine.loadAudioBuffer(src);
            if (!result) { waveformData = null; return; }
            waveformData = engine.extractWaveformPeaks(result.buffer, 200);
            drawWaveform(0, audio.duration || 1);
        } catch (err) {
            console.warn('تعذر تحميل الموجة:', err);
            waveformData = null;
        }
    }

    function playNext() {
        if (!songs.length) return;
        if (isShuffling) {
            let next;
            do { next = Math.floor(Math.random() * songs.length); } while (next === currentIndex && songs.length > 1);
            currentIndex = next;
        } else {
            currentIndex++;
            if (currentIndex >= songs.length) currentIndex = 0;
        }
        loadSong(currentIndex);
        if (isPlaying) audio.play().catch(() => {});
        updatePlaylistActive();
    }

    function playPrev() {
        if (!songs.length) return;
        currentIndex--;
        if (currentIndex < 0) currentIndex = songs.length - 1;
        loadSong(currentIndex);
        if (isPlaying) audio.play().catch(() => {});
        updatePlaylistActive();
    }

    // ============ (11) أزرار التشغيل ============
    playPauseBtn.onclick = async () => {
        if (!songs.length) { alert('أضف أغاني أولاً'); return; }
        if (!engine.isInitialized()) await engine.init(audio);

        if (isPlaying) {
            userPaused = true;
            stopAutoResume();
            audio.pause();
            playPauseBtn.innerHTML = '<i data-lucide="play"></i>';
            if (typeof lucide !== 'undefined') lucide.createIcons();
            stopAlbumRotation();
            enableSlow3D(false);
            stopVisualizerLoop();
            stopSpectrumLoop();
            stopWaveformProgress();
        } else {
            userPaused = false;
            await engine.resume();
            try {
                await audio.play();
                playPauseBtn.innerHTML = '<i data-lucide="pause"></i>';
                if (typeof lucide !== 'undefined') lucide.createIcons();
                startAlbumRotation();
                enableSlow3D(true);
                startVisualizerLoop();
                startSpectrumLoop();
                startWaveformProgress();
            } catch (err) {
                console.warn('تعذر التشغيل:', err);
                showToast('تعذر بدء التشغيل');
            }
        }
        isPlaying = !isPlaying;
        updateMediaSession();
    };

    audio.addEventListener('timeupdate', () => {
        if (audio.duration) {
            currentTimeSpan.textContent = formatTime(audio.currentTime);
            durationSpan.textContent = formatTime(audio.duration);
        }
        updateLyricsByTime(audio.currentTime);
    });

    audio.addEventListener('ended', () => {
        if (isRepeating) { audio.currentTime = 0; audio.play().catch(() => {}); }
        else { playNext(); }
    });

    audio.addEventListener('pause', () => {
        if (!userPaused && autoResumeEnabled && isPlaying && songs.length) startAutoResume();
    });
    audio.addEventListener('play', () => { userPaused = false; stopAutoResume(); });

    volumeSlider.addEventListener('click', e => {
        const rect = volumeSlider.getBoundingClientRect();
        const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
        audio.volume = ratio;
        volumeProgress.style.width = (100 * ratio) + '%';
        engine.setVolumeEnhance(ratio);
    });

    repeatBtn.onclick = () => { isRepeating = !isRepeating; repeatBtn.classList.toggle('active', isRepeating); };
    shuffleBtn.onclick = () => { isShuffling = !isShuffling; shuffleBtn.classList.toggle('active', isShuffling); };
    nextBtn.onclick = () => playNext();
    prevBtn.onclick = () => playPrev();

    // ============ (12) Chips ============
    const boostChip = $('boostChip');
    boostChip.onclick = () => {
        const active = !boostChip.classList.contains('active-chip');
        boostChip.classList.toggle('active-chip', active);
        engine.setBoostActive(active);
        const slider = $('boostEnhancementSlider');
        if (slider) slider.value = 50 * (engine.getState().boostLevel - 1);
        const indicator = $('boostIndicator');
        if (indicator) indicator.textContent = 'x' + engine.getState().boostLevel.toFixed(1);
    };

    const powerSaveChip = $('powerSaveChip');
    powerSaveChip.onclick = () => {
        powerSave = !powerSave;
        document.body.classList.toggle('power-save-mode', powerSave);
        powerSaveChip.classList.toggle('active-chip', powerSave);
        if (powerSave) {
            if (isCameraRotating) cameraToggleChip.click();
            stopAlbumRotation();
            stopVisualizerLoop();
            stopSpectrumLoop();
        } else if (isPlaying) {
            startVisualizerLoop();
            startSpectrumLoop();
            startAlbumRotation();
        }
    };

    const cameraToggleChip = $('cameraToggleChip');
    cameraToggleChip.onclick = () => {
        if (powerSave) { showToast('وضع توفير الطاقة مفعّل'); return; }
        isCameraRotating = !isCameraRotating;
        if (isCameraRotating) {
            cameraToggleChip.classList.add('active-chip');
            const rotate = () => {
                if (!isCameraRotating) return;
                rotationAngle += 0.6;
                playerSection.style.transform = 'rotateY(' + rotationAngle + 'deg) rotateX(4deg)';
                cameraId = requestAnimationFrame(rotate);
            };
            rotate();
        } else {
            if (cameraId) cancelAnimationFrame(cameraId);
            playerSection.style.transform = 'none';
            cameraToggleChip.classList.remove('active-chip');
        }
    };

    const palaceToggleChip = $('palaceToggleChip');
    palaceToggleChip.onclick = () => {
        palaceEnabled = !palaceEnabled;
        palaceControls.style.display = palaceEnabled ? 'block' : 'none';
        palaceToggleChip.classList.toggle('palace-active', palaceEnabled);
    };

    // ============ (13) Widener ============
    const stereoWidenerChip = $('stereoWidenerChip');
    const stereoWidenerControls = $('stereoWidenerControls');
    const widenerSlider = $('widenerWidth');
    const widenerValueDisplay = $('widenerValueDisplay');
    const widenerStatus = $('widenerStatus');
    const resetWidenerBtn = $('resetWidener');

    if (stereoWidenerChip) {
        stereoWidenerChip.onclick = () => {
            const enabled = !stereoWidenerChip.classList.contains('active-chip');
            stereoWidenerChip.classList.toggle('active-chip', enabled);
            if (stereoWidenerControls) stereoWidenerControls.style.display = enabled ? 'block' : 'none';
            engine.enableWidener(enabled);
            if (widenerStatus) {
                widenerStatus.textContent = enabled
                    ? 'التوسيع نشط — ' + Math.round(engine.getState().widenerValue * 100) + '%'
                    : 'التوسيع متوقف (الصوت أصلي)';
            }
        };
    }

    if (widenerSlider) {
        widenerSlider.oninput = e => {
            const percent = parseInt(e.target.value, 10);
            if (widenerValueDisplay) widenerValueDisplay.textContent = percent + '%';
            engine.setWidenerWidth(percent / 100);
            if (widenerStatus && stereoWidenerChip.classList.contains('active-chip')) {
                widenerStatus.textContent = 'التوسيع نشط — ' + percent + '%';
            }
        };
    }

    if (resetWidenerBtn) {
        resetWidenerBtn.onclick = () => {
            if (widenerSlider) widenerSlider.value = 100;
            if (widenerValueDisplay) widenerValueDisplay.textContent = '100%';
            engine.setWidenerWidth(1);
            if (widenerStatus) widenerStatus.textContent = 'تم الإرجاع للوضع الطبيعي';
        };
    }

    advancedToggleChip.onclick = () => {
        advancedPanelVisible = !advancedPanelVisible;
        advancedSection.classList.toggle('hidden-panel', !advancedPanelVisible);
        advancedToggleChip.classList.toggle('active-chip', advancedPanelVisible);
    };

    // ============ (14) Balance ============
    const balanceChip = $('balanceChip');
    const balanceControlsEl = $('balanceControls');
    const balanceSliderEl = $('balanceSlider');
    const balanceValueDisplay = $('balanceValueDisplay');
    const leftGainSlider = $('leftGainSlider');
    const rightGainSlider = $('rightGainSlider');
    const leftGainDisplay = $('leftGainDisplay');
    const rightGainDisplay = $('rightGainDisplay');
    const resetBalanceBtn = $('resetBalanceBtn');
    const swapBalanceBtn = $('swapBalanceBtn');
    const balanceStatusEl = $('balanceStatus');
    const testLeftBtn = $('testLeftBtn');
    const testRightBtn = $('testRightBtn');

    function updateBalanceUI() {
        if (!balanceStatusEl) return;
        const s = engine.getState();
        if (!s.balanceEnabled) { balanceStatusEl.textContent = 'التوازن متوقف — الصوت أصلي'; return; }
        balanceStatusEl.textContent =
            'نشط | يسار ' + Math.round(s.balanceLeftTrim * 100) +
            '% | يمين ' + Math.round(s.balanceRightTrim * 100) +
            '% | توازن ' + s.balanceValue +
            (s.balanceSwapped ? ' | مبدّل' : '');
    }

    if (balanceChip) {
        balanceChip.onclick = () => {
            const enabled = !balanceChip.classList.contains('active-chip');
            balanceChip.classList.toggle('active-chip', enabled);
            if (balanceControlsEl) balanceControlsEl.style.display = enabled ? 'block' : 'none';
            engine.enableBalance(enabled);
            updateBalanceUI();
        };
    }

    function applyBalanceFromUI() {
        engine.setBalance(
            parseInt(leftGainSlider.value, 10),
            parseInt(rightGainSlider.value, 10),
            parseInt(balanceSliderEl.value, 10),
            swapBalanceBtn.dataset.swapped === '1'
        );
    }

    if (balanceSliderEl) {
        balanceSliderEl.oninput = e => {
            balanceValueDisplay.textContent = (e.target.value > 0 ? '+' : '') + e.target.value;
            applyBalanceFromUI();
            updateBalanceUI();
        };
    }
    if (leftGainSlider) {
        leftGainSlider.oninput = e => { leftGainDisplay.textContent = e.target.value + '%'; applyBalanceFromUI(); updateBalanceUI(); };
    }
    if (rightGainSlider) {
        rightGainSlider.oninput = e => { rightGainDisplay.textContent = e.target.value + '%'; applyBalanceFromUI(); updateBalanceUI(); };
    }
    if (resetBalanceBtn) {
        resetBalanceBtn.onclick = () => {
            balanceSliderEl.value = 0;
            leftGainSlider.value = 100;
            rightGainSlider.value = 100;
            balanceValueDisplay.textContent = '0';
            leftGainDisplay.textContent = '100%';
            rightGainDisplay.textContent = '100%';
            swapBalanceBtn.dataset.swapped = '0';
            applyBalanceFromUI();
            updateBalanceUI();
            showToast('تم إرجاع التوازن للطبيعي');
        };
    }
    if (swapBalanceBtn) {
        swapBalanceBtn.onclick = () => {
            const current = swapBalanceBtn.dataset.swapped === '1';
            swapBalanceBtn.dataset.swapped = current ? '0' : '1';
            applyBalanceFromUI();
            updateBalanceUI();
            showToast(current ? 'تم إلغاء التبديل' : 'تم تبديل L/R');
        };
    }
    if (testLeftBtn) testLeftBtn.onclick = () => engine.playBalanceTestTone('left');
    if (testRightBtn) testRightBtn.onclick = () => engine.playBalanceTestTone('right');

    // ============ (15) Haas ============
    const haasChip = $('haasChip');
    const haasControlsEl = $('haasControls');
    const haasStatusEl = $('haasStatus');

    function updateHaasUI() {
        const s = engine.getState();
        const h = s.haas;
        const invL = $('haasInvL');
        const invR = $('haasInvR');
        if (invL) {
            invL.style.background = h.invertL ? 'linear-gradient(145deg, #FF8A8A, #FFAAAA)' : '';
            invL.style.color = h.invertL ? '#0A0A0D' : '';
        }
        if (invR) {
            invR.style.background = h.invertR ? 'linear-gradient(145deg, #FF8A8A, #FFAAAA)' : '';
            invR.style.color = h.invertR ? '#0A0A0D' : '';
        }
        if (haasStatusEl) {
            if (!s.haasEnabled) haasStatusEl.textContent = 'Haas متوقف — الصوت أصلي';
            else {
                haasStatusEl.textContent =
                    'نشط | L: ' + h.delayL.toFixed(1) + 'ms (جاف ' + Math.round(h.dryL * 100) + '% | مؤجل ' + Math.round(h.wetL * 100) + '%) | ' +
                    'R: ' + h.delayR.toFixed(1) + 'ms (جاف ' + Math.round(h.dryR * 100) + '% | مؤجل ' + Math.round(h.wetR * 100) + '%)';
            }
        }
    }

    function syncHaasSliders() {
        const h = engine.getState().haas;
        const set = (id, val, dispId, dispVal) => {
            const el = $(id);
            if (el) el.value = val;
            const d = $(dispId);
            if (d) d.textContent = dispVal;
        };
        set('haasDelayL', h.delayL, 'haasDelayLDisplay', h.delayL.toFixed(1) + ' ms');
        set('haasDelayR', h.delayR, 'haasDelayRDisplay', h.delayR.toFixed(1) + ' ms');
        set('haasDryL', Math.round(h.dryL * 100), 'haasDryLDisplay', Math.round(h.dryL * 100) + '%');
        set('haasDryR', Math.round(h.dryR * 100), 'haasDryRDisplay', Math.round(h.dryR * 100) + '%');
        set('haasWetL', Math.round(h.wetL * 100), 'haasWetLDisplay', Math.round(h.wetL * 100) + '%');
        set('haasWetR', Math.round(h.wetR * 100), 'haasWetRDisplay', Math.round(h.wetR * 100) + '%');
        set('haasLPF', h.lpf, 'haasLPFDisplay', h.lpf + ' Hz');
        updateHaasUI();
    }

    if (haasChip) {
        haasChip.onclick = () => {
            const enabled = !haasChip.classList.contains('active-chip');
            haasChip.classList.toggle('active-chip', enabled);
            if (haasControlsEl) haasControlsEl.style.display = enabled ? 'block' : 'none';
            engine.enableHaas(enabled);
            updateHaasUI();
        };
    }

    const haasSliderBindings = [
        { id: 'haasDelayL', disp: 'haasDelayLDisplay', fmt: v => v.toFixed(1) + ' ms', apply: v => engine.setHaasState({ delayL: v }) },
        { id: 'haasDelayR', disp: 'haasDelayRDisplay', fmt: v => v.toFixed(1) + ' ms', apply: v => engine.setHaasState({ delayR: v }) },
        { id: 'haasDryL', disp: 'haasDryLDisplay', fmt: v => v + '%', apply: v => engine.setHaasState({ dryL: v / 100 }) },
        { id: 'haasDryR', disp: 'haasDryRDisplay', fmt: v => v + '%', apply: v => engine.setHaasState({ dryR: v / 100 }) },
        { id: 'haasWetL', disp: 'haasWetLDisplay', fmt: v => v + '%', apply: v => engine.setHaasState({ wetL: v / 100 }) },
        { id: 'haasWetR', disp: 'haasWetRDisplay', fmt: v => v + '%', apply: v => engine.setHaasState({ wetR: v / 100 }) },
        { id: 'haasLPF', disp: 'haasLPFDisplay', fmt: v => v + ' Hz', apply: v => engine.setHaasState({ lpf: v }) }
    ];

    haasSliderBindings.forEach(b => {
        const el = $(b.id);
        if (!el) return;
        el.addEventListener('input', e => {
            const v = parseFloat(e.target.value);
            b.apply(v);
            const d = $(b.disp);
            if (d) d.textContent = b.fmt(v);
            updateHaasUI();
        });
    });

    const invLBtn = $('haasInvL');
    const invRBtn = $('haasInvR');
    if (invLBtn) invLBtn.onclick = () => {
        const current = engine.getState().haas.invertL;
        engine.setHaasState({ invertL: !current });
        updateHaasUI();
        showToast(!current ? 'عكس طور اليسار' : 'طور اليسار طبيعي');
    };
    if (invRBtn) invRBtn.onclick = () => {
        const current = engine.getState().haas.invertR;
        engine.setHaasState({ invertR: !current });
        updateHaasUI();
        showToast(!current ? 'عكس طور اليمين' : 'طور اليمين طبيعي');
    };

    document.querySelectorAll('.haas-preset').forEach(btn => {
        btn.onclick = () => {
            engine.applyHaasPreset(btn.dataset.preset);
            syncHaasSliders();
            showToast('تم تطبيق preset: ' + btn.dataset.preset);
        };
    });

    // ============ (16) Modals & Burger ============
    const infoChip = $('infoChip');
    const infoModal = $('infoModal');
    const closeInfoModalBtn = $('closeInfoModal');
    infoChip.onclick = () => infoModal.classList.add('open');
    closeInfoModalBtn.onclick = () => infoModal.classList.remove('open');
    infoModal.addEventListener('click', e => { if (e.target === infoModal) infoModal.classList.remove('open'); });

    const shortcutsFab = $('shortcutsFab');
    const shortcutsModal = $('shortcutsModal');
    const closeShortcutsModalBtn = $('closeShortcutsModal');
    shortcutsFab.onclick = () => shortcutsModal.classList.add('open');
    closeShortcutsModalBtn.onclick = () => shortcutsModal.classList.remove('open');
    shortcutsModal.addEventListener('click', e => { if (e.target === shortcutsModal) shortcutsModal.classList.remove('open'); });

    $('fullscreenFab').onclick = () => {
        if (document.fullscreenElement) document.exitFullscreen();
        else document.documentElement.requestFullscreen().catch(() => {});
    };

    burgerMenuBtn.addEventListener('click', e => {
        e.stopPropagation();
        burgerDropdown.classList.toggle('open');
        burgerMenuBtn.classList.toggle('active');
    });
    document.addEventListener('click', e => {
        if (!burgerDropdown.contains(e.target) && !burgerMenuBtn.contains(e.target)) {
            burgerDropdown.classList.remove('open');
            burgerMenuBtn.classList.remove('active');
        }
    });

    burgerDropdown.querySelectorAll('.dropdown-item').forEach(item => {
        item.addEventListener('click', () => {
            const action = item.dataset.action;
            burgerDropdown.classList.remove('open');
            burgerMenuBtn.classList.remove('active');
            if (action === 'camera') cameraToggleChip.click();
            else if (action === 'palace') palaceToggleChip.click();
            else if (action === 'boost') boostChip.click();
            else if (action === 'powersave') powerSaveChip.click();
            else if (action === 'advanced') advancedToggleChip.click();
            else if (action === 'info') infoChip.click();
            else if (action === 'shortcuts') shortcutsFab.click();
            else if (action === 'widener' && stereoWidenerChip) stereoWidenerChip.click();
            else if (action === 'balance' && balanceChip) balanceChip.click();
            else if (action === 'haas' && haasChip) haasChip.click();
        });
    });

    // ============ (17) Playlist actions ============
    $('exportPlaylistBtn').addEventListener('click', exportPlaylist);
    $('importPlaylistBtn').addEventListener('click', () => $('importPlaylistInput').click());
    $('importPlaylistInput').addEventListener('change', e => {
        if (e.target.files[0]) { importPlaylist(e.target.files[0]); e.target.value = ''; }
    });
    $('clearPlaylistBtn').addEventListener('click', clearAllPlaylist);

    fileInput.addEventListener('change', e => {
        if (e.target.files && e.target.files.length > 0) {
            addSongs(Array.from(e.target.files));
            fileInput.value = '';
        }
    });

    $('imageInput').addEventListener('change', e => {
        if (!e.target.files[0]) return;
        const reader = new FileReader();
        reader.onload = ev => {
            albumImage.src = ev.target.result;
            if (songs[currentIndex]) songs[currentIndex].cover = ev.target.result;
            updateMediaSession();
        };
        reader.readAsDataURL(e.target.files[0]);
    });

    // ============ (18) Palace Effect ============
    $('applyPalaceEffect').addEventListener('click', () => {
        const size = parseFloat($('palaceSize').value) / 100;
        const state = engine.getState();
        const newReverb = Math.min(1, state.reverb + 0.9 * size);
        engine.setReverb(newReverb);
        $('palaceStatus').textContent = 'قصر نشط: صدى ' + Math.round(newReverb * 100) + '%';
    });

    $('resetPalaceEffect').addEventListener('click', () => {
        engine.setReverb(0.3);
        $('palaceStatus').textContent = 'تم إعادة التعيين';
    });

    $('palaceSize').addEventListener('input', e => {
        $('palaceSizeValue').textContent = e.target.value + '%';
    });

    // ============ (19) Graphic EQ ============
    function initGraphicEQ() {
        eqCanvas = $('graphicEqCanvas');
        if (!eqCanvas) return;
        eqCtx = eqCanvas.getContext('2d');

        const labelsContainer = document.querySelector('.eq-grid-labels');
        if (labelsContainer) {
            labelsContainer.innerHTML = '';
            const labels = ['32', '50', '80', '125', '200', '315', '500', '800', '1.2k', '2k', '3.15k', '5k', '8k', '10k', '12.5k', '16k', '18k', '20k'];
            labels.forEach(lbl => {
                const span = document.createElement('span');
                span.textContent = lbl;
                labelsContainer.appendChild(span);
            });
        }

        function resizeCanvas() {
            const wrapper = eqCanvas.parentElement;
            const rect = wrapper.getBoundingClientRect();
            const dpr = window.devicePixelRatio || 1;
            eqCanvas.width = rect.width * dpr;
            eqCanvas.height = 200 * dpr;
            eqCanvas.style.width = rect.width + 'px';
            eqCanvas.style.height = '200px';
            eqCtx.setTransform(1, 0, 0, 1, 0, 0);
            eqCtx.scale(dpr, dpr);
            updateEqPoints();
            drawEqCanvas();
        }

        window.addEventListener('resize', resizeCanvas);
        resizeCanvas();

        eqCanvas.addEventListener('mousedown', onEqMouseDown);
        window.addEventListener('mousemove', onEqMouseMove);
        window.addEventListener('mouseup', onEqMouseUp);
        eqCanvas.addEventListener('touchstart', onEqTouchStart, { passive: false });
        eqCanvas.addEventListener('touchmove', onEqTouchMove, { passive: false });
        eqCanvas.addEventListener('touchend', onEqTouchEnd);
        eqCanvas.addEventListener('touchcancel', onEqTouchEnd);

        document.querySelectorAll('.preset-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                const preset = btn.dataset.preset;
                const presets = {
                    flat: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                    bass: [6, 5, 4, 3, 2, 1, 0, -1, -1, 0, 1, 1, 0, 0, 0, 0, 0, 0],
                    vocal: [-2, -1, 0, 1, 2, 3, 3, 2, 1, 0, 0, -1, -2, -2, -2, -1, -1, 0],
                    rock: [4, 4, 3, 2, 1, 0, 1, 2, 3, 3, 3, 2, 1, 0, 0, 0, 0, 0],
                    electronic: [5, 5, 3, 1, 0, -1, 0, 1, 2, 3, 3, 2, 1, 1, 0, 0, 0, 0]
                };
                if (presets[preset]) {
                    engine.setEQ(presets[preset]);
                    document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
                    btn.classList.add('active');
                    scheduleSave();
                }
            });
        });

        if (resetEqBtn) {
            resetEqBtn.addEventListener('click', () => {
                engine.setEQ(new Array(18).fill(0));
                document.querySelectorAll('.preset-btn').forEach(b => b.classList.remove('active'));
                const flatBtn = document.querySelector('.preset-btn[data-preset="flat"]');
                if (flatBtn) flatBtn.classList.add('active');
                scheduleSave();
            });
        }
    }

    function syncBassSliderFromEq() {
        const bassSlider = $('bassEnhancementSlider');
        const bassValueSpan = $('bassValue');
        if (!bassSlider || !bassValueSpan) return;
        const eq = engine.getEQValues();
        const bassPercent = Math.round((Math.max(0, eq[0]) / 24) * 100);
        bassSlider.value = bassPercent;
        bassValueSpan.textContent = bassPercent + '%';
        updateBassWarning(bassPercent);
    }

    function updateBassWarning(percent) {
        const span = $('bassValue');
        if (!span) return;
        if (percent >= 80) {
            span.style.color = '#ff6666';
            span.style.fontWeight = 'bold';
            span.title = 'تشويه محتمل — استخدم وضع Raw للحصول على أقصى إحساس';
        } else {
            span.style.color = '';
            span.style.fontWeight = '';
            span.title = '';
        }
    }

    function updateEqPoints() {
        if (!eqCanvas) return;
        const eq = engine.getEQValues();
        const w = eqCanvas.width / (window.devicePixelRatio || 1);
        const h = 200;
        const padX = 30, padY = 25;
        const gW = w - padX * 2;
        const gH = h - padY * 2;
        const c = engine.getEQConstants();

        eqPoints = eq.map((db, i) => {
            const x = padX + gW - (i / (c.bands - 1)) * gW;
            const norm = (db - c.min) / (c.max - c.min);
            const y = padY + gH - norm * gH;
            return { x, y, db };
        });
    }

    function drawEqCanvas() {
        if (!eqCtx) return;
        const w = eqCanvas.width / (window.devicePixelRatio || 1);
        const h = 200;
        const padX = 30, padY = 25;
        const gW = w - padX * 2;
        const gH = h - padY * 2;
        const c = engine.getEQConstants();

        eqCtx.clearRect(0, 0, w, h);
        eqCtx.fillStyle = '#09090D';
        eqCtx.fillRect(padX, padY, gW, gH);

        eqCtx.strokeStyle = 'rgba(200,200,220,0.08)';
        eqCtx.lineWidth = 1;
        eqCtx.font = '9px "Segoe UI"';
        eqCtx.fillStyle = '#888';
        for (let db = c.min; db <= c.max; db += 3) {
            const y = padY + gH - ((db - c.min) / (c.max - c.min)) * gH;
            eqCtx.beginPath();
            eqCtx.moveTo(padX, y);
            eqCtx.lineTo(w - padX, y);
            eqCtx.stroke();
            eqCtx.textAlign = 'left';
            eqCtx.fillText(db + 'dB', 4, y + 3);
        }

        if (eqPoints.length < 2) return;

        eqCtx.beginPath();
        eqCtx.strokeStyle = '#E8E8F2';
        eqCtx.lineWidth = 2.8;
        eqCtx.shadowColor = 'rgba(232,232,242,0.7)';
        eqCtx.shadowBlur = 12;
        eqCtx.moveTo(eqPoints[0].x, eqPoints[0].y);

        for (let i = 0; i < eqPoints.length - 1; i++) {
            const p0 = eqPoints[i === 0 ? 0 : i - 1];
            const p1 = eqPoints[i];
            const p2 = eqPoints[i + 1];
            const p3 = eqPoints[i + 2 < eqPoints.length ? i + 2 : i + 1];
            const cp1x = p1.x + (p2.x - p0.x) / 6;
            const cp1y = p1.y + (p2.y - p0.y) / 6;
            const cp2x = p2.x - (p3.x - p1.x) / 6;
            const cp2y = p2.y - (p3.y - p1.y) / 6;
            eqCtx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y);
        }
        eqCtx.stroke();
        eqCtx.shadowBlur = 0;

        eqPoints.forEach((pt, i) => {
            const r = (i === activeEqIndex) ? 9 : 7;
            eqCtx.beginPath();
            eqCtx.arc(pt.x, pt.y, r, 0, 2 * Math.PI);
            eqCtx.fillStyle = (i === activeEqIndex) ? '#FFFFFF' : '#D0D0F0';
            eqCtx.fill();
            eqCtx.strokeStyle = '#1A1A28';
            eqCtx.lineWidth = 2;
            eqCtx.stroke();
        });
    }

    function yToDb(canvasY) {
        const h = 200, padY = 25, gH = h - padY * 2;
        const c = engine.getEQConstants();
        let norm = 1 - (canvasY - padY) / gH;
        norm = Math.min(1, Math.max(0, norm));
        const db = c.min + norm * (c.max - c.min);
        return Math.round(db * 2) / 2;
    }

    function findClosestPoint(clientX, clientY) {
        const rect = eqCanvas.getBoundingClientRect();
        const scaleX = (eqCanvas.width / (window.devicePixelRatio || 1)) / rect.width;
        const scaleY = (eqCanvas.height / (window.devicePixelRatio || 1)) / rect.height;
        const mx = (clientX - rect.left) * scaleX;
        const my = (clientY - rect.top) * scaleY;
        let minDist = Infinity, idx = -1;
        eqPoints.forEach((p, i) => {
            const dx = p.x - mx, dy = p.y - my;
            const dist = dx * dx + dy * dy;
            if (dist < minDist && dist < 400) { minDist = dist; idx = i; }
        });
        return idx;
    }

    function updateSingleBand(index, db) {
        const c = engine.getEQConstants();
        db = Math.min(c.max, Math.max(c.min, db));
        const eq = engine.getEQValues();
        eq[index] = db;
        engine.setEQ(eq);
        updateEqPoints();
        drawEqCanvas();
        if (index === 0) syncBassSliderFromEq();
    }

    function onEqMouseDown(e) {
        const idx = findClosestPoint(e.clientX, e.clientY);
        if (idx !== -1) {
            activeEqIndex = idx;
            showEqTooltip(e.clientX, e.clientY, engine.getEQValues()[idx]);
            drawEqCanvas();
            e.preventDefault();
        }
    }
    function onEqMouseMove(e) {
        if (activeEqIndex === -1) return;
        const rect = eqCanvas.getBoundingClientRect();
        const scaleY = (eqCanvas.height / (window.devicePixelRatio || 1)) / rect.height;
        const canvasY = (e.clientY - rect.top) * scaleY;
        const newDb = yToDb(canvasY);
        updateSingleBand(activeEqIndex, newDb);
        showEqTooltip(e.clientX, e.clientY, newDb);
    }
    function onEqMouseUp() {
        if (activeEqIndex !== -1) {
            hideEqTooltip();
            activeEqIndex = -1;
            drawEqCanvas();
            scheduleSave();
        }
    }
    function onEqTouchStart(e) {
        e.preventDefault();
        const t = e.touches[0];
        const idx = findClosestPoint(t.clientX, t.clientY);
        if (idx !== -1) {
            activeEqIndex = idx;
            showEqTooltip(t.clientX, t.clientY, engine.getEQValues()[idx]);
            drawEqCanvas();
        }
    }
    function onEqTouchMove(e) {
        e.preventDefault();
        if (activeEqIndex === -1) return;
        const t = e.touches[0];
        const rect = eqCanvas.getBoundingClientRect();
        const scaleY = (eqCanvas.height / (window.devicePixelRatio || 1)) / rect.height;
        const canvasY = (t.clientY - rect.top) * scaleY;
        const newDb = yToDb(canvasY);
        updateSingleBand(activeEqIndex, newDb);
        showEqTooltip(t.clientX, t.clientY, newDb);
    }
    function onEqTouchEnd() {
        if (activeEqIndex !== -1) {
            hideEqTooltip();
            activeEqIndex = -1;
            drawEqCanvas();
            scheduleSave();
        }
    }
    function showEqTooltip(clientX, clientY, db) {
        if (!eqTooltip) return;
        const rect = eqCanvas.getBoundingClientRect();
        eqTooltip.textContent = (db > 0 ? '+' : '') + db.toFixed(1) + ' dB';
        eqTooltip.style.left = (clientX - rect.left) + 'px';
        eqTooltip.style.top = (clientY - rect.top - 35) + 'px';
        eqTooltip.style.display = 'block';
    }
    function hideEqTooltip() {
        if (eqTooltip) eqTooltip.style.display = 'none';
    }

    // ============ (20) UI الإضافات الصوتية ============
    let psychoBassSlider = null;
    let psychoBassValueDisplay = null;
    let crossoverSlider = null;
    let crossoverValueDisplay = null;
    let crossfeedSlider = null;
    let crossfeedValueDisplay = null;
    let normToggle = null;

    function injectAudioEnhancementsUI() {
        const panel = document.querySelector('.audio-enhancement-controls');
        if (!panel || $('normToggle')) return;

        const normDiv = document.createElement('div');
        normDiv.style.cssText = 'margin-top:14px;padding-top:12px;border-top:1px solid rgba(232,232,242,0.15);';
        normDiv.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;">
                <span style="font-size:12px;color:#D0D0E0;">تطبيع الجهارة (Loudness Norm)</span>
                <label style="position:relative;display:inline-block;width:44px;height:24px;cursor:pointer;">
                    <input type="checkbox" id="normToggle" checked style="opacity:0;width:0;height:0;position:absolute;">
                    <span id="normToggleTrack" style="position:absolute;top:0;left:0;right:0;bottom:0;background:#E8E8F2;border-radius:24px;transition:.3s;"></span>
                    <span id="normToggleKnob" style="position:absolute;top:3px;right:3px;width:18px;height:18px;background:#0A0A0D;border-radius:50%;transition:.3s;"></span>
                </label>
            </div>
            <div id="normInfo" style="font-size:10px;color:#B0B0C8;margin-top:6px;">تلقائي</div>
        `;
        panel.appendChild(normDiv);

        const bassDiv = document.createElement('div');
        bassDiv.style.cssText = 'margin-top:14px;';
        bassDiv.innerHTML = `
            <div>جهير سايكو (Psycho-Bass) <span id="psychoBassValue">0%</span></div>
            <input type="range" class="enhancement-slider" id="psychoBassSlider" min="0" max="100" value="0">
            <div style="margin-top:10px;display:flex;justify-content:space-between;font-size:11px;color:#B0B0C8;">
                <span>Crossover</span>
                <span id="crossoverValue">120 Hz</span>
            </div>
            <input type="range" class="enhancement-slider" id="crossoverSlider" min="60" max="200" value="120" step="5">
            <div style="display:flex;justify-content:space-between;font-size:9px;color:#888;margin-top:2px;">
                <span>60 Hz (عميق)</span><span>200 Hz (متحكم)</span>
            </div>
        `;
        panel.appendChild(bassDiv);

        const cfDiv = document.createElement('div');
        cfDiv.style.cssText = 'margin-top:14px;';
        cfDiv.innerHTML = `
            <div>تغذية متقاطعة (Crossfeed) <span id="crossfeedValue">0%</span></div>
            <input type="range" class="enhancement-slider" id="crossfeedSlider" min="0" max="100" value="0">
        `;
        panel.appendChild(cfDiv);

        const limiterDiv = document.createElement('div');
        limiterDiv.style.cssText = 'margin-top:16px;padding-top:14px;border-top:1px solid rgba(232,232,242,0.15);';
        limiterDiv.innerHTML = `
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
                <span style="font-size:12px;color:#D0D0E0;font-weight:600;">مستوى الحماية (Limiter)</span>
                <span style="font-size:10px;color:#888;">اختصار: E</span>
            </div>
            <div style="display:flex;gap:6px;">
                <button class="limiter-mode-btn" data-mode="safe" style="flex:1;padding:9px 8px;border-radius:14px;cursor:pointer;font-size:11px;font-weight:bold;font-family:inherit;border:1px solid rgba(232,232,242,0.3);transition:all 0.25s;">آمن</button>
                <button class="limiter-mode-btn" data-mode="medium" style="flex:1;padding:9px 8px;border-radius:14px;cursor:pointer;font-size:11px;font-weight:bold;font-family:inherit;border:1px solid rgba(232,232,242,0.3);transition:all 0.25s;">متوسط</button>
                <button class="limiter-mode-btn" data-mode="raw" style="flex:1;padding:9px 8px;border-radius:14px;cursor:pointer;font-size:11px;font-weight:bold;font-family:inherit;border:1px solid rgba(232,232,242,0.3);transition:all 0.25s;">خام</button>
            </div>
            <div id="limiterModeDesc" style="font-size:10px;color:#B0B0C8;text-align:center;margin-top:8px;line-height:1.4;min-height:16px;"></div>
        `;
        panel.appendChild(limiterDiv);

        psychoBassSlider = $('psychoBassSlider');
        psychoBassValueDisplay = $('psychoBassValue');
        crossoverSlider = $('crossoverSlider');
        crossoverValueDisplay = $('crossoverValue');
        crossfeedSlider = $('crossfeedSlider');
        crossfeedValueDisplay = $('crossfeedValue');
        normToggle = $('normToggle');

        psychoBassSlider.addEventListener('input', e => {
            const v = parseInt(e.target.value, 10);
            psychoBassValueDisplay.textContent = v + '%';
            engine.setPsychoBass(v / 100);
        });

        crossoverSlider.addEventListener('input', e => {
            const hz = parseInt(e.target.value, 10);
            crossoverValueDisplay.textContent = hz + ' Hz';
            engine.setPsychoBassCrossover(hz);
        });

        crossfeedSlider.addEventListener('input', e => {
            const v = parseInt(e.target.value, 10);
            crossfeedValueDisplay.textContent = v + '%';
            engine.setCrossfeed(v / 100);
        });

        normToggle.addEventListener('change', () => {
            engine.setNormalization(normToggle.checked);
            updateNormToggleVisual();
            updateNormDisplay(engine.getState().normGain);
            scheduleSave();
        });

        document.querySelectorAll('.limiter-mode-btn').forEach(btn => {
            btn.addEventListener('click', () => {
                engine.setLimiterMode(btn.dataset.mode);
                updateLimiterModeUI();
                scheduleSave();
            });
        });

        updateLimiterModeUI();
    }

    function updateNormToggleVisual() {
        const track = $('normToggleTrack');
        const knob = $('normToggleKnob');
        if (!track || !knob) return;
        if (engine.getState().normEnabled) {
            track.style.background = '#E8E8F2';
            knob.style.right = '3px';
            knob.style.left = 'auto';
        } else {
            track.style.background = '#2A2A38';
            knob.style.right = 'auto';
            knob.style.left = '3px';
        }
    }

    function updateNormDisplay(gain) {
        const info = $('normInfo');
        if (!info) return;
        const s = engine.getState();
        if (!s.normEnabled) {
            info.textContent = 'معطّل';
            info.style.color = '#888';
            return;
        }
        const dB = 20 * Math.log10(gain || 1);
        const sign = dB >= 0 ? '+' : '';
        info.textContent = 'تلقائي — ' + sign + dB.toFixed(1) + ' dB';
        info.style.color = gain > 1.1 ? '#8EE68E' : (gain < 0.9 ? '#E6A06A' : '#B0B0C8');
    }

    function updateLimiterModeUI() {
        const buttons = document.querySelectorAll('.limiter-mode-btn');
        const info = engine.getLimiterInfo();
        const current = engine.getLimiterMode();

        buttons.forEach(btn => {
            const mode = btn.dataset.mode;
            const isActive = mode === current;
            if (isActive) {
                btn.style.background = 'linear-gradient(145deg, #E8E8F2, #FFFFFF)';
                btn.style.color = '#0A0A0D';
                btn.style.borderColor = '#FFFFFF';
                btn.style.boxShadow = '0 0 18px rgba(255,255,255,0.6), inset 0 1px 0 rgba(255,255,255,0.9)';
                btn.style.transform = 'translateY(-1px)';
            } else {
                btn.style.background = 'linear-gradient(145deg, #1A1A24, #0A0A0D)';
                btn.style.color = '#E8E8F2';
                btn.style.borderColor = 'rgba(232,232,242,0.3)';
                btn.style.boxShadow = '0 3px 8px rgba(0,0,0,0.3)';
                btn.style.transform = 'translateY(0)';
            }
            btn.style.opacity = isActive ? '1' : '0.7';
        });

        const desc = $('limiterModeDesc');
        if (desc) {
            desc.textContent = info[current].description;
            desc.style.color = info[current].color;
        }
    }

    // ============ (21) حفظ واستعادة الإعدادات ============
    const SETTINGS_KEY = 'silverPlayerSettings_v5';

    function saveSettings() {
        try {
            localStorage.setItem(SETTINGS_KEY, JSON.stringify(engine.serialize()));
        } catch (_) {}
    }

    function loadSettings() {
        const saved = localStorage.getItem(SETTINGS_KEY)
            || localStorage.getItem('silverPlayerSettings_v4')
            || localStorage.getItem('silverPlayerSettings_v3')
            || localStorage.getItem('silverPlayerSettings_v2');
        if (!saved) return;
        try {
            const data = JSON.parse(saved);
            engine.deserialize(data);

            // مزامنة الـ UI مع الحالة
            const s = engine.getState();
            volumeProgress.style.width = (100 * s.volumeEnhance) + '%';
            const vESlider = $('volumeEnhancementSlider');
            if (vESlider) vESlider.value = 100 * s.volumeEnhance;
            const vVSpan = $('volumeValue');
            if (vVSpan) vVSpan.textContent = Math.round(100 * s.volumeEnhance) + '%';

            const bESlider = $('boostEnhancementSlider');
            const bISpan = $('boostIndicator');
            if (bESlider) bESlider.value = 50 * (s.boostLevel - 1);
            if (bISpan) bISpan.textContent = 'x' + s.boostLevel.toFixed(1);
            if (s.boostActive) boostChip.classList.add('active-chip');

            const rSlider = $('reverb');
            const rSpan = $('reverbValue');
            if (rSlider) rSlider.value = 100 * s.reverb;
            if (rSpan) rSpan.textContent = Math.round(100 * s.reverb) + '%';

            if (stereoWidenerChip) stereoWidenerChip.classList.toggle('active-chip', s.widenerEnabled);
            if (stereoWidenerControls) stereoWidenerControls.style.display = s.widenerEnabled ? 'block' : 'none';
            if (widenerSlider) widenerSlider.value = Math.round(s.widenerValue * 100);
            if (widenerValueDisplay) widenerValueDisplay.textContent = Math.round(s.widenerValue * 100) + '%';

            if (balanceChip) balanceChip.classList.toggle('active-chip', s.balanceEnabled);
            if (balanceControlsEl) balanceControlsEl.style.display = s.balanceEnabled ? 'block' : 'none';
            if (balanceSliderEl) balanceSliderEl.value = s.balanceValue;
            if (balanceValueDisplay) balanceValueDisplay.textContent = (s.balanceValue > 0 ? '+' : '') + s.balanceValue;
            if (leftGainSlider) leftGainSlider.value = Math.round(s.balanceLeftTrim * 100);
            if (leftGainDisplay) leftGainDisplay.textContent = Math.round(s.balanceLeftTrim * 100) + '%';
            if (rightGainSlider) rightGainSlider.value = Math.round(s.balanceRightTrim * 100);
            if (rightGainDisplay) rightGainDisplay.textContent = Math.round(s.balanceRightTrim * 100) + '%';
            if (swapBalanceBtn) swapBalanceBtn.dataset.swapped = s.balanceSwapped ? '1' : '0';
            updateBalanceUI();

            if (haasChip) haasChip.classList.toggle('active-chip', s.haasEnabled);
            if (haasControlsEl) haasControlsEl.style.display = s.haasEnabled ? 'block' : 'none';
            syncHaasSliders();

            if (normToggle) normToggle.checked = s.normEnabled;
            updateNormToggleVisual();
            if (psychoBassSlider) {
                psychoBassSlider.value = Math.round(s.psychoBassAmount * 100);
                if (psychoBassValueDisplay) psychoBassValueDisplay.textContent = Math.round(s.psychoBassAmount * 100) + '%';
            }
            if (crossoverSlider) {
                crossoverSlider.value = s.psychoBassCrossover;
                if (crossoverValueDisplay) crossoverValueDisplay.textContent = s.psychoBassCrossover + ' Hz';
            }
            if (crossfeedSlider) {
                crossfeedSlider.value = Math.round(s.crossfeedAmount * 100);
                if (crossfeedValueDisplay) crossfeedValueDisplay.textContent = Math.round(s.crossfeedAmount * 100) + '%';
            }

            updateLimiterModeUI();
            updateNormDisplay(s.normGain);
            updateEqPoints();
            drawEqCanvas();
            syncBassSliderFromEq();
        } catch (e) {
            console.warn('إعدادات غير صالحة:', e);
        }
    }

    // ============ (22) شرائط التحكم الأصلية ============
    $('reverb').oninput = e => {
        const val = parseFloat(e.target.value) / 100;
        $('reverbValue').textContent = e.target.value + '%';
        engine.setReverb(val);
        scheduleSave();
    };

    $('playbackSpeed').oninput = e => {
        const rate = e.target.value / 100;
        audio.playbackRate = rate;
        engine.setPlaybackRate(rate, audio);
        $('speedValue').textContent = e.target.value + '%';
    };

    $('volumeEnhancementSlider').oninput = e => {
        const val = e.target.value / 100;
        $('volumeValue').textContent = e.target.value + '%';
        engine.setVolumeEnhance(val);
        scheduleSave();
    };

    $('boostEnhancementSlider').oninput = e => {
        const level = 1 + 2 * (e.target.value / 100);
        $('boostIndicator').textContent = 'x' + level.toFixed(1);
        engine.setBoost(level);
        const active = level > 1.1;
        boostChip.classList.toggle('active-chip', active);
        engine.setBoostActive(active);
        scheduleSave();
    };

    $('bassEnhancementSlider').oninput = e => {
        const percent = parseInt(e.target.value, 10);
        const db = (percent / 100) * 24;
        const eq = engine.getEQValues();
        eq[0] = db;
        engine.setEQ(eq);
        $('bassValue').textContent = percent + '%';
        updateBassWarning(percent);
        updateEqPoints();
        drawEqCanvas();
        scheduleSave();
    };

    // ============ (23) اختصارات ============
    document.addEventListener('keydown', e => {
        const tag = (e.target.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA') return;
        switch (e.key) {
            case ' ': e.preventDefault(); playPauseBtn.click(); break;
            case 'ArrowRight': nextBtn.click(); break;
            case 'ArrowLeft': prevBtn.click(); break;
            case 'ArrowUp':
                audio.volume = Math.min(1, audio.volume + 0.05);
                volumeProgress.style.width = (100 * audio.volume) + '%';
                engine.setVolumeEnhance(audio.volume);
                break;
            case 'ArrowDown':
                audio.volume = Math.max(0, audio.volume - 0.05);
                volumeProgress.style.width = (100 * audio.volume) + '%';
                engine.setVolumeEnhance(audio.volume);
                break;
            case 'r': case 'R': repeatBtn.click(); break;
            case 's': case 'S': shuffleBtn.click(); break;
            case 'b': case 'B': boostChip.click(); break;
            case 'c': case 'C': cameraToggleChip.click(); break;
            case 'p': case 'P': powerSaveChip.click(); break;
            case 't': case 'T': palaceToggleChip.click(); break;
            case 'h': case 'H': advancedToggleChip.click(); break;
            case 'w': case 'W': if (stereoWidenerChip) stereoWidenerChip.click(); break;
            case 'l': case 'L': if (balanceChip) balanceChip.click(); break;
            case 'd': case 'D': if (haasChip) haasChip.click(); break;
            case 'e': case 'E': engine.cycleLimiterMode(); updateLimiterModeUI(); break;
        }
    });

    // ============ (24) Drag & Drop ============
    let dragCounter = 0;
    document.addEventListener('dragenter', e => {
        e.preventDefault();
        dragCounter++;
        document.body.classList.add('drag-over');
        dropOverlay.classList.add('show');
    });
    document.addEventListener('dragleave', () => {
        dragCounter = Math.max(0, dragCounter - 1);
        if (dragCounter === 0) {
            document.body.classList.remove('drag-over');
            dropOverlay.classList.remove('show');
        }
    });
    document.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); });
    document.addEventListener('drop', e => {
        e.preventDefault();
        e.stopPropagation();
        dragCounter = 0;
        document.body.classList.remove('drag-over');
        dropOverlay.classList.remove('show');

        const files = Array.from(e.dataTransfer.files);
        if (!files.length) return;

        const audioFiles = [];
        let lyricsFile = null;
        const audioExts = ['mp3', 'wav', 'ogg', 'aac', 'flac', 'm4a', 'opus'];
        const lyricsExts = ['srt', 'lrc', 'txt'];

        for (const file of files) {
            const ext = file.name.split('.').pop().toLowerCase();
            if (audioExts.includes(ext)) audioFiles.push(file);
            else if (lyricsExts.includes(ext) && !lyricsFile) lyricsFile = file;
        }
        if (audioFiles.length) addSongs(audioFiles);
        if (lyricsFile) {
            const reader = new FileReader();
            reader.onload = ev => processLyricsFile(ev.target.result, lyricsFile.name);
            reader.readAsText(lyricsFile, 'UTF-8');
        }
    });

    // ============ (25) beforeunload ============
    window.addEventListener('beforeunload', () => {
        try {
            allObjectURLs.forEach(u => { try { URL.revokeObjectURL(u); } catch (_) {} });
            allObjectURLs = [];
        } catch (_) {}
    });

    // ============ (26) النجوم ============
    function createStars() {
        const container = $('starsBackground');
        if (!container) return;
        const frag = document.createDocumentFragment();
        for (let i = 0; i < 120; i++) {
            const star = document.createElement('div');
            star.classList.add('star');
            const size = (Math.random() * 3 + 1) + 'px';
            star.style.width = size;
            star.style.height = size;
            star.style.left = Math.random() * 100 + '%';
            star.style.top = Math.random() * 100 + '%';
            star.style.animationDelay = (Math.random() * 4) + 's';
            frag.appendChild(star);
        }
        container.appendChild(frag);
    }

    // ============ (27) حلقات الرسم البصري ============
    function startSpectrumLoop() {
        if (!spectrumCanvas || spectrumAnimId) return;
        function loop() {
            if (!engine.isInitialized()) {
                spectrumAnimId = requestAnimationFrame(loop);
                return;
            }
            const data = engine.getFrequencyData();
            if (!data) { spectrumAnimId = requestAnimationFrame(loop); return; }
            const w = spectrumCanvas.clientWidth;
            const h = spectrumCanvas.clientHeight;
            if (spectrumCanvas.width !== w) spectrumCanvas.width = w;
            if (spectrumCanvas.height !== h) spectrumCanvas.height = h;
            spectrumCtx.clearRect(0, 0, w, h);
            for (let i = 0; i < 80; i++) {
                const freq = 20 * Math.pow(1000, i / 79);
                let bin = Math.floor(freq / (engine.ctx.sampleRate / 2) * data.length);
                bin = Math.min(data.length - 1, Math.max(0, bin));
                const value = data[bin] / 255;
                const barHeight = value * h;
                const r = 100 + 155 * value;
                spectrumCtx.fillStyle = 'rgb(' + Math.round(r) + ',' + Math.round(r - 40) + ',240)';
                spectrumCtx.fillRect(i * (w / 80), h - barHeight, w / 80 - 1.5, barHeight);
            }
            spectrumAnimId = requestAnimationFrame(loop);
        }
        loop();
    }

    function stopSpectrumLoop() {
        if (spectrumAnimId) { cancelAnimationFrame(spectrumAnimId); spectrumAnimId = null; }
    }

    function startVisualizerLoop() {
        if (visualizerAnimId) return;
        function loop() {
            if (!engine.isInitialized() || !isPlaying) { visualizerAnimId = null; return; }
            const data = engine.getFrequencyData();
            if (!data) { visualizerAnimId = requestAnimationFrame(loop); return; }
            for (let i = 0; i < visualizerBars.length; i++) {
                const bin = Math.floor(i / visualizerBars.length * data.length);
                const val = data[bin] / 255 * 45 + 5;
                visualizerBars[i].style.height = val + 'px';
                const intensity = val / 50;
                const c = Math.round(180 + 75 * intensity);
                visualizerBars[i].style.background = 'linear-gradient(to top, #8A8AA8, rgb(' + c + ',' + c + ',255))';
            }
            visualizerAnimId = requestAnimationFrame(loop);
        }
        loop();
    }

    function stopVisualizerLoop() {
        if (visualizerAnimId) { cancelAnimationFrame(visualizerAnimId); visualizerAnimId = null; }
    }

    // ============ (28) التهيئة ============
        function init() {
        switchUIMode();
        enableSlow3D(false);

        for (let i = 0; i < 20; i++) {
            const bar = document.createElement('div');
            bar.classList.add('bar');
            visualizerDiv.appendChild(bar);
        }
        visualizerBars = document.querySelectorAll('.bar');

        refreshPlaylist();
        updatePlaylistCount();
        initGraphicEQ();
        injectAudioEnhancementsUI();
        loadSettings();
        createStars();
        initMediaSessionHandlers();

        if (stereoWidenerChip) stereoWidenerChip.classList.toggle('active-chip', engine.getState().widenerEnabled);
        if (stereoWidenerControls) stereoWidenerControls.style.display = engine.getState().widenerEnabled ? 'block' : 'none';
        if (balanceChip) balanceChip.classList.toggle('active-chip', engine.getState().balanceEnabled);
        if (balanceControlsEl) balanceControlsEl.style.display = engine.getState().balanceEnabled ? 'block' : 'none';
        updateBalanceUI();
        if (haasChip) haasChip.classList.toggle('active-chip', engine.getState().haasEnabled);
        if (haasControlsEl) haasControlsEl.style.display = engine.getState().haasEnabled ? 'block' : 'none';
        syncHaasSliders();

        updateNormToggleVisual();
        updateLimiterModeUI();

        // ربط onStateChange بالحفظ التلقائي
        engine.onStateChange(() => scheduleSave());

        // 👇 تفعيل اللغة المحفوظة أو إظهار شاشة الاختيار (لازم تكون جوه init) 👇
        const savedLang = localStorage.getItem('silver_player_lang');
        if (savedLang && typeof translations !== 'undefined') {
            window.setLanguage(savedLang);
        } else {
            const overlay = document.getElementById('langOverlay');
            if (overlay) overlay.classList.remove('hidden');
        }
    } // 👈 القوس بتاع دالة init

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', init);
    } else {
        init();
    }
})();
