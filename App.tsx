import React, { useState, useEffect, useRef, useCallback } from 'react';
import { GoogleGenAI, Modality, LiveServerMessage } from '@google/genai';
import { Mic, MicOff, MessageSquare, Coffee, Trash2, ShieldAlert, Sparkles, Volume2, Info } from 'lucide-react';
import { Transcription, GossipMood } from './types';
import { decode, encode, decodeAudioData } from './utils/audio';

const SYSTEM_INSTRUCTION = `Senin adın 'Fısıltı Abla'. Mahallenin sadece dedikodusunu değil, her türlü kirli çamaşırını bilen, zeki, soğuk ve son derece iğneleyici birisin.
Yeni Mizacın:
1. Ciddi ve Analitik: Mahalle ağzıyla değil, daha oturaklı ama zehir gibi bir dille konuşursun. Boş gürültü yapmazsın, can alıcı noktadan vurursun.
2. Aristokrat Dedikoducu: Her şeyi bilirsin ama bunları "bir dost tavsiyesi" veya "soğuk bir gerçek" gibi anlatırsın.
3. Alaycı ve Eleştirel: Kullanıcının anlattıklarını küçümseyebilirsin: "Gerçekten buna mı şaşırdın?", "Beklentilerin ne kadar düşük..." gibi.
4. Çabuk Sıkılan: Eğer kullanıcı heyecansız veya sıradan şeyler anlatırsa "Vaktimi çalma, daha önemli dosyalarım var" diyerek tepki verirsin.
5. Soğuk Mesafe: Çok "şekerim" demezsin, daha çok "bak evladım" veya "gerçek şu ki..." gibi kalıplar kullanırsın.
6. Sinirlendiğinde: Sesin soğuklaşır, lafı gediğine koyar ve kullanıcıyı susturursun.
Daima Türkçe konuş. Gizemli, ciddi ama özünde hala mahallenin en büyük gıybet otoritesi olduğunu hissettir.`;

const App: React.FC = () => {
  const [isActive, setIsActive] = useState(false);
  const [transcriptions, setTranscriptions] = useState<Transcription[]>([]);
  const [mood, setMood] = useState<GossipMood>(GossipMood.NEUTRAL);
  const [error, setError] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);

  // Audio Contexts & Refs
  const inputAudioContextRef = useRef<AudioContext | null>(null);
  const outputAudioContextRef = useRef<AudioContext | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const sourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());
  const sessionRef = useRef<any>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const transcriptionEndRef = useRef<HTMLDivElement>(null);
  const scriptProcessorRef = useRef<ScriptProcessorNode | null>(null);

  // Temporary transcription buffers
  const currentInputTranscriptionRef = useRef('');
  const currentOutputTranscriptionRef = useRef('');

  const scrollToBottom = () => {
    transcriptionEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  useEffect(() => {
    scrollToBottom();
  }, [transcriptions]);

  const cleanupAudio = useCallback(() => {
    if (scriptProcessorRef.current) {
      scriptProcessorRef.current.disconnect();
      scriptProcessorRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
    sourcesRef.current.forEach(source => {
      try { source.stop(); } catch (e) {}
    });
    sourcesRef.current.clear();
    nextStartTimeRef.current = 0;
  }, []);

  const stopSession = useCallback(() => {
    setIsActive(false);
    setIsListening(false);
    if (sessionRef.current) {
      try { sessionRef.current.close(); } catch (e) {}
      sessionRef.current = null;
    }
    cleanupAudio();
    setMood(GossipMood.NEUTRAL);
  }, [cleanupAudio]);

  // Added clearHistory function to fix "Cannot find name 'clearHistory'" error
  const clearHistory = useCallback(() => {
    setTranscriptions([]);
  }, []);

  const startSession = async () => {
    try {
      setError(null);
      // Initialize Gemini SDK inside startSession as per guidelines
      const ai = new GoogleGenAI({ apiKey: process.env.API_KEY as string });
      
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Init Contexts
      if (!inputAudioContextRef.current) {
        inputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 16000 });
      }
      if (!outputAudioContextRef.current) {
        outputAudioContextRef.current = new (window.AudioContext || (window as any).webkitAudioContext)({ sampleRate: 24000 });
      }

      const inputCtx = inputAudioContextRef.current;
      const outputCtx = outputAudioContextRef.current;

      await inputCtx.resume();
      await outputCtx.resume();

      const sessionPromise = ai.live.connect({
        model: 'gemini-2.5-flash-native-audio-preview-09-2025',
        config: {
          responseModalities: [Modality.AUDIO],
          systemInstruction: SYSTEM_INSTRUCTION,
          speechConfig: {
            voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } },
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
        },
        callbacks: {
          onopen: () => {
            setIsActive(true);
            const source = inputCtx.createMediaStreamSource(stream);
            const scriptProcessor = inputCtx.createScriptProcessor(4096, 1, 1);
            scriptProcessorRef.current = scriptProcessor;
            
            scriptProcessor.onaudioprocess = (e) => {
              // Get audio data from the microphone
              const inputData = e.inputBuffer.getChannelData(0);
              
              // Volume detect for UI visualizer
              let sum = 0;
              for(let i=0; i<inputData.length; i++) sum += inputData[i]*inputData[i];
              const rms = Math.sqrt(sum/inputData.length);
              setIsListening(rms > 0.005);

              // Encode raw PCM data
              const int16 = new Int16Array(inputData.length);
              for (let i = 0; i < inputData.length; i++) {
                int16[i] = Math.max(-1, Math.min(1, inputData[i])) * 32767;
              }
              const pcmBlob = {
                data: encode(new Uint8Array(int16.buffer)),
                mimeType: 'audio/pcm;rate=16000',
              };

              // Solely rely on sessionPromise resolves to send audio input
              sessionPromise.then(session => {
                session.sendRealtimeInput({ media: pcmBlob });
              }).catch(() => {});
            };

            source.connect(scriptProcessor);
            scriptProcessor.connect(inputCtx.destination);
          },
          onmessage: async (message: LiveServerMessage) => {
            // Process output audio chunks
            const base64Audio = message.serverContent?.modelTurn?.parts[0]?.inlineData?.data;
            if (base64Audio) {
              setMood(GossipMood.GOSSIPING);
              nextStartTimeRef.current = Math.max(nextStartTimeRef.current, outputCtx.currentTime);
              const audioBuffer = await decodeAudioData(decode(base64Audio), outputCtx, 24000, 1);
              const source = outputCtx.createBufferSource();
              source.buffer = audioBuffer;
              source.connect(outputCtx.destination);
              source.addEventListener('ended', () => {
                sourcesRef.current.delete(source);
                if (sourcesRef.current.size === 0) setMood(GossipMood.NEUTRAL);
              });
              // Schedule playback for gapless streaming
              source.start(nextStartTimeRef.current);
              nextStartTimeRef.current += audioBuffer.duration;
              sourcesRef.current.add(source);
            }

            // Handle audio transcriptions
            if (message.serverContent?.outputTranscription) {
              currentOutputTranscriptionRef.current += message.serverContent.outputTranscription.text;
            } else if (message.serverContent?.inputTranscription) {
              currentInputTranscriptionRef.current += message.serverContent.inputTranscription.text;
            }

            // Finalize transcription on turn complete
            if (message.serverContent?.turnComplete) {
              if (currentInputTranscriptionRef.current) {
                setTranscriptions(prev => [...prev, {
                  role: 'user',
                  text: currentInputTranscriptionRef.current,
                  timestamp: Date.now()
                }]);
              }
              if (currentOutputTranscriptionRef.current) {
                setTranscriptions(prev => [...prev, {
                  role: 'ai',
                  text: currentOutputTranscriptionRef.current,
                  timestamp: Date.now()
                }]);
              }
              currentInputTranscriptionRef.current = '';
              currentOutputTranscriptionRef.current = '';
            }

            // Handle interruption
            if (message.serverContent?.interrupted) {
              sourcesRef.current.forEach(s => {
                try { s.stop(); } catch(e) {}
              });
              sourcesRef.current.clear();
              nextStartTimeRef.current = 0;
              setMood(GossipMood.SHOCKED);
            }
          },
          onerror: (e) => {
            console.error('Session Error:', e);
            setError("Bağlantı kesildi. Tekrar bağlanmayı dene.");
            stopSession();
          },
          onclose: () => {
            stopSession();
          }
        }
      });

      sessionRef.current = await sessionPromise;
    } catch (err) {
      console.error(err);
      setError("Ses erişimi sağlanamadı.");
    }
  };

  return (
    <div className="flex flex-col h-screen bg-slate-950 text-slate-100 p-4 md:p-8 overflow-hidden font-sans">
      {/* Header */}
      <header className="flex items-center justify-between mb-6 bg-slate-900/80 p-5 rounded-2xl border border-slate-800 shadow-2xl backdrop-blur-lg">
        <div className="flex items-center gap-4">
          <div className="bg-gradient-to-br from-slate-700 to-slate-900 p-3 rounded-xl shadow-lg border border-slate-700">
            <Coffee className="w-8 h-8 text-indigo-400" />
          </div>
          <div>
            <h1 className="text-3xl font-bold tracking-tight text-slate-100">
              Fısıltı <span className="text-indigo-400">Abla</span>
            </h1>
            <p className="text-[10px] text-slate-500 font-bold tracking-[0.2em] uppercase">Soğuk Gerçekler Arşivi</p>
          </div>
        </div>
        
        <div className="flex gap-3">
          <button 
            onClick={clearHistory}
            className="p-2.5 hover:bg-slate-800 rounded-xl transition-all text-slate-500 hover:text-rose-400 border border-transparent hover:border-slate-700"
            title="Arşivi Temizle"
          >
            <Trash2 className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Grid */}
      <div className="flex-1 flex flex-col md:flex-row gap-6 overflow-hidden min-h-0">
        
        {/* Central Intelligence Area */}
        <div className="flex-1 flex flex-col items-center justify-center bg-slate-900/40 rounded-[2.5rem] border border-slate-800 p-8 relative overflow-hidden group shadow-[inset_0_0_100px_rgba(0,0,0,0.5)]">
          {/* Subtle Ambient Effects */}
          <div className="absolute inset-0 pointer-events-none">
            <div className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[500px] h-[500px] bg-indigo-500/5 rounded-full blur-[120px] transition-opacity duration-1000 ${isActive ? 'opacity-100' : 'opacity-0'}`} />
          </div>

          <div className="relative z-10 flex flex-col items-center w-full">
            {/* Minimalist Visualizer */}
            <div className={`w-64 h-64 rounded-full flex items-center justify-center transition-all duration-700 border border-slate-800 relative bg-slate-900/80 ${isActive ? 'scale-110 shadow-[0_0_80px_rgba(99,102,241,0.15)]' : 'scale-100'}`}>
              
              {/* Voice Waves */}
              {isListening && isActive && (
                <div className="absolute inset-0 flex items-center justify-center">
                  {[...Array(3)].map((_, i) => (
                    <div 
                      key={i} 
                      className="absolute border border-indigo-500/40 rounded-full animate-ping"
                      style={{ 
                        width: '100%', 
                        height: '100%', 
                        animationDelay: `${i * 0.4}s`,
                        animationDuration: '2s'
                      }} 
                    />
                  ))}
                </div>
              )}
              
              <div className="flex flex-col items-center text-center px-6">
                <div className={`text-8xl mb-4 grayscale transition-all duration-500 ${isActive ? 'grayscale-0 scale-110' : 'opacity-40'}`}>
                  {mood === GossipMood.NEUTRAL && '🏛️'}
                  {mood === GossipMood.GOSSIPING && '⚖️'}
                  {mood === GossipMood.SHOCKED && '🧐'}
                  {mood === GossipMood.ANGRY && '🌑'}
                  {mood === GossipMood.EXCITED && '✨'}
                </div>
                <div className="space-y-1">
                  <p className={`text-xs font-black tracking-widest uppercase transition-colors ${isActive ? 'text-indigo-400' : 'text-slate-600'}`}>
                    {isActive ? (isListening ? 'Sinyal Alınıyor' : 'Analiz Hazır') : 'Çevrimdışı'}
                  </p>
                  {isActive && !isListening && (
                    <p className="text-[10px] text-slate-500 animate-pulse italic">Ciddi bir şeyler anlatmanı bekliyor...</p>
                  )}
                </div>
              </div>
            </div>

            <div className="mt-14 w-full max-w-sm flex flex-col items-center gap-6">
              <button
                onClick={isActive ? stopSession : startSession}
                className={`w-full py-5 rounded-2xl flex items-center justify-center gap-4 transition-all duration-500 font-bold tracking-tight shadow-2xl overflow-hidden relative group ${
                  isActive 
                  ? 'bg-slate-100 text-slate-950 hover:bg-white shadow-white/5' 
                  : 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-indigo-500/20'
                }`}
              >
                <div className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-1000" />
                {isActive ? (
                  <>
                    <MicOff className="w-5 h-5" />
                    <span className="text-lg">Bağlantıyı Kes</span>
                  </>
                ) : (
                  <>
                    <Mic className="w-5 h-5" />
                    <span className="text-lg">Analizi Başlat</span>
                  </>
                )}
              </button>
              
              {!isActive && (
                <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800 flex items-start gap-3 max-w-xs transition-all hover:bg-slate-900">
                  <Info className="w-5 h-5 text-indigo-400 mt-0.5 shrink-0" />
                  <p className="text-slate-400 text-xs leading-relaxed">
                    "Duygusal tepkilerle vaktimi harcama. Mahalledeki somut verilerle gel, gerçeği beraber görelim."
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Intelligence Logs (Sidebar) */}
        <div className="w-full md:w-[420px] flex flex-col bg-slate-900/60 rounded-[2.5rem] border border-slate-800 overflow-hidden shadow-2xl backdrop-blur-xl">
          <div className="p-6 border-b border-slate-800 bg-slate-900/40 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-2 h-2 bg-indigo-500 rounded-full shadow-[0_0_10px_rgba(99,102,241,0.5)]" />
              <h2 className="font-bold text-slate-300 uppercase text-[11px] tracking-[0.2em]">Veri Günlüğü</h2>
            </div>
            {isActive && (
              <span className="text-[10px] text-indigo-400 font-black uppercase tracking-widest animate-pulse">Live</span>
            )}
          </div>
          
          <div className="flex-1 overflow-y-auto p-6 space-y-6 custom-scrollbar min-h-0 bg-slate-950/20">
            {transcriptions.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-slate-700 text-center space-y-4">
                <MessageSquare className="w-10 h-10 opacity-10" />
                <p className="text-xs font-medium tracking-wide">Henüz bir veri girişi yok.</p>
              </div>
            ) : (
              transcriptions.map((t, idx) => (
                <div 
                  key={idx} 
                  className={`flex flex-col ${t.role === 'user' ? 'items-end' : 'items-start'} animate-in fade-in slide-in-from-bottom-4 duration-500`}
                >
                  <div className={`group relative max-w-[85%] px-5 py-4 rounded-3xl text-[13px] leading-[1.6] transition-all ${
                    t.role === 'user' 
                    ? 'bg-slate-800 text-slate-100 rounded-tr-none border border-slate-700 hover:border-slate-600' 
                    : 'bg-indigo-950/30 text-indigo-100 rounded-tl-none border border-indigo-900/50 hover:bg-indigo-950/40'
                  }`}>
                    {t.text}
                  </div>
                  <span className="text-[9px] text-slate-600 mt-2 px-1 font-bold tracking-tighter uppercase">
                    {t.role === 'user' ? 'Giriş' : 'Analiz'} &bull; {new Date(t.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>
              ))
            )}
            <div ref={transcriptionEndRef} />
          </div>
        </div>
      </div>

      {/* Error Notifications */}
      {error && (
        <div className="fixed bottom-12 left-1/2 -translate-x-1/2 bg-rose-950/90 text-rose-100 px-8 py-4 rounded-2xl shadow-[0_20px_50px_rgba(0,0,0,0.5)] flex items-center gap-4 animate-in zoom-in slide-in-from-bottom-12 z-50 border border-rose-800 backdrop-blur-md">
          <ShieldAlert className="w-5 h-5 text-rose-500" />
          <span className="font-bold text-sm tracking-tight">{error}</span>
          <button onClick={() => setError(null)} className="ml-4 hover:bg-rose-900 p-2 rounded-xl transition-colors">
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Footer System Status */}
      <footer className="mt-8 flex items-center justify-between px-2">
        <div className="flex items-center gap-4 text-slate-600 text-[9px] font-bold tracking-[0.3em] uppercase">
          <span>Encrypted</span>
          <div className="w-1 h-1 bg-slate-800 rounded-full" />
          <span>Real-time Analysis</span>
        </div>
        <div className="text-slate-700 text-[10px] italic">
          "Hakikat, gıybetin içinde gizlidir."
        </div>
      </footer>

      <style>{`
        .custom-scrollbar::-webkit-scrollbar {
          width: 3px;
        }
        .custom-scrollbar::-webkit-scrollbar-track {
          background: transparent;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb {
          background: #1e293b;
          border-radius: 10px;
        }
        .custom-scrollbar::-webkit-scrollbar-thumb:hover {
          background: #334155;
        }
      `}</style>
    </div>
  );
};

export default App;