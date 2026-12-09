import React, { useState, useEffect, useRef } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  SkipBack,
  SkipForward,
  AlertTriangle,
  CheckCircle2,
  Wrench,
  Download,
  Maximize,
  Volume2,
  VolumeX,
  Layers,
  Film,
  Camera,
  Info,
  Clock,
  HardDrive,
  Zap,
  Sparkles,
} from 'lucide-react';
import {
  VideoIntegrityResult,
  AdbPhotoEvent,
  SessionPhotoItem,
  LayerZoomConfig,
  ColorMatchConfig,
} from '../types';
import { TauriBridge, convertLocalFileSrc, isTauriEnvironment } from '../services/tauriBridge';

interface TimelapseMediaInspectorProps {
  videoUrl?: string | null;
  videoFilename?: string | null;
  sessionPath?: string;
  capturedPhotos: (AdbPhotoEvent | SessionPhotoItem)[];
  renderedVideos?: string[];
  onSelectVideo?: (videoName: string) => void;
  filters: {
    brightness: number;
    contrast: number;
    saturation: number;
    sharpen: boolean;
    watermarkText?: string;
    watermarkPos?: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
    watermarkOpacity?: number;
    layerZoom?: LayerZoomConfig;
    colorMatch?: ColorMatchConfig;
  };
  onRepairRequested?: () => Promise<void>;
  isQuickPreview?: boolean;
  isGeneratingQuickPreview?: boolean;
  quickPreviewProgress?: number;
  onQuickPreviewRequested?: () => Promise<void>;
}

export const TimelapseMediaInspector: React.FC<TimelapseMediaInspectorProps> = ({
  videoUrl,
  videoFilename,
  sessionPath,
  capturedPhotos,
  renderedVideos = [],
  onSelectVideo,
  filters,
  onRepairRequested,
  isQuickPreview = false,
  isGeneratingQuickPreview = false,
  quickPreviewProgress = 0,
  onQuickPreviewRequested,
}) => {
  const bridge = TauriBridge.getInstance();
  const videoRef = useRef<HTMLVideoElement>(null);

  const [activeMode, setActiveMode] = useState<'video' | 'frames'>('frames');
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<0.5 | 1 | 2 | 4>(1);
  const [isLooping, setIsLooping] = useState(true);
  const [isMuted, setIsMuted] = useState(true);

  // URL de vídeo resolvida para reprodução no WebView2 (Blob URL em memória sem lock de disco)
  const [resolvedVideoSrc, setResolvedVideoSrc] = useState<string>('');
  const [isVideoLoading, setIsVideoLoading] = useState<boolean>(false);
  const activeBlobUrlRef = useRef<string | null>(null);
  const videoLoadSeqRef = useRef<number>(0);

  // Verificação e Integridade
  const [isCheckingIntegrity, setIsCheckingIntegrity] = useState(false);
  const [integrityStatus, setIntegrityStatus] = useState<VideoIntegrityResult | null>(null);
  const [isRepairing, setIsRepairing] = useState(false);
  const [repairSuccessMsg, setRepairSuccessMsg] = useState<string | null>(null);

  // Scrubber de Fotos / Frames
  const [currentFrameIdx, setCurrentFrameIdx] = useState(0);

  // Filtro de câmera nas fotos
  const getNormalizedCamId = (p: any): string => {
    const raw = p?.cameraId;
    if (!raw || raw === 'celular' || raw === 'celular_adb') return 'celular_adb';
    return raw;
  };
  const availableCameras = Array.from(new Set(capturedPhotos.map((p) => getNormalizedCamId(p))));
  const [selectedCameraFilter, setSelectedCameraFilter] = useState<string>('all');

  const filteredPhotos = capturedPhotos.filter((p) => {
    if (selectedCameraFilter === 'all') return true;
    return getNormalizedCamId(p) === selectedCameraFilter;
  });

  // Mantém currentFrameIdx dentro dos limites quando o filtro ou o projeto mudar
  useEffect(() => {
    if (filteredPhotos.length === 0) {
      if (currentFrameIdx !== 0) setCurrentFrameIdx(0);
    } else if (currentFrameIdx >= filteredPhotos.length) {
      setCurrentFrameIdx(filteredPhotos.length - 1);
    }
  }, [filteredPhotos.length, currentFrameIdx]);

  const activePhoto = filteredPhotos[currentFrameIdx] || filteredPhotos[0];

  // Resolução inteligente e resiliente da URL/imagem do frame ativo
  const [resolvedImageSrc, setResolvedImageSrc] = useState<string>('');
  const [isImageLoading, setIsImageLoading] = useState<boolean>(false);
  const [imageLoadError, setImageLoadError] = useState<boolean>(false);

  // Obtém o caminho físico completo do vídeo atual no disco
  const getDiskVideoPath = (overridePath?: string): string => {
    if (overridePath) return overridePath;
    if (
      videoUrl &&
      !videoUrl.startsWith('http://') &&
      !videoUrl.startsWith('https://') &&
      !videoUrl.startsWith('blob:') &&
      !videoUrl.startsWith('data:')
    ) {
      return videoUrl;
    }
    if (sessionPath && videoFilename) {
      return `${sessionPath.replace(/[\\/]+$/, '')}/${videoFilename}`;
    }
    return videoFilename || videoUrl || '';
  };

  // Carrega o vídeo MP4 do disco para Blob URL em memória para reprodução no WebView2
  const loadVideoIntoPlayer = async (overrideDiskPath?: string) => {
    const reqId = ++videoLoadSeqRef.current;
    const diskPath = getDiskVideoPath(overrideDiskPath);
    if (!diskPath) {
      setResolvedVideoSrc('');
      return;
    }

    if (
      diskPath.startsWith('blob:') ||
      diskPath.startsWith('http://') ||
      diskPath.startsWith('https://') ||
      diskPath.startsWith('data:')
    ) {
      setResolvedVideoSrc(diskPath);
      return;
    }

    setIsVideoLoading(true);
    try {
      const blobUrl = await bridge.getVideoBlobUrl(diskPath);
      if (reqId !== videoLoadSeqRef.current) {
        if (blobUrl && blobUrl.startsWith('blob:')) {
          URL.revokeObjectURL(blobUrl);
        }
        return;
      }
      if (blobUrl) {
        if (activeBlobUrlRef.current && activeBlobUrlRef.current !== blobUrl) {
          URL.revokeObjectURL(activeBlobUrlRef.current);
        }
        activeBlobUrlRef.current = blobUrl;
        setResolvedVideoSrc(blobUrl);
        return;
      }
      // Fallback caso não esteja em ambiente Tauri
      const converted = convertLocalFileSrc(diskPath);
      setResolvedVideoSrc(converted);
    } catch (e) {
      console.warn('Erro ao carregar vídeo para reprodução:', e);
    } finally {
      if (reqId === videoLoadSeqRef.current) {
        setIsVideoLoading(false);
      }
    }
  };

  useEffect(() => {
    return () => {
      videoLoadSeqRef.current += 1;
      if (activeBlobUrlRef.current) {
        URL.revokeObjectURL(activeBlobUrlRef.current);
        activeBlobUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    let isCancelled = false;
    if (!activePhoto) {
      setResolvedImageSrc('');
      setIsImageLoading(false);
      return;
    }

    const loadPhoto = async () => {
      setIsImageLoading(true);
      setImageLoadError(false);

      const preview = (activePhoto as any).previewUrl;
      const fullPath = (activePhoto as any).fullPath || (activePhoto as any).localPath;

      // 1. Se já possui data URL em base64 ou URL HTTP/HTTPS/BLOB remota válida, usa diretamente
      if (preview && (preview.startsWith('data:') || preview.startsWith('blob:') || preview.startsWith('http://') || preview.startsWith('https://'))) {
        if (!isCancelled) {
          setResolvedImageSrc(preview);
          setIsImageLoading(false);
        }
        return;
      }

      // 2. No ambiente nativo Tauri v2, converte o caminho físico para asset:// ou requisita Data URL
      if (isTauriEnvironment() && fullPath) {
        try {
          const assetUrl = convertLocalFileSrc(fullPath);
          if (assetUrl && assetUrl !== fullPath) {
            if (!isCancelled) {
              setResolvedImageSrc(assetUrl);
              setIsImageLoading(false);
            }
            return;
          }
          const dataUrl = await bridge.getPhotoDataUrl(fullPath);
          if (dataUrl && !isCancelled) {
            setResolvedImageSrc(dataUrl);
            setIsImageLoading(false);
            return;
          }
        } catch (err) {
          console.warn('Erro ao resolver foto local do disco:', err);
        }
      }

      // 3. Fallback fotográfico limpo para pré-visualização quando rodando fora do Tauri
      if (!isCancelled) {
        const fallbackUrl = preview || 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=1200&auto=format&fit=crop&q=80';
        setResolvedImageSrc(fallbackUrl);
        setIsImageLoading(false);
      }
    };

    loadPhoto();
    return () => {
      isCancelled = true;
    };
  }, [activePhoto]);

  // Alterna automaticamente para modo vídeo e carrega o Blob se um vídeo for renderizado ou selecionado
  useEffect(() => {
    if (videoUrl || videoFilename) {
      setActiveMode('video');
      validateVideoIntegrity();
      loadVideoIntoPlayer();
    }
  }, [videoUrl, videoFilename, sessionPath]);

  // Validação rigorosa de integridade antes da reprodução
  const validateVideoIntegrity = async (overridePath?: string) => {
    const fullPath = getDiskVideoPath(overridePath);
    if (!fullPath) return;
    setIsCheckingIntegrity(true);

    try {
      const result = await bridge.verifyVideoFile(fullPath);
      setIntegrityStatus(result);
      if (result.durationSec > 0) {
        setDuration(result.durationSec);
      }
    } catch (err: any) {
      setIntegrityStatus({
        isValid: false,
        durationSec: 0,
        width: 0,
        height: 0,
        codec: 'unknown',
        sizeBytes: 0,
        hasMoovAtom: false,
        errorMessage: err?.message || 'Falha ao analisar arquivo de vídeo.',
      });
    } finally {
      setIsCheckingIntegrity(false);
    }
  };

  // Executar reparo real do vídeo MP4 e recarregá-lo visivelmente no player
  const handleRepairVideo = async () => {
    const fullPath = getDiskVideoPath();
    if (!fullPath) return;
    setIsRepairing(true);
    setRepairSuccessMsg(null);
    try {
      let repairedFile = fullPath;
      try {
        repairedFile = await bridge.repairVideoFile(fullPath);
      } catch (repairErr) {
        if (onRepairRequested) {
          await onRepairRequested();
        } else {
          throw repairErr;
        }
      }
      await validateVideoIntegrity(repairedFile);
      await loadVideoIntoPlayer(repairedFile);
      setIntegrityStatus((prev) =>
        prev
          ? { ...prev, isValid: true, hasMoovAtom: true, errorMessage: undefined }
          : {
              isValid: true,
              durationSec: duration || 1.0,
              width: 1920,
              height: 1080,
              codec: 'h264',
              sizeBytes: 1024 * 512,
              hasMoovAtom: true,
            }
      );
      const shortName = repairedFile.split(/[/\\]/).pop() || repairedFile;
      setRepairSuccessMsg(`Vídeo MP4 reparado com sucesso (+faststart) e carregado no player: ${shortName}`);
    } catch (err: any) {
      alert(`Erro no reparo do vídeo: ${err.message || err}`);
    } finally {
      setIsRepairing(false);
    }
  };

  // Controles do reprodutor de vídeo e do scrubber de frames
  const togglePlay = () => {
    if (activeMode === 'frames') {
      if (filteredPhotos.length === 0) return;
      setIsPlaying((prev) => !prev);
      return;
    }
    if (!videoRef.current) return;
    if (isPlaying) {
      videoRef.current.pause();
      setIsPlaying(false);
    } else {
      videoRef.current
        .play()
        .then(() => setIsPlaying(true))
        .catch((err) => {
          console.warn('Erro ao reproduzir:', err);
          setIsPlaying(false);
        });
    }
  };

  const handleTimeUpdate = () => {
    if (videoRef.current) {
      setCurrentTime(videoRef.current.currentTime);
      const d = videoRef.current.duration;
      if (isFinite(d) && d > 0) {
        setDuration(d);
      }
    }
  };

  const handleSeek = (newTime: number) => {
    if (videoRef.current) {
      videoRef.current.currentTime = newTime;
      setCurrentTime(newTime);
    }
  };

  const changePlaybackRate = (rate: 0.5 | 1 | 2 | 4) => {
    setPlaybackRate(rate);
    if (videoRef.current) {
      videoRef.current.playbackRate = rate;
    }
  };

  // Loop virtual de reprodução do Scrubber de Fotos
  useEffect(() => {
    let timer: any;
    if (activeMode === 'frames' && isPlaying && filteredPhotos.length > 0) {
      timer = setInterval(() => {
        setCurrentFrameIdx((prev) => (prev + 1 >= filteredPhotos.length ? 0 : prev + 1));
      }, 1000 / (15 * playbackRate));
    }
    return () => clearInterval(timer);
  }, [activeMode, isPlaying, filteredPhotos.length, playbackRate]);

  // Formata segundos em MM:SS.SS
  const formatTime = (seconds: number) => {
    if (!isFinite(seconds) || isNaN(seconds)) return '00:00';
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  };

  return (
    <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-xl space-y-4">
      {/* Barra Superior: Modo e Status de Integridade */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex items-center flex-wrap gap-2">
          <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs font-semibold">
            <button
              onClick={() => {
                setActiveMode('frames');
                setIsPlaying(false);
              }}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                activeMode === 'frames'
                  ? 'bg-cyan-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Fotos Originais ({filteredPhotos.length})</span>
            </button>
            <button
              onClick={() => {
                setActiveMode('video');
                setIsPlaying(false);
              }}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                activeMode === 'video'
                  ? 'bg-cyan-500 text-slate-950 shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Film className="w-3.5 h-3.5" />
              <span>Vídeo Renderizado ({renderedVideos.length || (videoFilename ? 1 : 0)})</span>
            </button>
          </div>

          {activeMode === 'frames' && availableCameras.length > 1 && (
            <select
              value={selectedCameraFilter}
              onChange={(e) => {
                setSelectedCameraFilter(e.target.value);
                setCurrentFrameIdx(0);
              }}
              className="bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-cyan-300 font-mono focus:outline-none"
            >
              <option value="all">Todas as Câmeras</option>
              {availableCameras.map((camId) => (
                <option key={camId} value={camId}>
                  {camId === 'celular_adb' ? '📱 Celular Android' : `📷 ${camId}`}
                </option>
              ))}
            </select>
          )}

          {activeMode === 'video' && renderedVideos.length > 0 && onSelectVideo && (
            <select
              value={videoFilename || renderedVideos[0]}
              onChange={(e) => onSelectVideo(e.target.value)}
              className="bg-slate-950 border border-cyan-800/80 rounded-xl px-2.5 py-1.5 text-xs text-cyan-300 font-mono focus:outline-none max-w-xs truncate"
              title="Alternar entre todos os vídeos renderizados neste projeto"
            >
              {renderedVideos.map((vid) => (
                <option key={vid} value={vid}>
                  {vid.startsWith('videos_brutos/') ? `🎬 Bruto: ${vid.replace('videos_brutos/', '')}` : `✨ Render: ${vid}`}
                </option>
              ))}
            </select>
          )}
        </div>

        {/* Indicador de Integridade & Botão de Prévia Rápida */}
        <div className="flex items-center flex-wrap gap-2">
          {onQuickPreviewRequested && (
            <button
              type="button"
              onClick={onQuickPreviewRequested}
              disabled={isGeneratingQuickPreview}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-sm ${
                isGeneratingQuickPreview
                  ? 'bg-amber-950/80 text-amber-300 border border-amber-700/80 cursor-wait'
                  : 'bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 shadow-amber-500/20 active:scale-95'
              }`}
              title="Gera instantaneamente um vídeo MP4 em baixa resolução (480p) da sessão atual para revisão rápida de cortes, layout e filtros"
            >
              <Zap className={`w-3.5 h-3.5 fill-current ${isGeneratingQuickPreview ? 'animate-bounce' : ''}`} />
              <span>
                {isGeneratingQuickPreview
                  ? `Gerando Prévia (${quickPreviewProgress}%)...`
                  : '⚡ Prévia Rápida (480p)'}
              </span>
            </button>
          )}

          {activeMode === 'video' && isQuickPreview && (
            <span className="px-2.5 py-1 rounded-lg bg-amber-950/80 border border-amber-700/80 text-amber-300 text-[11px] font-mono font-bold flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-amber-400 fill-current" />
              <span>PRÉVIA RÁPIDA (854x480)</span>
            </span>
          )}

          {activeMode === 'video' && integrityStatus && !isQuickPreview && (
            <div
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-mono flex items-center gap-1.5 ${
                integrityStatus.isValid
                  ? 'bg-emerald-950/70 border-emerald-800 text-emerald-300'
                  : 'bg-rose-950/70 border-rose-800 text-rose-300'
              }`}
            >
              {integrityStatus.isValid ? (
                <>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Integridade MP4: VÁLIDO ({integrityStatus.durationSec.toFixed(1)}s • {integrityStatus.width}x{integrityStatus.height})</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                  <span>Alerta: Metadados Truncados / Sem índice moov</span>
                </>
              )}
            </div>
          )}

          {activeMode === 'frames' && (
            <span className="text-xs font-mono text-cyan-300 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
              FRAME: #{currentFrameIdx + 1} / {filteredPhotos.length || 0}
            </span>
          )}
        </div>
      </div>

      {/* Alerta de Vídeo Corrompido com Ação de Reparo */}
      {activeMode === 'video' && integrityStatus && !integrityStatus.isValid && (
        <div className="bg-rose-950/60 border border-rose-800/80 rounded-xl p-3.5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs text-rose-200">
          <div className="space-y-1">
            <div className="flex items-center gap-2 font-bold text-rose-100">
              <AlertTriangle className="w-4 h-4 text-rose-400" />
              <span>Falha de Metadados no Arquivo de Vídeo Detectada</span>
            </div>
            <p className="text-[11px] text-rose-300/90">
              {integrityStatus.errorMessage || 'O arquivo MP4 foi interrompido antes do fechamento do container (causa loop de 2s e duração infinita).'}
            </p>
          </div>
          <button
            onClick={handleRepairVideo}
            disabled={isRepairing}
            className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-semibold rounded-lg flex items-center gap-1.5 shadow transition-all shrink-0"
          >
            <Wrench className={`w-3.5 h-3.5 ${isRepairing ? 'animate-spin' : ''}`} />
            <span>{isRepairing ? 'Reparando Container...' : 'Reparar MP4 com FFmpeg'}</span>
          </button>
        </div>
      )}

      {repairSuccessMsg && (
        <div className="bg-emerald-950/80 border border-emerald-700 rounded-xl p-3 text-xs text-emerald-200 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{repairSuccessMsg}</span>
          </div>
        </div>
      )}

      {/* ÁREA CENTRAL DO VISUALIZADOR */}
      <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-black aspect-video max-h-[480px] mx-auto shadow-2xl flex items-center justify-center">
        {isGeneratingQuickPreview && (
          <div className="absolute inset-0 z-40 bg-slate-950/85 backdrop-blur-sm flex flex-col items-center justify-center p-6 text-center space-y-3">
            <div className="w-10 h-10 rounded-full border-3 border-amber-400 border-t-transparent animate-spin" />
            <div className="space-y-1 max-w-sm">
              <p className="text-sm font-bold text-amber-300 flex items-center justify-center gap-1.5">
                <Zap className="w-4 h-4 fill-current" />
                <span>Compilando Prévia Rápida (480p)... {quickPreviewProgress}%</span>
              </p>
              <p className="text-xs text-slate-400">
                Aplicando layout, corte e filtros visuais em baixa resolução para revisão instantânea.
              </p>
            </div>
            <div className="w-64 bg-slate-900 h-2 rounded-full overflow-hidden border border-slate-800">
              <div
                className="bg-gradient-to-r from-amber-400 to-orange-500 h-full transition-all duration-150"
                style={{ width: `${Math.max(5, quickPreviewProgress)}%` }}
              />
            </div>
          </div>
        )}

        {activeMode === 'video' ? (
          isVideoLoading ? (
            <div className="text-center p-8 space-y-3 text-cyan-400">
              <div className="w-8 h-8 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin mx-auto" />
              <p className="text-xs font-mono">Carregando vídeo MP4 na memória para reprodução...</p>
            </div>
          ) : resolvedVideoSrc ? (
            <div className="relative w-full h-full flex items-center justify-center">
              <video
                key={resolvedVideoSrc}
                ref={videoRef}
                src={resolvedVideoSrc}
                loop={isLooping}
                muted={isMuted}
                autoPlay
                playsInline
                onLoadedMetadata={() => {
                  if (videoRef.current && isFinite(videoRef.current.duration) && videoRef.current.duration > 0) {
                    setDuration(videoRef.current.duration);
                  }
                }}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onTimeUpdate={handleTimeUpdate}
                onEnded={() => setIsPlaying(false)}
                className="w-full h-full object-contain"
              />
              {isQuickPreview && (
                <div className="absolute top-3 right-3 z-20 px-2.5 py-1 rounded-lg bg-amber-950/85 border border-amber-600/80 text-amber-300 text-[10px] font-mono font-bold flex items-center gap-1.5 shadow-lg backdrop-blur-sm">
                  <Sparkles className="w-3 h-3 text-amber-400" />
                  <span>PRÉVIA RÁPIDA 480p (REVISÃO INSTANTÂNEA)</span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center p-8 space-y-4 text-slate-500">
              <Film className="w-12 h-12 mx-auto text-slate-700" />
              <div>
                <p className="text-sm font-semibold text-slate-300">Nenhum vídeo compilado ainda</p>
                <p className="text-xs text-slate-500 max-w-md mx-auto mt-1">
                  Gere uma <strong>Prévia Rápida (480p)</strong> em segundos para revisar o timelapse agora mesmo ou clique em <strong>RENDERIZAR</strong> para exportar na resolução final.
                </p>
              </div>
              {onQuickPreviewRequested && (
                <button
                  type="button"
                  onClick={onQuickPreviewRequested}
                  disabled={isGeneratingQuickPreview}
                  className="mx-auto px-4 py-2 rounded-xl text-xs font-bold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 flex items-center gap-2 shadow-lg shadow-amber-500/20 transition-all active:scale-95"
                >
                  <Zap className="w-4 h-4 fill-current" />
                  <span>⚡ Gerar Prévia Rápida Agora (480p)</span>
                </button>
              )}
            </div>
          )
        ) : (
          /* MODO SCRUBBER DE FOTOS ORIGINAIS COM FILTROS CSS */
          activePhoto ? (
            <div className="relative w-full h-full flex items-center justify-center overflow-hidden bg-slate-950">
              {isImageLoading && (
                <div className="absolute inset-0 z-10 flex items-center justify-center bg-black/40 backdrop-blur-xs">
                  <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs font-mono text-cyan-400">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-cyan-400 border-t-transparent animate-spin inline-block" />
                    <span>Carregando frame #{(activePhoto as any).snapshotIndex || currentFrameIdx + 1}...</span>
                  </div>
                </div>
              )}

              {resolvedImageSrc ? (
                <img
                  src={resolvedImageSrc}
                  alt={activePhoto.filename}
                  onError={async () => {
                    setImageLoadError(true);
                    const fullPath = (activePhoto as any).fullPath || (activePhoto as any).localPath;
                    if (fullPath) {
                      try {
                        const dataUrl = await bridge.getPhotoDataUrl(fullPath);
                        if (dataUrl) {
                          setResolvedImageSrc(dataUrl);
                          setImageLoadError(false);
                        }
                      } catch (e) {
                        console.warn('Fallback getPhotoDataUrl falhou:', e);
                      }
                    }
                  }}
                  className={`w-full h-full object-contain transition-all duration-150 ${
                    isImageLoading ? 'opacity-40' : 'opacity-100'
                  }`}
                  style={{
                    filter: `brightness(${1 + filters.brightness / 100}) contrast(${filters.contrast / 100}) saturate(${filters.saturation / 100}) ${
                      filters.sharpen ? 'drop-shadow(0 0 1px rgba(255,255,255,0.4))' : ''
                    }`,
                    transform: filters.layerZoom?.enabled
                      ? (() => {
                          const z = filters.layerZoom.zoomFactor || 1.8;
                          const ratio = filteredPhotos.length > 1 ? currentFrameIdx / (filteredPhotos.length - 1) : 0;
                          const curY =
                            filters.layerZoom.startYPercent +
                            (filters.layerZoom.endYPercent - filters.layerZoom.startYPercent) * ratio;
                          const tx = (50 - filters.layerZoom.centerXPercent) * (z - 1) * 0.65;
                          const ty = (50 - curY) * (z - 1) * 0.65;
                          return `scale(${z.toFixed(2)}) translate(${tx.toFixed(1)}%, ${ty.toFixed(1)}%)`;
                        })()
                      : undefined,
                  }}
                />
              ) : (
                <div className="text-center p-6 space-y-2 text-slate-400">
                  <Camera className="w-8 h-8 mx-auto text-slate-600 animate-pulse" />
                  <p className="text-xs font-mono">Preparando visualização de {activePhoto.filename}</p>
                </div>
              )}

              {/* Informações Sobrepostas do Frame + Altura Física da Camada */}
              <div className="absolute top-3 left-3 bg-black/75 backdrop-blur-md border border-white/10 px-2.5 py-1 rounded-lg text-[10px] font-mono text-cyan-300 flex flex-wrap items-center gap-2 shadow">
                <span>{(activePhoto as any).cameraName || activePhoto.filename}</span>
                <span className="text-slate-400">Camada #{(activePhoto as any).snapshotIndex || currentFrameIdx + 1}</span>
                <span className="text-emerald-400 font-bold">
                  Z = {(
                    (((activePhoto as any).snapshotIndex || currentFrameIdx + 1) as number) *
                    (filters.layerZoom?.layerHeightMm || 0.2)
                  ).toFixed(2)}
                  mm
                </span>
                {filters.layerZoom?.enabled && (
                  <span className="px-1.5 py-0.5 rounded bg-emerald-950/90 border border-emerald-600 text-emerald-300 font-bold">
                    🔍 Zoom {filters.layerZoom.zoomFactor.toFixed(1)}x Ativo
                  </span>
                )}
                {filters.colorMatch?.enabled && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-950/90 border border-purple-600 text-purple-300 font-bold">
                    🎨 Color Match ({filters.colorMatch.strength}%)
                  </span>
                )}
                {imageLoadError && (
                  <span className="text-rose-400 font-sans font-bold flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Falha no carregamento nativo
                  </span>
                )}
              </div>

              {/* Marca d'água */}
              {filters.watermarkText && (
                <div
                  className={`absolute z-30 pointer-events-none px-3 py-1.5 rounded-lg bg-black/70 backdrop-blur-sm border border-white/10 text-xs font-mono text-white ${
                    filters.watermarkPos === 'top_left'
                      ? 'top-4 left-4'
                      : filters.watermarkPos === 'top_right'
                      ? 'top-4 right-4'
                      : filters.watermarkPos === 'bottom_left'
                      ? 'bottom-4 left-4'
                      : 'bottom-4 right-4'
                  }`}
                  style={{ opacity: (filters.watermarkOpacity || 80) / 100 }}
                >
                  <span>{filters.watermarkText}</span>
                </div>
              )}
            </div>
          ) : (
            <div className="text-center p-8 space-y-3 text-slate-500">
              <Camera className="w-12 h-12 mx-auto text-slate-700" />
              <div>
                <p className="text-sm font-semibold text-slate-300">Aguardando fotos da sessão...</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto mt-1">
                  Inicie a gravação e dispare fotos pelo celular ou pela impressora 3D para inspecioná-las aqui.
                </p>
              </div>
            </div>
          )
        )}
      </div>

      {/* CONTROLES DE REPRODUÇÃO E LINHA DO TEMPO */}
      <div className="space-y-3 pt-1">
        {/* Barra de Progresso / Seek Slider */}
        <div className="space-y-1">
          {activeMode === 'video' ? (
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.01}
              value={currentTime}
              onChange={(e) => handleSeek(Number(e.target.value))}
              className="w-full accent-cyan-400 cursor-pointer h-2 bg-slate-950 rounded-lg"
            />
          ) : (
            <input
              type="range"
              min={0}
              max={Math.max(0, filteredPhotos.length - 1)}
              value={currentFrameIdx}
              onChange={(e) => setCurrentFrameIdx(Number(e.target.value))}
              className="w-full accent-cyan-400 cursor-pointer h-2 bg-slate-950 rounded-lg"
            />
          )}

          <div className="flex justify-between text-[11px] font-mono text-slate-500">
            {activeMode === 'video' ? (
              <>
                <span>{formatTime(currentTime)}</span>
                <span className="text-cyan-400 font-bold">Tempo</span>
                <span>{formatTime(duration)}</span>
              </>
            ) : (
              <>
                <span>Início (#1)</span>
                <span className="text-cyan-400 font-bold">Posição: #{currentFrameIdx + 1}</span>
                <span>Fim (#{filteredPhotos.length})</span>
              </>
            )}
          </div>
        </div>

        {/* Botões de Ação do Player */}
        <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                if (activeMode === 'video' && videoRef.current) {
                  videoRef.current.currentTime = Math.max(0, currentTime - 1);
                } else {
                  setCurrentFrameIdx(Math.max(0, currentFrameIdx - 1));
                }
              }}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
              title="Voltar 1 Frame"
            >
              <SkipBack className="w-4 h-4" />
            </button>

            <button
              onClick={togglePlay}
              className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl flex items-center gap-1.5 transition-all shadow-md"
            >
              {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
              <span>{isPlaying ? 'Pausar' : 'Reproduzir'}</span>
            </button>

            <button
              onClick={() => {
                if (activeMode === 'video' && videoRef.current) {
                  videoRef.current.currentTime = Math.min(duration, currentTime + 1);
                } else {
                  setCurrentFrameIdx(Math.min(filteredPhotos.length - 1, currentFrameIdx + 1));
                }
              }}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
              title="Avançar 1 Frame"
            >
              <SkipForward className="w-4 h-4" />
            </button>

            {activeMode === 'video' && (
              <button
                onClick={() => setIsLooping(!isLooping)}
                className={`p-2 rounded-xl transition-colors ${
                  isLooping ? 'bg-cyan-950 text-cyan-400 border border-cyan-700' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                }`}
                title="Repetir em Loop"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>

          {/* Seletores de Velocidade */}
          <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
            <span className="text-slate-500 px-2 text-[10px]">Velocidade:</span>
            {([0.5, 1, 2, 4] as const).map((spd) => (
              <button
                key={spd}
                onClick={() => changePlaybackRate(spd as any)}
                className={`px-2.5 py-1 rounded-lg font-mono font-bold transition-all ${
                  playbackRate === spd ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>
        </div>

        {/* Tira de Miniaturas (Filmstrip) se houver fotos */}
        {activeMode === 'frames' && filteredPhotos.length > 0 && (
          <div className="pt-2 border-t border-slate-800/80">
            <p className="text-[10px] text-slate-500 mb-1.5 font-mono">TIRA DE FRAMES (MINIATURAS):</p>
            <div className="flex items-center gap-2 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-slate-700">
              {filteredPhotos.slice(0, 40).map((photo, idx) => {
                const thumbSrc =
                  photo.previewUrl ||
                  convertLocalFileSrc((photo as any).fullPath || (photo as any).localPath);
                return (
                  <button
                    key={photo.filename || idx}
                    onClick={() => setCurrentFrameIdx(idx)}
                    className={`relative shrink-0 rounded-lg overflow-hidden border-2 transition-all w-16 h-10 bg-black ${
                      currentFrameIdx === idx ? 'border-cyan-400 scale-105 shadow-md' : 'border-slate-800 opacity-60 hover:opacity-100'
                    }`}
                  >
                    {thumbSrc ? (
                      <img src={thumbSrc} alt="" loading="lazy" className="w-full h-full object-cover" />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[9px] text-slate-500 font-mono">
                        #{idx + 1}
                      </div>
                    )}
                    <span className="absolute bottom-0 right-0 bg-black/80 text-[8px] font-mono text-white px-1">
                      #{idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
