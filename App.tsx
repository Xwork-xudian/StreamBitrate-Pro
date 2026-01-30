
import React, { useState, useRef, useEffect, useCallback } from 'react';
import { 
  Activity, 
  Play, 
  Square, 
  Info, 
  Settings, 
  AlertCircle,
  BarChart3,
  Cpu,
  Monitor,
  Zap,
  Layers,
  AlertTriangle,
  Wifi,
  Radio,
  Globe
} from 'lucide-react';
import { 
  XAxis, 
  YAxis, 
  CartesianGrid, 
  Tooltip, 
  ResponsiveContainer,
  AreaChart,
  Area
} from 'recharts';
import { StreamInfo, BitrateDataPoint } from './types';

// Global declarations for libraries loaded via script tags
declare const Hls: any;
declare const mpegts: any;

const App: React.FC = () => {
  const [streamUrl, setStreamUrl] = useState<string>('');
  const [isDetecting, setIsDetecting] = useState<boolean>(false);
  const [history, setHistory] = useState<BitrateDataPoint[]>([]);
  const [currentFps, setCurrentFps] = useState<number>(0);
  const [droppedStats, setDroppedStats] = useState({ total: 0, rate: 0 });
  const [info, setInfo] = useState<StreamInfo>({
    resolution: '0x0',
    encoding: 'Unknown',
    codec: 'N/A',
    state: 'idle'
  });
  
  const videoRef = useRef<HTMLVideoElement>(null);
  const hlsRef = useRef<any>(null);
  const mpegtsPlayerRef = useRef<any>(null);
  const statsIntervalRef = useRef<number | null>(null);
  const lastByteCountRef = useRef<number>(0);
  const lastFrameCountRef = useRef<number>(0);
  const lastDroppedCountRef = useRef<number>(0);
  const lastTimeRef = useRef<number>(0);

  const stopDetection = useCallback(() => {
    setIsDetecting(false);
    if (statsIntervalRef.current) {
      window.clearInterval(statsIntervalRef.current);
      statsIntervalRef.current = null;
    }
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }
    if (mpegtsPlayerRef.current) {
      mpegtsPlayerRef.current.unload();
      mpegtsPlayerRef.current.detachMediaElement();
      mpegtsPlayerRef.current.destroy();
      mpegtsPlayerRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.pause();
      videoRef.current.src = "";
      videoRef.current.load();
    }
    setInfo(prev => ({ ...prev, state: 'idle', resolution: '0x0', codec: 'N/A' }));
    setCurrentFps(0);
    setDroppedStats({ total: 0, rate: 0 });
  }, []);

  const updateStats = useCallback(() => {
    const video = videoRef.current;
    if (!video) return;

    const now = performance.now();
    const timeDiff = (now - lastTimeRef.current) / 1000; // in seconds
    if (timeDiff <= 0) return;
    
    // 1. Bitrate Calculation
    const currentBytes = (video as any).webkitVideoDecodedByteCount || 0;
    const byteDiff = currentBytes - lastByteCountRef.current;
    
    let bitrateKbps = 0;
    if (byteDiff > 0) {
      bitrateKbps = Math.round((byteDiff * 8) / timeDiff / 1000);
    }
    lastByteCountRef.current = currentBytes;

    // 2. Playback Quality (FPS & Dropped Frames)
    const quality = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
    if (quality) {
      const frameDiff = quality.totalVideoFrames - lastFrameCountRef.current;
      const fps = Math.max(0, Math.round(frameDiff / timeDiff));
      setCurrentFps(fps);
      lastFrameCountRef.current = quality.totalVideoFrames;

      const currentDropped = quality.droppedVideoFrames || 0;
      const droppedDiff = currentDropped - lastDroppedCountRef.current;
      const dropRate = Math.max(0, droppedDiff / timeDiff);
      
      setDroppedStats({
        total: currentDropped,
        rate: parseFloat(dropRate.toFixed(1))
      });
      lastDroppedCountRef.current = currentDropped;
    }

    lastTimeRef.current = now;

    // Update charts
    const timeLabel = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    setHistory(prev => {
      const next = [...prev, { time: timeLabel, bitrate: bitrateKbps }];
      return next.slice(-30);
    });

    // Update Resolution
    if (video.videoWidth > 0) {
      setInfo(prev => ({
        ...prev,
        resolution: `${video.videoWidth}x${video.videoHeight}`
      }));
    }
  }, []);

  const startDetection = () => {
    if (!streamUrl) return;
    let url = streamUrl.trim();
    
    stopDetection();
    setIsDetecting(true);
    setHistory([]);
    setCurrentFps(0);
    setDroppedStats({ total: 0, rate: 0 });
    setInfo({
      resolution: 'Detecting...',
      encoding: 'Detecting...',
      codec: 'Analyzing...',
      state: 'loading'
    });

    const video = videoRef.current;
    if (!video) return;

    lastByteCountRef.current = 0;
    lastFrameCountRef.current = 0;
    lastDroppedCountRef.current = 0;
    lastTimeRef.current = performance.now();

    // Protocol Translation Layer (Ensuring RTMP compatibility for web)
    // Most browsers require RTMP to be proxied to HTTP-FLV.
    if (url.startsWith('rtmp://')) {
      // Specifically for live-play.xhscdn.com or generic RTMP, 
      // we attempt to translate to HTTP-FLV which mpegts.js can handle.
      url = url.replace('rtmp://', 'http://') + '.flv';
    } else if (url.startsWith('rtsp://')) {
      setInfo(prev => ({ 
        ...prev, 
        state: 'error', 
        errorMessage: 'Direct RTSP is not supported. Please provide an HLS or HTTP-FLV gateway URL.' 
      }));
      setIsDetecting(false);
      return;
    }

    // Determine engine based on extension/protocol
    const isHls = url.includes('.m3u8') || url.includes('blob:');
    const isMpegTs = url.includes('.flv') || url.includes('.ts') || (url.startsWith('http') && !isHls); 

    if (Hls.isSupported() && isHls) {
      const hls = new Hls({ enableWorker: true, lowLatencyMode: true });
      hlsRef.current = hls;
      hls.on(Hls.Events.MANIFEST_PARSED, (_: any, data: any) => {
        const codecString = data.levels[0]?.videoCodec || 'H.264 (HLS)';
        setInfo(prev => ({ ...prev, codec: codecString, state: 'playing' }));
        video.play().catch(() => {});
      });
      hls.on(Hls.Events.ERROR, (_: any, data: any) => {
        if (data.fatal) {
          setInfo(prev => ({ ...prev, state: 'error', errorMessage: `HLS Error: ${data.details}` }));
          stopDetection();
        }
      });
      hls.loadSource(url);
      hls.attachMedia(video);
    } else if (mpegts.getFeatureList().mseLivePlayback && isMpegTs) {
      try {
        const player = mpegts.createPlayer({
          type: 'flv', // Assume FLV/TS for RTMP-bridge scenarios
          isLive: true,
          url: url,
          enableStashBuffer: false,
        });
        mpegtsPlayerRef.current = player;
        player.attachMediaElement(video);
        player.load();
        player.play().then(() => {
          setInfo(prev => ({ ...prev, codec: 'HTTP-FLV / RTMP Bridge', state: 'playing' }));
        }).catch((e: any) => {
          setInfo(prev => ({ ...prev, state: 'error', errorMessage: `Playback failed. The RTMP stream might require a valid HTTP gateway.` }));
          stopDetection();
        });
      } catch (e: any) {
        setInfo(prev => ({ ...prev, state: 'error', errorMessage: 'FLV engine failed to initialize.' }));
        stopDetection();
      }
    } else {
      video.src = url;
      video.oncanplay = () => {
        setInfo(prev => ({ ...prev, codec: 'Native Video Container', state: 'playing' }));
        video.play().catch(() => {});
      };
      video.onerror = () => {
        setInfo(prev => ({ ...prev, state: 'error', errorMessage: 'Stream unreachable or unsupported format.' }));
        stopDetection();
      };
    }

    statsIntervalRef.current = window.setInterval(updateStats, 1000);
  };

  useEffect(() => {
    return () => stopDetection();
  }, [stopDetection]);

  const currentBitrate = history.length > 0 ? history[history.length - 1].bitrate : 0;
  const isNetworkActive = isDetecting && currentBitrate > 0;

  return (
    <div className="min-h-screen flex flex-col p-4 md:p-8 space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="bg-blue-600 p-2 rounded-xl shadow-lg shadow-blue-900/40">
            <Activity className="w-8 h-8 text-white" />
          </div>
          <div>
            <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">
              StreamBitrate Pro
            </h1>
            <p className="text-slate-400 text-xs mt-0.5 uppercase tracking-widest font-bold">Protocol Agnostic Monitor</p>
          </div>
        </div>
        
        <div className="flex items-center gap-2 bg-slate-800/50 p-1.5 rounded-2xl border border-slate-700 w-full md:w-auto shadow-2xl backdrop-blur-md">
          <div className="flex-1 relative flex items-center">
            <Globe className="absolute left-3 w-4 h-4 text-slate-500" />
            <input 
              type="text" 
              placeholder="rtmp://, http://, or .m3u8 link..."
              value={streamUrl}
              onChange={(e) => setStreamUrl(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (isDetecting ? stopDetection() : startDetection())}
              className="bg-transparent border-none outline-none pl-10 pr-4 py-2 text-sm w-full md:w-96 text-slate-100 placeholder:text-slate-600 font-mono"
            />
          </div>
          <button 
            onClick={isDetecting ? stopDetection : startDetection}
            className={`flex items-center gap-2 px-6 py-2.5 rounded-xl font-bold transition-all shadow-lg active:scale-95 ${
              isDetecting 
                ? 'bg-red-500/10 text-red-400 border border-red-500/30 hover:bg-red-500/20' 
                : 'bg-blue-600 text-white hover:bg-blue-700 shadow-blue-600/20'
            }`}
          >
            {isDetecting ? <Square className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
            {isDetecting ? 'STOP' : 'ANALYZE'}
          </button>
        </div>
      </header>

      {/* Main Content Grid */}
      <main className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Player Container */}
          <div className="aspect-video bg-slate-950 rounded-3xl overflow-hidden border border-slate-800 shadow-[0_20px_50px_rgba(0,0,0,0.5)] relative group">
            <video 
              ref={videoRef} 
              className="w-full h-full object-contain"
              muted
              playsInline
            />
            {!isDetecting && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-900/80 backdrop-blur-sm">
                <div className="w-20 h-20 rounded-3xl bg-slate-800/50 flex items-center justify-center mb-6 border border-slate-700/50 rotate-3">
                  <Monitor className="w-10 h-10 text-slate-600 -rotate-3" />
                </div>
                <h2 className="text-xl font-bold text-slate-100 mb-1">Awaiting Stream Link</h2>
                <p className="text-slate-500 text-sm max-w-xs text-center px-4 leading-relaxed font-medium">
                  Enter a supported RTMP, HLS, or FLV URL to begin real-time telemetry extraction.
                </p>
              </div>
            )}
            {info.state === 'loading' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950/90 backdrop-blur-xl">
                <div className="relative">
                  <div className="w-16 h-16 border-4 border-blue-500/20 rounded-full"></div>
                  <div className="w-16 h-16 border-4 border-blue-500 border-t-transparent rounded-full animate-spin absolute inset-0"></div>
                </div>
                <p className="text-blue-400 text-xs font-black mt-6 tracking-[0.4em] uppercase animate-pulse">Syncing Buffers</p>
              </div>
            )}
            
            {/* Overlay indicators */}
            {isDetecting && info.state === 'playing' && (
              <div className="absolute top-4 left-4 flex gap-2">
                <div className="bg-black/60 backdrop-blur-md border border-white/10 rounded-full px-3 py-1 flex items-center gap-2">
                  <div className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse"></div>
                  <span className="text-[10px] font-black text-white tracking-widest uppercase">Live Decode</span>
                </div>
              </div>
            )}
          </div>

          {/* Chart Section */}
          <div className="bg-slate-800/20 border border-slate-800/60 rounded-3xl p-8 shadow-xl backdrop-blur-md">
            <div className="flex items-center justify-between mb-8">
              <div>
                <h3 className="text-xl font-bold text-slate-100 flex items-center gap-3">
                  <BarChart3 className="w-6 h-6 text-emerald-400" />
                  Network Throughput
                </h3>
                <p className="text-xs text-slate-500 mt-1 uppercase tracking-widest font-bold">Kilobits per second (kbps)</p>
              </div>
              <div className="flex gap-3">
                <div className="bg-slate-900/80 px-4 py-2 rounded-xl border border-slate-700 flex flex-col items-end">
                  <span className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Peak</span>
                  <span className="text-sm font-mono text-emerald-400">
                    {Math.max(...history.map(d => d.bitrate), 0)}
                  </span>
                </div>
              </div>
            </div>
            <div className="h-[320px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <defs>
                    <linearGradient id="colorBitrate" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.4}/>
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0}/>
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#334155" vertical={false} opacity={0.3} />
                  <XAxis dataKey="time" stroke="#475569" fontSize={10} tickLine={false} axisLine={false} />
                  <YAxis stroke="#475569" fontSize={10} tickLine={false} axisLine={false} />
                  <Tooltip 
                    contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '16px', fontSize: '11px', boxShadow: '0 20px 25px -5px rgb(0 0 0 / 0.1)' }}
                    itemStyle={{ color: '#10b981' }}
                  />
                  <Area type="monotone" dataKey="bitrate" stroke="#10b981" strokeWidth={3} fillOpacity={1} fill="url(#colorBitrate)" isAnimationActive={false} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

        {/* Intelligence Sidebar */}
        <div className="space-y-6">
          <div className="bg-slate-800/20 border border-slate-800/60 rounded-3xl p-6 shadow-xl backdrop-blur-md relative overflow-hidden group">
            {/* Dynamic Activity Indicator Animation */}
            {isNetworkActive && (
              <div className="absolute -right-8 -top-8 opacity-5 group-hover:opacity-10 transition-opacity">
                <Wifi className="w-40 h-40 text-emerald-400 animate-pulse" />
              </div>
            )}

            <div className="flex items-center justify-between mb-8">
              <h3 className="text-lg font-bold flex items-center gap-2 text-slate-100">
                <Info className="w-5 h-5 text-blue-400" />
                Stream Intelligence
              </h3>
              <div className={`flex items-center gap-2 bg-slate-900/60 px-3 py-1.5 rounded-full border ${isNetworkActive ? 'border-emerald-500/30' : 'border-slate-700'}`}>
                <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">Activity</span>
                {isNetworkActive ? (
                  <div className="pulse-active">
                    <div className="w-3 h-3 rounded-full bg-emerald-500 shadow-[0_0_12px_rgba(16,185,129,0.8)]"></div>
                  </div>
                ) : (
                  <div className="w-3 h-3 rounded-full bg-slate-700"></div>
                )}
              </div>
            </div>
            
            <div className="space-y-5">
              <div className="p-5 bg-slate-900/60 rounded-2xl border border-slate-700/50 hover:border-blue-500/30 transition-colors">
                <p className="text-[10px] text-slate-500 uppercase tracking-widest font-black mb-2">Display Geometry</p>
                <div className="flex items-center gap-3">
                  <div className="p-2 bg-blue-500/10 rounded-lg">
                    <Monitor className="w-5 h-5 text-blue-400" />
                  </div>
                  <p className="text-2xl font-mono font-bold text-slate-100">{info.resolution}</p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="p-5 bg-slate-900/60 rounded-2xl border border-slate-700/50">
                  <p className="text-[10px] text-slate-500 uppercase tracking-widest font-black mb-2">Frames / Sec</p>
                  <div className="flex items-center gap-2">
                    <Zap className={`w-5 h-5 ${currentFps > 0 ? 'text-yellow-400 animate-pulse' : 'text-slate-600'}`} />
                    <p className="text-2xl font-black text-slate-100 font-mono">{currentFps}</p>
                  </div>
                </div>
                <div className="p-5 bg-slate-900/60 rounded-2xl border border-slate-700/50">
                  <p className="text-[10px] text-slate-500 uppercase tracking-widest font-black mb-2">Dropped</p>
                  <div className="flex items-center gap-2">
                    <AlertTriangle className={`w-5 h-5 ${droppedStats.total > 0 ? 'text-orange-500' : 'text-slate-600'}`} />
                    <p className={`text-2xl font-black font-mono ${droppedStats.total > 0 ? 'text-orange-400' : 'text-slate-100'}`}>{droppedStats.total}</p>
                  </div>
                </div>
              </div>

              <div className="p-5 bg-slate-900/60 rounded-2xl border border-slate-700/50">
                <p className="text-[10px] text-slate-500 uppercase tracking-widest font-black mb-2">Active Codec Stack</p>
                <div className="flex items-center gap-3 overflow-hidden">
                  <div className="p-2 bg-amber-500/10 rounded-lg">
                    <Cpu className="w-5 h-5 text-amber-400 shrink-0" />
                  </div>
                  <p className="text-xs text-slate-300 truncate font-mono font-bold">{info.codec}</p>
                </div>
              </div>

              <div className={`p-6 rounded-2xl border transition-all duration-500 ${isNetworkActive ? 'bg-emerald-500/5 border-emerald-500/30' : 'bg-slate-900/60 border-slate-700/50'}`}>
                <p className={`text-[10px] uppercase tracking-widest font-black mb-2 flex items-center gap-2 ${isNetworkActive ? 'text-emerald-400' : 'text-slate-500'}`}>
                  <Radio className={`w-4 h-4 ${isNetworkActive ? 'animate-pulse' : ''}`} />
                  Bitrate Consumption
                </p>
                <div className="flex items-baseline gap-2">
                  <p className={`text-4xl font-black font-mono ${isNetworkActive ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {currentBitrate}
                  </p>
                  <p className="text-xs text-slate-500 font-bold tracking-widest uppercase">KBPS</p>
                </div>
              </div>

              {info.state === 'error' && (
                <div className="p-5 bg-red-500/10 rounded-2xl border border-red-500/30 flex items-start gap-4 animate-in slide-in-from-top-2 duration-300">
                  <div className="p-2 bg-red-500/20 rounded-lg">
                    <AlertCircle className="w-6 h-6 text-red-500" />
                  </div>
                  <div>
                    <p className="text-sm font-black text-red-400 uppercase tracking-widest">Protocol Fault</p>
                    <p className="text-xs text-red-300/80 leading-relaxed mt-1 font-medium">{info.errorMessage}</p>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-8 relative overflow-hidden">
            <h4 className="text-[10px] font-black text-blue-400/80 mb-6 flex items-center gap-2 uppercase tracking-[0.2em]">
              <Layers className="w-4 h-4" />
              Runtime Dependencies
            </h4>
            <div className="space-y-4">
              <div className="flex justify-between items-center text-[11px] font-bold">
                <span className="text-slate-500 uppercase tracking-wider">HLS.JS Engine</span>
                <span className="bg-blue-500/10 text-blue-400 px-2 py-0.5 rounded-md border border-blue-500/20">v1.5.0</span>
              </div>
              <div className="flex justify-between items-center text-[11px] font-bold">
                <span className="text-slate-500 uppercase tracking-wider">MPEGTS.JS</span>
                <span className="bg-emerald-500/10 text-emerald-400 px-2 py-0.5 rounded-md border border-emerald-500/20">ACTIVE</span>
              </div>
              <div className="flex justify-between items-center text-[11px] font-bold">
                <span className="text-slate-500 uppercase tracking-wider">Telemetry API</span>
                <span className="text-slate-400">ENABLED</span>
              </div>
            </div>
            
            <div className="mt-8 pt-6 border-t border-slate-800 flex justify-center">
               <div className="flex items-center gap-2 text-[9px] font-black text-slate-600 tracking-[0.3em] uppercase">
                 <div className="w-1 h-1 rounded-full bg-slate-700"></div>
                 Hardware Accelerated
                 <div className="w-1 h-1 rounded-full bg-slate-700"></div>
               </div>
            </div>
          </div>
        </div>
      </main>

      <footer className="mt-auto py-8 border-t border-slate-800/50 flex flex-col md:flex-row justify-between items-center gap-6 text-slate-600 text-[10px] uppercase tracking-[0.2em] font-black">
        <p>&copy; 2024 StreamBitrate Pro. Local Analysis Suite.</p>
        <div className="flex gap-8">
          <span className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${isDetecting ? 'bg-blue-500 shadow-[0_0_8px_rgba(59,130,246,0.5)]' : 'bg-slate-700'}`}></div>
            Pipeline Connected
          </span>
          <span className="flex items-center gap-2">
            <div className={`w-2 h-2 rounded-full ${isNetworkActive ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.5)] animate-pulse' : 'bg-slate-700'}`}></div>
            RX Telemetry ACTIVE
          </span>
        </div>
      </footer>
    </div>
  );
};

export default App;
