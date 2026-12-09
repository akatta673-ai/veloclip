import React, { useState, useEffect } from 'react';
import { Analytics } from '@vercel/analytics/react';
import {
  Sparkles,
  Key,
  Upload,
  Zap,
  ShieldCheck,
  Crown,
  User,
  LogOut,
  Coins,
  X,
  Mail,
  Lock,
} from 'lucide-react';
import {
  RESOLUTIONS,
  CAPTION_STYLES,
  getFFmpegInstance,
  extractAudioProxy,
  renderSingleClip,
} from './services/ffmpegEngine';
import { analyzeAudioWithBYOK, analyzeAudioWithProBackend } from './services/aiAnalyzer';
import { supabase } from './services/supabaseClient';
import ClipCard from './components/ClipCard';

const MAX_FILE_SIZE_MB = 800;
const MAX_FILE_BYTES = MAX_FILE_SIZE_MB * 1024 * 1024;
const CREDITS_PER_GENERATION = 1;

export default function App() {
  const [apiKey, setApiKey] = useState(() => localStorage.getItem('veloclip_gemini_key') || '');
  const [videoFile, setVideoFile] = useState(null);
  const [videoDuration, setVideoDuration] = useState(60);
  const [clipCount, setClipCount] = useState(5);
  const [durationRange, setDurationRange] = useState('12-22');
  const [resolution, setResolution] = useState('720p');
  const [verticalCrop, setVerticalCrop] = useState(true);
  const [subjectCentered, setSubjectCentered] = useState(true);
  const [clearVoice, setClearVoice] = useState(true);
  const [wordCaptions, setWordCaptions] = useState(true);
  const [captionTheme, setCaptionTheme] = useState('viralYellow');
  const [planTier, setPlanTier] = useState('free'); // 'free' | 'pro'

  // Auth & Credits State
  const [user, setUser] = useState(null);
  const [credits, setCredits] = useState(null);
  const [creditColumn, setCreditColumn] = useState('credits');
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState('signin'); // 'signin' | 'signup'
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authFullName, setAuthFullName] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authFeedback, setAuthFeedback] = useState('');

  const [isProcessing, setIsProcessing] = useState(false);
  const [statusText, setStatusText] = useState('');
  const [progress, setProgress] = useState(0);
  const [clips, setClips] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const isProActive = Boolean(user && planTier === 'pro' && (credits ?? 0) > 0);

  useEffect(() => {
    localStorage.setItem('veloclip_gemini_key', apiKey.trim());
  }, [apiKey]);

  // Fetch user's profile & credits from Supabase
  const loadUserProfileAndCredits = async (userId) => {
    if (!userId) {
      setCredits(null);
      return;
    }

    try {
      const { data: profile, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', userId)
        .maybeSingle();

      if (error) throw error;

      if (profile) {
        if (typeof profile.credits_remaining === 'number') {
          setCreditColumn('credits_remaining');
          setCredits(profile.credits_remaining);
          if (profile.credits_remaining > 0) setPlanTier('pro');
          return;
        }
        if (typeof profile.credits === 'number') {
          setCreditColumn('credits');
          setCredits(profile.credits);
          if (profile.credits > 0) setPlanTier('pro');
          return;
        }
        if (typeof profile.credit_balance === 'number') {
          setCreditColumn('credit_balance');
          setCredits(profile.credit_balance);
          if (profile.credit_balance > 0) setPlanTier('pro');
          return;
        }
      }

      // Fallback: sum ledger entries if profile row has no numeric credit column
      const { data: ledgerRows } = await supabase
        .from('credit_ledger')
        .select('amount, delta, credits')
        .eq('user_id', userId);

      if (Array.isArray(ledgerRows) && ledgerRows.length > 0) {
        const total = ledgerRows.reduce((sum, row) => {
          const val = row.amount ?? row.delta ?? row.credits ?? 0;
          return sum + Number(val || 0);
        }, 0);
        setCredits(total);
        if (total > 0) setPlanTier('pro');
      } else {
        setCredits(0);
      }
    } catch (err) {
      console.error('Error loading user credits:', err);
      setCredits(0);
    }
  };

  // Listen to Supabase Auth state
  useEffect(() => {
    supabase.auth.getSession().then(({ data: { session } }) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      if (currentUser) loadUserProfileAndCredits(currentUser.id);
    });

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      if (currentUser) {
        loadUserProfileAndCredits(currentUser.id);
      } else {
        setCredits(null);
        setPlanTier('free');
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthLoading(true);
    setAuthFeedback('');

    try {
      if (authMode === 'signup') {
        const { data, error } = await supabase.auth.signUp({
          email: authEmail.trim(),
          password: authPassword,
          options: {
            data: { full_name: authFullName.trim() || authEmail.split('@')[0] },
          },
        });
        if (error) throw error;

        if (data.session) {
          setAuthModalOpen(false);
          setAuthEmail('');
          setAuthPassword('');
          setAuthFullName('');
        } else {
          setAuthFeedback('Account created! Check your email inbox to confirm your address, then sign in.');
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: authEmail.trim(),
          password: authPassword,
        });
        if (error) throw error;

        setAuthModalOpen(false);
        setAuthEmail('');
        setAuthPassword('');
      }
    } catch (err) {
      setAuthFeedback(err.message || 'Authentication failed.');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await supabase.auth.signOut();
    setUser(null);
    setCredits(null);
    setPlanTier('free');
  };

  const deductUserCredits = async (amount, reasonText) => {
    if (!user || typeof credits !== 'number') return;
    const nextBalance = Math.max(0, credits - amount);

    try {
      await supabase
        .from('profiles')
        .update({ [creditColumn]: nextBalance })
        .eq('id', user.id);

      await supabase.from('credit_ledger').insert({
        user_id: user.id,
        delta: -amount,
        reason: reasonText,
      });

      setCredits(nextBalance);
      if (nextBalance === 0) setPlanTier('free');
    } catch (err) {
      console.error('Credit deduction sync warning:', err.message);
    }
  };

  const getVideoDuration = (file) =>
    new Promise((resolve) => {
      const tempVideo = document.createElement('video');
      tempVideo.preload = 'metadata';
      tempVideo.onloadedmetadata = () => {
        URL.revokeObjectURL(tempVideo.src);
        resolve(tempVideo.duration || 60);
      };
      tempVideo.onerror = () => resolve(60);
      tempVideo.src = URL.createObjectURL(file);
    });

  const handleFileSelect = async (e) => {
    setErrorMsg('');
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg(`File is ${(file.size / (1024 * 1024)).toFixed(1)} MB. Maximum limit is ${MAX_FILE_SIZE_MB} MB.`);
      return;
    }
    setVideoFile(file);
    setClips([]);
    const dur = await getVideoDuration(file);
    setVideoDuration(dur);
  };

  const handleGenerateClips = async () => {
    if (!isProActive && !apiKey.trim()) {
      setErrorMsg('Please paste your Google AI Studio API key first (or sign in with Pro credits).');
      return;
    }
    if (!videoFile) {
      setErrorMsg('Please select a video file (up to 800 MB).');
      return;
    }
    if (user && planTier === 'pro' && typeof credits === 'number' && credits < CREDITS_PER_GENERATION) {
      setErrorMsg('You have 0 Pro credits remaining. Switch to Free BYOK Mode or top up credits.');
      return;
    }

    setIsProcessing(true);
    setErrorMsg('');
    setClips([]);
    setProgress(5);

    let ffmpeg = null;
    const mountDir = '/worker_input';

    try {
      ffmpeg = await getFFmpegInstance(setStatusText);

      setStatusText(`Mounting ${(videoFile.size / (1024 * 1024)).toFixed(1)} MB video via zero-RAM stream...`);
      try {
        await ffmpeg.createDir(mountDir);
      } catch (_) {}
      await ffmpeg.mount('WORKERFS', { files: [videoFile] }, mountDir);

      const inputPath = `${mountDir}/${videoFile.name}`;

      setStatusText('Extracting ultra-light audio proxy for fast AI analysis...');
      setProgress(15);
      const audioProxyBlob = await extractAudioProxy(ffmpeg, inputPath);

      setStatusText('AI scanning hooks, viral moments & word-by-word captions...');
      setProgress(30);

      const detectedClips = isProActive
        ? await analyzeAudioWithProBackend({
            audioBlob: audioProxyBlob,
            videoDurationSec: videoDuration,
            clipCount,
            durationRange,
          })
        : await analyzeAudioWithBYOK({
            apiKey,
            audioBlob: audioProxyBlob,
            videoDurationSec: videoDuration,
            clipCount,
            durationRange,
          });

      if (!detectedClips.length) {
        throw new Error('AI could not detect valid segments. Try a video with clear speech.');
      }

      setClips(detectedClips);
      const updatedList = [...detectedClips];
      const useWatermark = !isProActive;

      for (let i = 0; i < updatedList.length; i++) {
        const currentClip = updatedList[i];
        const pct = 42 + Math.round(((i + 1) / updatedList.length) * 56);
        setStatusText(`Burning captions into clip ${i + 1} of ${updatedList.length}...`);
        setProgress(pct);

        const rendered = await renderSingleClip({
          ffmpeg,
          inputPath,
          clip: currentClip,
          videoDuration,
          resolution,
          verticalCrop,
          subjectCentered,
          clearVoice,
          wordCaptions,
          captionTheme,
          includeWatermark: useWatermark,
        });

        updatedList[i] = {
          ...currentClip,
          url: rendered.url,
          duration: rendered.duration,
        };
        setClips([...updatedList]);
      }

      // Deduct 1 credit if signed in and using Pro watermark-free mode
      if (isProActive) {
        await deductUserCredits(
          CREDITS_PER_GENERATION,
          `Generated ${updatedList.length} clips (${resolution})`
        );
      }

      setStatusText(`Completed! ${updatedList.length} HD clips ready.`);
      setProgress(100);
    } catch (err) {
      console.error(err);
      setErrorMsg(err.message || 'Processing failed. Check your API key and video format.');
    } finally {
      if (ffmpeg) {
        try {
          await ffmpeg.unmount(mountDir);
        } catch (_) {}
      }
      setIsProcessing(false);
    }
  };

  const handleUpdateClip = (clipId, patch) => {
    setClips((prev) => prev.map((c) => (c.id === clipId ? { ...c, ...patch } : c)));
  };

  const handleReRenderClip = async (targetClip) => {
    if (!videoFile) return;
    handleUpdateClip(targetClip.id, { isRendering: true });

    let ffmpeg = null;
    const mountDir = '/worker_input';
    const useWatermark = !isProActive;

    try {
      ffmpeg = await getFFmpegInstance();
      try {
        await ffmpeg.createDir(mountDir);
      } catch (_) {}
      await ffmpeg.mount('WORKERFS', { files: [videoFile] }, mountDir);

      const inputPath = `${mountDir}/${videoFile.name}`;
      const rendered = await renderSingleClip({
        ffmpeg,
        inputPath,
        clip: targetClip,
        videoDuration,
        resolution,
        verticalCrop,
        subjectCentered,
        clearVoice,
        wordCaptions,
        captionTheme,
        includeWatermark: useWatermark,
      });

      handleUpdateClip(targetClip.id, {
        url: rendered.url,
        duration: rendered.duration,
        isRendering: false,
      });
    } catch (err) {
      setErrorMsg(err.message || 'Re-render failed.');
      handleUpdateClip(targetClip.id, { isRendering: false });
    } finally {
      if (ffmpeg) {
        try {
          await ffmpeg.unmount(mountDir);
        } catch (_) {}
      }
    }
  };

  const toggleTierMode = () => {
    if (!user) {
      setAuthMode('signin');
      setAuthFeedback('Sign in or create a free account to get 15 Pro watermark-free credits!');
      setAuthModalOpen(true);
      return;
    }
    if (planTier === 'free' && (credits ?? 0) <= 0) {
      setErrorMsg('You have 0 credits left. Running in Free BYOK Mode.');
      return;
    }
    setPlanTier(planTier === 'free' ? 'pro' : 'free');
  };

  return (
    <div className="min-h-screen bg-[#09090f] text-slate-100 px-4 py-6 md:py-10 font-sans">
      <div className="max-w-5xl mx-auto space-y-6">
        {/* Top SaaS Bar */}
        <nav className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/70 border border-slate-800/80 rounded-2xl px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-lg font-black bg-gradient-to-r from-indigo-400 to-pink-400 bg-clip-text text-transparent">
              VeloClip
            </span>
            <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
              Studio v2.0
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="hidden md:inline-flex items-center gap-1 text-slate-400 mr-2">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" /> Local Zero-Upload Engine
            </span>

            {user ? (
              <>
                <div className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/40 text-amber-200 font-semibold inline-flex items-center gap-1.5">
                  <Coins className="w-3.5 h-3.5 text-amber-400" />
                  <span>{credits !== null ? `${credits} Credits` : '...'}</span>
                </div>

                <button
                  type="button"
                  onClick={toggleTierMode}
                  className={`px-3 py-1.5 rounded-xl font-semibold inline-flex items-center gap-1.5 border transition ${
                    planTier === 'pro'
                      ? 'bg-emerald-500/20 border-emerald-400 text-emerald-200'
                      : 'bg-slate-800 border-slate-700 text-slate-300 hover:border-slate-500'
                  }`}
                >
                  <Crown className="w-3.5 h-3.5" />
                  {planTier === 'pro' ? 'Pro Mode (No Watermark)' : 'Free BYOK Mode'}
                </button>

                <button
                  type="button"
                  onClick={handleSignOut}
                  title={user.email}
                  className="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 inline-flex items-center gap-1"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleTierMode}
                  className="px-3 py-1.5 rounded-xl font-semibold inline-flex items-center gap-1.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 transition"
                >
                  <Crown className="w-3.5 h-3.5" /> Claim 15 Free Pro Credits
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAuthMode('signin');
                    setAuthFeedback('');
                    setAuthModalOpen(true);
                  }}
                  className="px-3.5 py-1.5 rounded-xl font-semibold inline-flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-500 text-white transition"
                >
                  <User className="w-3.5 h-3.5" /> Sign In
                </button>
              </>
            )}
          </div>
        </nav>

        {/* Hero Header */}
        <header className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/30 text-indigo-300 text-xs font-medium">
            <Zap className="w-3.5 h-3.5" /> Multi-Threaded 800 MB Engine • Editable Burned-In Captions
          </div>
          <h1 className="text-3xl md:text-5xl font-extrabold tracking-tight bg-gradient-to-r from-indigo-400 via-purple-400 to-pink-400 bg-clip-text text-transparent">
            Turn Long Videos into Viral Shorts
          </h1>
          <p className="text-slate-400 text-sm md:text-base max-w-2xl mx-auto">
            Subject-centered 9:16 TikToks, Reels & Shorts with denoised audio and editable burned-in word-by-word captions—processed privately in your browser.
          </p>
        </header>

        {/* API Key Bar (Hidden automatically when signed in with Pro credits) */}
        {!isProActive && (
          <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 md:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-sm font-semibold text-slate-200 inline-flex items-center gap-1.5">
                <Key className="w-4 h-4 text-indigo-400" /> Google AI Studio API Key (Free BYOK Mode)
              </label>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-xs px-2.5 py-1 rounded-lg bg-indigo-600/20 text-indigo-300 hover:bg-indigo-600/30 border border-indigo-500/30"
              >
                Get a free API key ↗
              </a>
            </div>
            <input
              type="password"
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="Paste your AIza... Gemini API key here (stored locally in your browser only)"
              className="w-full bg-slate-950 border border-slate-700 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:outline-none focus:border-indigo-500"
            />
          </section>
        )}

        {/* Controls Grid */}
        <section className="bg-slate-900/80 border border-slate-800 rounded-2xl p-4 md:p-6 space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="cursor-pointer bg-slate-950 hover:bg-slate-900 border border-dashed border-indigo-500/50 rounded-xl p-3.5 flex flex-col justify-between transition">
              <span className="text-xs font-semibold text-indigo-300 inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" /> 1. Select Video (Max 800 MB)
              </span>
              <span className="text-xs text-slate-400 truncate mt-1">
                {videoFile ? `${videoFile.name} (${(videoFile.size / (1024 * 1024)).toFixed(1)} MB)` : 'Choose MP4 / MOV / WebM'}
              </span>
              <input type="file" accept="video/mp4,video/quicktime,video/webm" onChange={handleFileSelect} className="hidden" />
            </label>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-amber-300">2. Clips (1–20)</label>
              <select
                value={clipCount}
                onChange={(e) => setClipCount(Number(e.target.value))}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {[1, 3, 5, 8, 10, 15, 20].map((n) => (
                  <option key={n} value={n}>{n} Viral Clips</option>
                ))}
              </select>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-emerald-300">3. Duration (12s–22s)</label>
              <select
                value={durationRange}
                onChange={(e) => setDurationRange(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                <option value="12-16">12s – 16s (Fast Hook)</option>
                <option value="12-22">12s – 22s (Auto Viral)</option>
                <option value="18-22">18s – 22s (Story Arc)</option>
              </select>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3.5 space-y-1.5">
              <label className="text-xs font-semibold text-cyan-300">4. Quality (360p–1080p)</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                className="w-full bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white"
              >
                {Object.entries(RESOLUTIONS).map(([key, val]) => (
                  <option key={key} value={key}>{val.label}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={verticalCrop} onChange={(e) => setVerticalCrop(e.target.checked)} className="accent-indigo-500" />
              <span>9:16 Vertical Crop</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={subjectCentered} onChange={(e) => setSubjectCentered(e.target.checked)} className="accent-emerald-500" />
              <span>Subject-Centered</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={clearVoice} onChange={(e) => setClearVoice(e.target.checked)} className="accent-amber-500" />
              <span>Clear Voice & Denoise</span>
            </label>
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-xl p-3 cursor-pointer">
              <input type="checkbox" checked={wordCaptions} onChange={(e) => setWordCaptions(e.target.checked)} className="accent-pink-500" />
              <span>1–2 Word Captions</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-slate-400 font-medium mr-1">Caption Style:</span>
            {Object.entries(CAPTION_STYLES).map(([key, theme]) => (
              <button
                key={key}
                type="button"
                onClick={() => setCaptionTheme(key)}
                className={`px-3 py-1.5 rounded-full border transition ${
                  captionTheme === key
                    ? 'bg-indigo-600/25 border-indigo-400 text-white'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                <span style={{ color: theme.primary }}>●</span> {theme.name}
              </button>
            ))}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-red-500/10 border border-red-500/40 text-red-300 text-xs">
              ⚠️ {errorMsg}
            </div>
          )}

          {isProcessing && (
            <div className="space-y-2">
              <div className="flex justify-between text-xs text-indigo-300">
                <span>{statusText}</span>
                <span>{progress}%</span>
              </div>
              <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-pink-500 transition-all duration-300"
                  style={{ width: `${progress}%` }}
                />
              </div>
            </div>
          )}

          <button
            type="button"
            onClick={handleGenerateClips}
            disabled={isProcessing}
            className="w-full py-3.5 rounded-xl font-bold text-sm md:text-base bg-gradient-to-r from-indigo-600 via-purple-600 to-pink-600 hover:opacity-95 disabled:opacity-50 transition shadow-lg shadow-indigo-500/20 flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {isProcessing
              ? 'Turbo Processing Video...'
              : isProActive
              ? `Generate Viral Clips (1 Credit • No Watermark)`
              : 'Generate Viral Clips (Free BYOK)'}
          </button>
        </section>

        {clips.length > 0 && (
          <section className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-100">🎬 Ready Viral Clips ({clips.length})</h2>
              <span className="text-xs text-slate-400">
                {isProActive
                  ? 'Pro Tier: Watermark-free HD export'
                  : 'Free Tier: Subtle VELOCLIP watermark applied'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {clips.map((clip) => (
                <ClipCard
                  key={clip.id}
                  clip={clip}
                  resolution={resolution}
                  onUpdateClip={handleUpdateClip}
                  onReRenderClip={handleReRenderClip}
                />
              ))}
            </div>
          </section>
        )}
      </div>

      {/* Sign In / Sign Up Modal */}
      {authModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm px-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {authMode === 'signin' ? 'Welcome Back to VeloClip' : 'Create Your Free VeloClip Account'}
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {authMode === 'signin'
                    ? 'Sign in to access your Pro credits and watermark-free exports.'
                    : 'Get 15 free starter credits automatically on signup.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuthModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleAuthSubmit} className="space-y-3.5">
              {authMode === 'signup' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1">Full Name</label>
                  <input
                    type="text"
                    value={authFullName}
                    onChange={(e) => setAuthFullName(e.target.value)}
                    placeholder="Atta Ullah"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Email</label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    type="email"
                    required
                    value={authEmail}
                    onChange={(e) => setAuthEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Password</label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-3" />
                  <input
                    type="password"
                    required
                    minLength={6}
                    value={authPassword}
                    onChange={(e) => setAuthPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl pl-10 pr-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-indigo-500"
                  />
                </div>
              </div>

              {authFeedback && (
                <div className="p-2.5 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 text-xs">
                  {authFeedback}
                </div>
              )}

              <button
                type="submit"
                disabled={authLoading}
                className="w-full py-2.5 rounded-xl font-bold text-sm bg-gradient-to-r from-indigo-600 to-purple-600 hover:opacity-95 disabled:opacity-50 text-white transition"
              >
                {authLoading
                  ? 'Please wait...'
                  : authMode === 'signin'
                  ? 'Sign In'
                  : 'Sign Up & Claim 15 Credits'}
              </button>
            </form>

            <div className="text-center text-xs text-slate-400 pt-1 border-t border-slate-800">
              {authMode === 'signin' ? (
                <>
                  Don&apos;t have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signup');
                      setAuthFeedback('');
                    }}
                    className="text-indigo-400 hover:underline font-semibold"
                  >
                    Create one free
                  </button>
                </>
              ) : (
                <>
                  Already have an account?{' '}
                  <button
                    type="button"
                    onClick={() => {
                      setAuthMode('signin');
                      setAuthFeedback('');
                    }}
                    className="text-indigo-400 hover:underline font-semibold"
                  >
                    Sign in
                  </button>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      <Analytics />
    </div>
  );
}
