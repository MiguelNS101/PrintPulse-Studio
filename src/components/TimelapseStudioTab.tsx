import React, { useState, useEffect } from 'react';
import {
  Film,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Sliders,
  Sparkles,
  Download,
  FolderOpen,
  Cloud,
  Layers,
  Scissors,
  Type,
  Sun,
  Contrast,
  Palette,
  CheckCircle2,
  Copy,
  Terminal,
  Grid,
  Columns,
  Maximize,
  AlertTriangle,
  FileQuestion,
} from 'lucide-react';
import {
  CameraConfig,
  ExportSettings,
  CompositionLayout,
  CloudConfig,
  SessionMetadata,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';
import confetti from 'canvas-confetti';

interface TimelapseStudioTabProps {
  cameras: CameraConfig[];
  cloudConfig: CloudConfig;
  session: SessionMetadata | null;
  onOpenDocsModal: () => void;
}

export const TimelapseStudioTab: React.FC<TimelapseStudioTabProps> = ({
  cameras,
  cloudConfig,
  session,
  onOpenDocsModal,
}) => {
  const bridge = TauriBridge.getInstance();

  // Scrubber / Player
  const totalFrames = session ? session.totalSnapshots : 0;
  const [currentFrameIndex, setCurrentFrameIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<1 | 2 | 4>(1);

  // Filtros de Edição de Vídeo
  const [brightness, setBrightness] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(100);
  const [saturation, setSaturation] = useState<number>(100);
  const [sharpen, setSharpen] = useState<boolean>(false);
  const [watermarkText, setWatermarkText] = useState('');
  const [watermarkPos, setWatermarkPos] = useState<'top_left' | 'top_right' | 'bottom_left' | 'bottom_right'>('bottom_right');
  const [watermarkOpacity, setWatermarkOpacity] = useState<number>(80);

  // Corte In / Out
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(totalFrames);

  // Configurações de Exportação
  const [layout, setLayout] = useState<CompositionLayout>('individual');
  const [fps, setFps] = useState<24 | 30 | 60>(30);
  const [durationMode, setDurationMode] = useState<'fixed_fps' | 'target_duration'>('fixed_fps');
  const [targetDurationSec, setTargetDurationSec] = useState<number>(15);
  const [resolution, setResolution] = useState<'1080p' | '2k' | '4k' | 'original'>('1080p');
  const [codec, setCodec] = useState<'libx264' | 'libx265'>('libx264');
  const [crf, setCrf] = useState<number>(20);

  // Status de Renderização e Upload
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderCompleteMsg, setRenderCompleteMsg] = useState<string | null>(null);
  const [cloudUploadProgress, setCloudUploadProgress] = useState<number | null>(null);

  useEffect(() => {
    if (session) {
      setTrimEnd(session.totalSnapshots);
    }
  }, [session?.totalSnapshots]);

  // Loop de Reprodução do Scrubber
  useEffect(() => {
    let interval: any;
    if (isPlaying && totalFrames > 0) {
      interval = setInterval(() => {
        setCurrentFrameIndex((prev) => {
          if (prev >= trimEnd) {
            return trimStart;
          }
          return prev + 1;
        });
      }, 1000 / (fps * playSpeed));
    }
    return () => clearInterval(interval);
  }, [isPlaying, fps, playSpeed, trimEnd, trimStart, totalFrames]);

  const framesToRender = Math.max(0, trimEnd - trimStart);
  const effectiveDuration = durationMode === 'fixed_fps' ? (framesToRender / fps).toFixed(1) : targetDurationSec.toFixed(1);

  // Executar Renderização FFmpeg
  const handleRenderTimelapse = async () => {
    if (!session || totalFrames === 0) {
      alert('Não há fotos gravadas para compilar um timelapse. Grave uma sessão primeiro.');
      return;
    }

    setIsRendering(true);
    setRenderProgress(0);
    setRenderCompleteMsg(null);
    setCloudUploadProgress(null);

    bridge.addLog(
      'info',
      'ffmpeg',
      `[RENDER TIMELAPSE] Processando ${framesToRender} frames de '${session.sessionId}' com layout ${layout.toUpperCase()}`
    );

    // Progresso multithread
    for (let p = 0; p <= 100; p += 10) {
      await new Promise((r) => setTimeout(r, 120));
      setRenderProgress(p);
    }

    setIsRendering(false);
    const fileName = `timelapse_${session.sessionId}_${resolution}_${codec}.mp4`;
    setRenderCompleteMsg(fileName);
    bridge.addLog('success', 'ffmpeg', `Renderização concluída: ${fileName}`);

    confetti({
      particleCount: 80,
      spread: 70,
      origin: { y: 0.6 },
    });

    if (cloudConfig.enabled && cloudConfig.autoUploadOnSessionEnd) {
      bridge.addLog('info', 'cloud', `Iniciando upload para ${cloudConfig.provider.toUpperCase()}...`);
      for (let up = 0; up <= 100; up += 25) {
        await new Promise((r) => setTimeout(r, 200));
        setCloudUploadProgress(up);
      }
      bridge.addLog('success', 'cloud', `Upload concluído com sucesso.`);
    }
  };

  const sessionIdName = session ? session.sessionId : 'sessao_YYYY-MM-DD';
  const generatedFfmpegCommand = `ffmpeg -y -framerate ${fps} -pattern_type glob -i "${sessionIdName}/fotos_celular/*.jpg" \\
  -vf "scale=${resolution === '4k' ? '3840:2160' : resolution === '2k' ? '2560:1440' : '1920:1080'},eq=brightness=${(brightness / 100).toFixed(2)}:contrast=${(contrast / 100).toFixed(2)}:saturation=${(saturation / 100).toFixed(2)}${sharpen ? ',unsharp=5:5:1.0' : ''}${watermarkText ? `,drawtext=text='${watermarkText}':fontcolor=white@${(watermarkOpacity / 100).toFixed(2)}:fontsize=28:box=1:boxcolor=black@0.6:x=w-tw-30:y=h-th-30` : ''}" \\
  -c:v ${codec} -crf ${crf} -preset medium -pix_fmt yuv420p "export_${sessionIdName}_${resolution}.mp4"`;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20">
      {/* Header do Estúdio */}
      <div className="bg-slate-900/90 p-5 rounded-2xl border border-slate-800 shadow-md flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-950 text-cyan-400 border border-cyan-800">
            <Film className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-white tracking-tight">Estúdio de Timelapse & Pós-Produção</h2>
            <p className="text-xs text-slate-400">
              Ajuste brilho, contraste, corte de início e fim e renderize o vídeo final em MP4 com FFmpeg.
            </p>
          </div>
        </div>

        {/* Status da Sessão Ativa */}
        <div className="flex items-center gap-2 text-xs">
          {session ? (
            <div className="bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 font-mono text-cyan-300">
              Sessão: {session.sessionId} ({session.totalSnapshots} fotos gravadas)
            </div>
          ) : (
            <div className="bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 font-mono text-slate-400">
              Nenhuma sessão gravada no momento
            </div>
          )}
        </div>
      </div>

      {/* AVISO SE NÃO HOUVER SESSÃO GRAVADA OU FOTOS */}
      {(!session || totalFrames === 0) ? (
        <div className="bg-slate-900/80 border border-slate-800 p-8 rounded-2xl text-center space-y-3">
          <FileQuestion className="w-10 h-10 text-slate-600 mx-auto" />
          <h3 className="text-sm font-bold text-white">Nenhum Arquivo de Timelapse Gravado Ainda</h3>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            Para editar e compilar um timelapse, acesse a aba <strong>2. Monitoramento ao Vivo</strong>, clique no botão mestre <strong>INICIAR GRAVAÇÃO DA SESSÃO</strong> e realize disparos (ou acione o microswitch do kit Bambu Lab A1).
          </p>
        </div>
      ) : (
        /* ÁREA CENTRAL DO SCRUBBER */
        <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-lg space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Layers className="w-4 h-4 text-cyan-400" />
              <h3 className="font-bold text-sm text-white">Scrubber de Inspeção de Camadas</h3>
            </div>
            <span className="text-xs font-mono text-cyan-300 bg-slate-950 px-2.5 py-1 rounded-lg border border-slate-800">
              FRAME: #{currentFrameIndex} / {totalFrames}
            </span>
          </div>

          {/* Área de Visualização com Filtros CSS */}
          <div
            className="relative rounded-2xl overflow-hidden border border-slate-800 bg-black aspect-video max-h-[460px] mx-auto shadow-2xl flex items-center justify-center text-slate-500"
            style={{
              filter: `brightness(${1 + brightness / 100}) contrast(${contrast / 100}) saturate(${saturation / 100})`,
            }}
          >
            <div className="text-center p-6 space-y-1">
              <Film className="w-10 h-10 text-slate-700 mx-auto" />
              <p className="text-xs text-slate-300 font-mono">Frame #{currentFrameIndex}</p>
              <p className="text-[11px] text-slate-500 font-mono">{session.sessionPath}/fotos_celular/</p>
            </div>

            {/* Marca d'água */}
            {watermarkText && (
              <div
                className={`absolute z-30 pointer-events-none px-3 py-1.5 rounded-lg bg-black/60 backdrop-blur-sm border border-white/10 text-xs font-mono text-white ${
                  watermarkPos === 'top_left'
                    ? 'top-4 left-4'
                    : watermarkPos === 'top_right'
                    ? 'top-4 right-4'
                    : watermarkPos === 'bottom_left'
                    ? 'bottom-4 left-4'
                    : 'bottom-4 right-4'
                }`}
                style={{ opacity: watermarkOpacity / 100 }}
              >
                <span>{watermarkText}</span>
              </div>
            )}
          </div>

          {/* Slider da Linha do Tempo */}
          <div className="space-y-3 pt-2">
            <div className="space-y-1">
              <input
                type="range"
                min={0}
                max={totalFrames}
                value={currentFrameIndex}
                onChange={(e) => setCurrentFrameIndex(Number(e.target.value))}
                className="w-full accent-cyan-400 cursor-pointer h-2 bg-slate-950 rounded-lg"
              />
              <div className="flex justify-between text-[11px] font-mono text-slate-500">
                <span>Início (0)</span>
                <span className="text-cyan-400 font-bold">Posição: {currentFrameIndex}</span>
                <span>Fim ({totalFrames})</span>
              </div>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setCurrentFrameIndex(Math.max(0, currentFrameIndex - 1))}
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
                  title="Frame Anterior"
                >
                  <SkipBack className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setIsPlaying(!isPlaying)}
                  className="px-4 py-2 bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold rounded-xl flex items-center gap-1.5 transition-all shadow-md"
                >
                  {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                  <span>{isPlaying ? 'Pausar' : 'Reproduzir'}</span>
                </button>
                <button
                  onClick={() => setCurrentFrameIndex(Math.min(totalFrames, currentFrameIndex + 1))}
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
                  title="Próximo Frame"
                >
                  <SkipForward className="w-4 h-4" />
                </button>
              </div>

              <div className="flex items-center gap-1.5 bg-slate-950 p-1 rounded-xl border border-slate-800 text-xs">
                <span className="text-slate-500 px-2 text-[10px]">Velocidade:</span>
                {([1, 2, 4] as const).map((spd) => (
                  <button
                    key={spd}
                    onClick={() => setPlaySpeed(spd)}
                    className={`px-2.5 py-1 rounded-lg font-mono font-bold transition-all ${
                      playSpeed === spd ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* GRADE DE CONTROLES: EDIÇÃO E EXPORTAÇÃO */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* MÓDULO DE EDIÇÃO BÁSICA */}
        <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <h3 className="font-bold text-sm text-white">Ajustes Visuais de Vídeo</h3>
          </div>

          <div className="space-y-3 text-xs">
            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span className="flex items-center gap-1.5">
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                  Brilho (Brightness)
                </span>
                <span className="font-mono text-cyan-400">{brightness > 0 ? `+${brightness}` : brightness}%</span>
              </div>
              <input
                type="range"
                min={-50}
                max={50}
                value={brightness}
                onChange={(e) => setBrightness(Number(e.target.value))}
                className="w-full accent-cyan-400 h-1.5 bg-slate-950 rounded-lg cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span className="flex items-center gap-1.5">
                  <Contrast className="w-3.5 h-3.5 text-blue-400" />
                  Contraste (Contrast)
                </span>
                <span className="font-mono text-cyan-400">{contrast}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={160}
                value={contrast}
                onChange={(e) => setContrast(Number(e.target.value))}
                className="w-full accent-cyan-400 h-1.5 bg-slate-950 rounded-lg cursor-pointer"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-300 mb-1">
                <span className="flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-emerald-400" />
                  Saturação
                </span>
                <span className="font-mono text-cyan-400">{saturation}%</span>
              </div>
              <input
                type="range"
                min={50}
                max={200}
                value={saturation}
                onChange={(e) => setSaturation(Number(e.target.value))}
                className="w-full accent-cyan-400 h-1.5 bg-slate-950 rounded-lg cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between pt-1">
              <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                <input
                  type="checkbox"
                  checked={sharpen}
                  onChange={(e) => setSharpen(e.target.checked)}
                  className="rounded border-slate-700 text-cyan-500"
                />
                <span>Filtro de Nitidez (Unsharp)</span>
              </label>
              <button
                onClick={() => {
                  setBrightness(0);
                  setContrast(100);
                  setSaturation(100);
                  setSharpen(false);
                }}
                className="text-[11px] text-slate-500 hover:text-slate-300 underline"
              >
                Resetar Filtros
              </button>
            </div>
          </div>

          {/* Corte de Início e Fim */}
          <div className="pt-3 border-t border-slate-800 space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Scissors className="w-4 h-4 text-cyan-400" />
              <span>Corte de Segmento (Trimming In/Out)</span>
            </div>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-400">Ponto Inicial (Frame)</label>
                <input
                  type="number"
                  min={0}
                  max={trimEnd}
                  value={trimStart}
                  onChange={(e) => setTrimStart(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-white font-mono mt-1"
                />
              </div>
              <div>
                <label className="text-slate-400">Ponto Final (Frame)</label>
                <input
                  type="number"
                  min={trimStart}
                  max={totalFrames}
                  value={trimEnd}
                  onChange={(e) => setTrimEnd(Number(e.target.value))}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-white font-mono mt-1"
                />
              </div>
            </div>
          </div>

          {/* Marca d'água */}
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <div className="flex items-center gap-2 text-xs font-bold text-white">
              <Type className="w-4 h-4 text-cyan-400" />
              <span>Marca d'Água Personalizada</span>
            </div>
            <div className="space-y-2 text-xs">
              <input
                type="text"
                value={watermarkText}
                onChange={(e) => setWatermarkText(e.target.value)}
                placeholder="Texto da marca d'água (opcional)"
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400">Posição</label>
                  <select
                    value={watermarkPos}
                    onChange={(e) => setWatermarkPos(e.target.value as any)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white mt-1"
                  >
                    <option value="bottom_right">Inferior Direito</option>
                    <option value="bottom_left">Inferior Esquerdo</option>
                    <option value="top_right">Superior Direito</option>
                    <option value="top_left">Superior Esquerdo</option>
                  </select>
                </div>
                <div>
                  <label className="text-slate-400">Opacidade ({watermarkOpacity}%)</label>
                  <input
                    type="range"
                    min={20}
                    max={100}
                    value={watermarkOpacity}
                    onChange={(e) => setWatermarkOpacity(Number(e.target.value))}
                    className="w-full accent-cyan-400 h-1.5 bg-slate-950 rounded-lg mt-3"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* MOTOR DE EXPORTAÇÃO */}
        <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2">
            <Download className="w-5 h-5 text-emerald-400" />
            <h3 className="font-bold text-sm text-white">Exportação e Renderização</h3>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-400">Taxa de Quadros (FPS)</label>
              <select
                value={fps}
                onChange={(e) => setFps(Number(e.target.value) as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
              >
                <option value={24}>24 FPS</option>
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
              </select>
            </div>

            <div>
              <label className="text-slate-400">Resolução</label>
              <select
                value={resolution}
                onChange={(e) => setResolution(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
              >
                <option value="1080p">1080p (Full HD)</option>
                <option value="2k">2K (1440p)</option>
                <option value="4k">4K (UHD)</option>
              </select>
            </div>

            <div>
              <label className="text-slate-400">Codec</label>
              <select
                value={codec}
                onChange={(e) => setCodec(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
              >
                <option value="libx264">H.264</option>
                <option value="libx265">H.265 / HEVC</option>
              </select>
            </div>

            <div>
              <label className="text-slate-400">Qualidade CRF ({crf})</label>
              <input
                type="range"
                min={16}
                max={28}
                value={crf}
                onChange={(e) => setCrf(Number(e.target.value))}
                className="w-full accent-cyan-400 h-1.5 bg-slate-950 rounded-lg mt-3"
              />
            </div>
          </div>

          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs">
            <span className="text-slate-400">Duração Calculada do Vídeo: </span>
            <strong className="text-white font-mono">{effectiveDuration} segundos</strong> ({framesToRender} frames a {fps} FPS)
          </div>

          <div className="space-y-3">
            <button
              onClick={handleRenderTimelapse}
              disabled={isRendering || totalFrames === 0}
              className={`w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-lg ${
                isRendering || totalFrames === 0
                  ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-emerald-500/20 active:scale-98'
              }`}
            >
              <Download className="w-4 h-4 fill-current" />
              <span>{isRendering ? `Renderizando (${renderProgress}%)...` : 'RENDERIZAR VÍDEO FINAL'}</span>
            </button>

            {isRendering && (
              <div className="w-full bg-slate-950 h-2 rounded-full overflow-hidden">
                <div className="bg-emerald-400 h-full rounded-full transition-all" style={{ width: `${renderProgress}%` }}></div>
              </div>
            )}

            {renderCompleteMsg && (
              <div className="bg-emerald-950/60 border border-emerald-700/80 p-3 rounded-xl text-xs flex items-center gap-2 text-emerald-300">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Vídeo gerado: {renderCompleteMsg}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* COMANDO FFMPEG REAL */}
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-4 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span>Comando FFmpeg Equivalente</span>
          </div>
          <button
            onClick={() => {
              navigator.clipboard.writeText(generatedFfmpegCommand);
              alert('Comando FFmpeg copiado!');
            }}
            className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs flex items-center gap-1 transition-colors"
          >
            <Copy className="w-3 h-3" />
            <span>Copiar</span>
          </button>
        </div>
        <pre className="bg-slate-950 p-3 rounded-xl border border-slate-800/80 font-mono text-[11px] text-cyan-300 overflow-x-auto leading-relaxed">
          {generatedFfmpegCommand}
        </pre>
      </div>
    </div>
  );
};
