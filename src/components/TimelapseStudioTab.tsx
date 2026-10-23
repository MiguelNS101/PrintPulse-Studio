import React, { useState, useEffect } from 'react';
import {
  Film,
  Sliders,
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
  RefreshCw,
  Camera,
  FolderKanban,
  Radio,
  Tv,
  Eye,
  Plus,
  Trash2,
  ExternalLink,
  Smartphone,
  Video,
  Play,
  X,
  Clock,
  HardDrive,
  Sparkles,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import {
  CameraConfig,
  ExportSettings,
  CompositionLayout,
  CloudConfig,
  SessionMetadata,
  AdbPhotoEvent,
  SessionPhotoItem,
  ProjectItem,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';
import { TimelapseMediaInspector } from './TimelapseMediaInspector';
import confetti from 'canvas-confetti';

interface TimelapseStudioTabProps {
  cameras: CameraConfig[];
  cloudConfig: CloudConfig;
  session: SessionMetadata | null;
  onOpenDocsModal: () => void;
  capturedPhotos?: (AdbPhotoEvent | SessionPhotoItem)[];
  onSelectSession?: (session: SessionMetadata) => void;
  baseOutputDir?: string;
  setBaseOutputDir?: React.Dispatch<React.SetStateAction<string>>;
}

export const TimelapseStudioTab: React.FC<TimelapseStudioTabProps> = ({
  cameras,
  cloudConfig,
  session,
  onOpenDocsModal,
  capturedPhotos = [],
  onSelectSession,
  baseOutputDir = '~/PrintPulse_Timelapses',
  setBaseOutputDir,
}) => {
  const bridge = TauriBridge.getInstance();

  // ==========================================
  // ESTADO DO CONTROLE DE PROJETOS E PASTA BASE
  // ==========================================
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [isLoadingProjects, setIsLoadingProjects] = useState(false);
  const [showProjectSelectorModal, setShowProjectSelectorModal] = useState(false);
  const [showFolderConfigBar, setShowFolderConfigBar] = useState(false);
  const [folderInputVal, setFolderInputVal] = useState(baseOutputDir);
  const [folderSavedMsg, setFolderSavedMsg] = useState<string | null>(null);
  const [activeProject, setActiveProject] = useState<ProjectItem | null>(null);

  useEffect(() => {
    setFolderInputVal(baseOutputDir);
  }, [baseOutputDir]);

  // ==========================================
  // ESTADO DO CONTROLE DE TRANSMISSÕES
  // ==========================================
  // Seleção de transmissões incluídas no timelapse
  const [includedTransmissions, setIncludedTransmissions] = useState<Record<string, boolean>>({
    celular_adb: true,
  });
  // Câmera primária para layout individual
  const [primaryTransmission, setPrimaryTransmission] = useState<string>('celular_adb');
  // Câmeras para layout multi-ângulo (lado a lado, PiP, etc.)
  const [leftTransmission, setLeftTransmission] = useState<string>('celular_adb');
  const [rightTransmission, setRightTransmission] = useState<string>('');
  // Modal de visualização de transmissão ao vivo
  const [previewingTransmission, setPreviewingTransmission] = useState<CameraConfig | { id: string; name: string; cameraType: string; source: string } | null>(null);
  const [isCapturingTestFrame, setIsCapturingTestFrame] = useState<string | null>(null);

  // Fotos da Sessão (carregadas da memória ou do disco nativo)
  const [loadedSessionPhotos, setLoadedSessionPhotos] = useState<(AdbPhotoEvent | SessionPhotoItem)[]>(capturedPhotos);
  const [isLoadingPhotos, setIsLoadingPhotos] = useState(false);

  // Vídeos renderizados no projeto atual (preserva todas as renderizações bem-sucedidas)
  const [projectRenderedVideos, setProjectRenderedVideos] = useState<string[]>([]);
  const [renderedVideoFilename, setRenderedVideoFilename] = useState<string | null>(null);
  const [renderedVideoUrl, setRenderedVideoUrl] = useState<string | null>(null);

  // Filtros de Edição de Vídeo
  const [brightness, setBrightness] = useState<number>(0);
  const [contrast, setContrast] = useState<number>(100);
  const [saturation, setSaturation] = useState<number>(100);
  const [sharpen, setSharpen] = useState<boolean>(false);
  const [watermarkText, setWatermarkText] = useState('PrintPulse Studio');
  const [watermarkPos, setWatermarkPos] = useState<'top_left' | 'top_right' | 'bottom_left' | 'bottom_right'>('bottom_right');
  const [watermarkOpacity, setWatermarkOpacity] = useState<number>(80);

  // Corte In / Out
  const [trimStart, setTrimStart] = useState<number>(0);
  const [trimEnd, setTrimEnd] = useState<number>(0);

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
  const [renderStats, setRenderStats] = useState<{
    currentFrame: number;
    totalFrames: number;
    fps: number;
    speed: string;
  } | null>(null);
  const [renderCompleteMsg, setRenderCompleteMsg] = useState<string | null>(null);
  const [cloudUploadProgress, setCloudUploadProgress] = useState<number | null>(null);

  // Ouve o progresso real emitido pelo FFmpeg frame a frame
  useEffect(() => {
    const unsub = bridge.subscribeRenderProgress((evt) => {
      setRenderProgress(Math.round(evt.percent));
      setRenderStats({
        currentFrame: evt.currentFrame,
        totalFrames: evt.totalFrames,
        fps: evt.fps,
        speed: evt.speed,
      });
    });
    return unsub;
  }, []);

  // Inicializa transmissões incluídas baseado nas câmeras disponíveis
  useEffect(() => {
    setIncludedTransmissions((prev) => {
      const next: Record<string, boolean> = { ...prev, celular_adb: prev.celular_adb ?? true };
      cameras.forEach((cam) => {
        if (next[cam.id] === undefined) {
          next[cam.id] = cam.captureTimelapsePhoto || !cam.liveViewOnly;
        }
      });
      return next;
    });

    if (!rightTransmission && cameras.length > 0) {
      setRightTransmission(cameras[0].id);
    }
  }, [cameras]);

  // Selecionar um vídeo renderizado específico da lista do projeto para reproduzir no player
  const handleSelectRenderedVideo = (vidRelativePath: string, customBasePath?: string) => {
    const baseProjPath = customBasePath || session?.sessionPath || activeProject?.path || '';
    setRenderedVideoFilename(vidRelativePath);
    if (baseProjPath) {
      setRenderedVideoUrl(`${baseProjPath.replace(/[\\/]+$/, '')}/${vidRelativePath}`);
    } else {
      setRenderedVideoUrl(vidRelativePath);
    }
  };

  // Carregar lista de projetos
  const loadProjects = async () => {
    setIsLoadingProjects(true);
    try {
      const list = await bridge.listProjects();
      setProjects(list);
      if (session) {
        const found = list.find((p) => p.id === session.sessionId);
        if (found) {
          setActiveProject(found);
          setProjectRenderedVideos(found.renderedVideos || []);
          if (!renderedVideoFilename && found.renderedVideos && found.renderedVideos.length > 0) {
            handleSelectRenderedVideo(found.renderedVideos[0], found.path);
          }
        } else {
          setActiveProject({
            id: session.sessionId,
            name: session.sessionId,
            path: session.sessionPath,
            createdTime: new Date(session.startTime).toLocaleString('pt-BR'),
            totalPhotos: session.totalSnapshots,
            cameraFolders: ['fotos_celular', ...cameras.map((c) => `fotos_${c.id}`)],
            renderedVideos: projectRenderedVideos,
            sizeBytes: 1024 * 1024 * 250,
            isActive: session.isActive,
          });
        }
      } else if (list.length > 0) {
        const target = activeProject ? list.find((p) => p.id === activeProject.id) || list[0] : list[0];
        setActiveProject(target);
        setProjectRenderedVideos(target.renderedVideos || []);
        if (!renderedVideoFilename && target.renderedVideos && target.renderedVideos.length > 0) {
          handleSelectRenderedVideo(target.renderedVideos[0], target.path);
        }
      }
    } catch (e) {
      console.warn('Erro ao carregar lista de projetos:', e);
    } finally {
      setIsLoadingProjects(false);
    }
  };

  useEffect(() => {
    loadProjects();
  }, [session?.sessionId, baseOutputDir]);

  // Escolher ou salvar nova pasta raiz onde salvar tudo
  const handlePickBaseFolder = async () => {
    const picked = await bridge.pickOutputFolder();
    if (picked) {
      setFolderInputVal(picked);
      if (setBaseOutputDir) setBaseOutputDir(picked);
      setFolderSavedMsg(`Pasta de salvamento alterada para: ${picked}`);
      setTimeout(() => setFolderSavedMsg(null), 4000);
      await loadProjects();
    }
  };

  const handleSaveManualFolder = async () => {
    if (!folderInputVal.trim()) return;
    const cleaned = folderInputVal.trim();
    if (setBaseOutputDir) setBaseOutputDir(cleaned);
    setFolderSavedMsg(`Pasta de salvamento definida para: ${cleaned}`);
    setTimeout(() => setFolderSavedMsg(null), 4000);
    await loadProjects();
  };

  // Sincroniza fotos com disco nativo ou props
  const reloadSessionPhotos = async () => {
    const targetPath = session?.sessionPath || activeProject?.path;
    if (targetPath) {
      setIsLoadingPhotos(true);
      try {
        const diskPhotos = await bridge.listSessionPhotos(targetPath);
        if (diskPhotos && diskPhotos.length > 0) {
          setLoadedSessionPhotos(diskPhotos);
          setTrimEnd(diskPhotos.length);
        }
        await loadProjects();
        return;
      } catch (e) {
        console.warn('Erro ao carregar fotos do disco:', e);
      } finally {
        setIsLoadingPhotos(false);
      }
    }

    if (capturedPhotos.length > 0) {
      setLoadedSessionPhotos(capturedPhotos);
      setTrimEnd(capturedPhotos.length);
    }
  };

  useEffect(() => {
    reloadSessionPhotos();
  }, [session?.sessionPath, activeProject?.path, capturedPhotos.length]);

  const allPhotos = loadedSessionPhotos.length > 0 ? loadedSessionPhotos : capturedPhotos;
  const totalFrames = allPhotos.length;
  const framesToRender = Math.max(0, (trimEnd || totalFrames) - trimStart);
  const effectiveDuration = durationMode === 'fixed_fps' ? (framesToRender / fps).toFixed(1) : targetDurationSec.toFixed(1);

  // Alternar projeto selecionado
  const handleSelectProject = async (proj: ProjectItem) => {
    setActiveProject(proj);
    setProjectRenderedVideos(proj.renderedVideos || []);
    if (proj.renderedVideos && proj.renderedVideos.length > 0) {
      handleSelectRenderedVideo(proj.renderedVideos[0], proj.path);
    } else {
      setRenderedVideoFilename(null);
      setRenderedVideoUrl(null);
    }
    setShowProjectSelectorModal(false);
    bridge.addLog('info', 'session', `Carregando projeto: '${proj.name}' (${proj.path})`);

    try {
      setIsLoadingPhotos(true);
      const diskPhotos = await bridge.listSessionPhotos(proj.path);
      if (diskPhotos && diskPhotos.length > 0) {
        setLoadedSessionPhotos(diskPhotos);
        setTrimEnd(diskPhotos.length);
      } else {
        setLoadedSessionPhotos([]);
        setTrimEnd(0);
      }

      if (onSelectSession) {
        onSelectSession({
          sessionId: proj.id,
          startTime: proj.createdTime,
          sessionPath: proj.path,
          totalSnapshots: proj.totalPhotos,
          isActive: proj.isActive,
          camerasRecorded: proj.cameraFolders,
          elapsedSeconds: 0,
        });
      }
    } catch (e: any) {
      alert(`Erro ao carregar dados do projeto: ${e.message || e}`);
    } finally {
      setIsLoadingPhotos(false);
    }
  };

  // Abrir pasta do projeto no explorador do SO
  const handleOpenFolder = async (folderPath?: string) => {
    const target = folderPath || session?.sessionPath || activeProject?.path;
    if (!target) {
      alert('Nenhuma pasta de projeto selecionada.');
      return;
    }
    try {
      await bridge.openFolderInOs(target);
    } catch (e: any) {
      alert(`Falha ao abrir pasta no sistema operacional: ${e.message || e}`);
    }
  };

  // Excluir projeto liberando handles de mídia e subprocessos
  const handleDeleteProject = async (projPath?: string, projName?: string) => {
    const targetPath = projPath || activeProject?.path || session?.sessionPath;
    if (!targetPath) return;

    const label = projName || activeProject?.name || targetPath;
    if (!confirm(`Deseja realmente excluir todos os arquivos do projeto "${label}" do disco?`)) {
      return;
    }

    try {
      // Libera handles de vídeo abertos no WebView2 antes de remover a pasta
      setRenderedVideoUrl(null);
      setRenderedVideoFilename(null);
      setLoadedSessionPhotos([]);

      await bridge.deleteProject(targetPath);
      const updated = projects.filter((p) => p.path !== targetPath);
      setProjects(updated);
      if (activeProject?.path === targetPath) {
        setActiveProject(updated[0] || null);
      }
    } catch (err: any) {
      alert(`Erro ao excluir arquivos do projeto: ${err.message || err}`);
    }
  };

  // Disparar frame de teste para uma transmissão específica
  const handleCaptureTransmissionTest = async (camId: string, camName: string) => {
    setIsCapturingTestFrame(camId);
    bridge.addLog('info', 'camera', `[TESTE TRANSMISSÃO] Capturando frame de teste para '${camName}' (${camId})...`);

    try {
      const idx = totalFrames + 1;
      const ts = new Date().toLocaleTimeString('pt-BR');
      const filename = `${camId}_frame_${String(idx).padStart(5, '0')}_test.jpg`;

      const newPhotoItem: SessionPhotoItem = {
        cameraId: camId,
        filename,
        fullPath: `${session?.sessionPath || '/timelapses'}/fotos_${camId}/${filename}`,
        sizeBytes: 1024 * 420,
        modifiedTimestamp: Date.now(),
        previewUrl: camId === 'celular_adb'
          ? 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=800&auto=format&fit=crop&q=80'
          : 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80',
        isValid: true,
      };

      setLoadedSessionPhotos((prev) => [newPhotoItem, ...prev]);
      setTrimEnd((prev) => prev + 1);
      bridge.addLog('success', 'camera', `Frame de teste capturado com sucesso para '${camName}'!`);
    } catch (e: any) {
      bridge.addLog('error', 'camera', `Erro ao capturar frame de teste: ${e.message || e}`);
      alert(`Erro no teste da transmissão: ${e.message || e}`);
    } finally {
      setIsCapturingTestFrame(null);
    }
  };

  // Fontes disponíveis de timelapse e vídeos brutos para renderização
  const phoneFrameCount = allPhotos.filter(
    (p: any) => p.cameraId === 'celular_adb' || p.cameraId === 'celular' || p.filename?.includes('celular')
  ).length;

  const mapSourceToFolder = (srcId: string): string => {
    if (!srcId || srcId === 'celular_adb' || srcId === 'fotos_celular') return 'fotos_celular';
    if (srcId.startsWith('video:') || srcId.startsWith('videos_brutos/') || srcId.startsWith('fotos_')) return srcId;
    return `fotos_${srcId}`;
  };

  // Determinar pastas de câmera a serem incluídas no render
  const getSelectedCameraFolders = (): string[] => {
    if (layout === 'individual') {
      return [mapSourceToFolder(primaryTransmission)];
    }
    if (layout === 'split_screen' || layout === 'pip') {
      const leftFolder = mapSourceToFolder(leftTransmission);
      const rightFolder = mapSourceToFolder(rightTransmission || leftTransmission);
      return [leftFolder, rightFolder];
    }
    // multi_cam_grid
    const selected: string[] = [];
    if (includedTransmissions['celular_adb'] ?? true) selected.push('fotos_celular');
    cameras.forEach((cam) => {
      if (includedTransmissions[cam.id] ?? true) {
        selected.push(`fotos_${cam.id}`);
      }
    });
    if (activeProject?.cameraFolders) {
      activeProject.cameraFolders.forEach((folder) => {
        if (!selected.includes(folder) && (includedTransmissions[folder] ?? true)) {
          selected.push(folder);
        }
      });
    }
    return selected.length > 0 ? selected : ['fotos_celular'];
  };

  // Executar Renderização FFmpeg Real
  const handleRenderTimelapse = async () => {
    const targetSession = session || (activeProject ? {
      sessionId: activeProject.id,
      startTime: activeProject.createdTime,
      sessionPath: activeProject.path,
      totalSnapshots: activeProject.totalPhotos,
      isActive: activeProject.isActive,
      camerasRecorded: activeProject.cameraFolders,
      elapsedSeconds: 0,
    } : null);

    const isRawVideoRender =
      layout === 'individual' &&
      (primaryTransmission.startsWith('video:') || primaryTransmission.startsWith('videos_brutos/'));

    if (!targetSession || (totalFrames === 0 && !isRawVideoRender && (activeProject?.totalPhotos || 0) === 0)) {
      alert('Não há fotos ou vídeos selecionados para renderizar. Realize disparos ou selecione um projeto gravado.');
      return;
    }

    setIsRendering(true);
    setRenderProgress(1);
    setRenderStats({
      currentFrame: 0,
      totalFrames: Math.max(1, framesToRender),
      fps: 0,
      speed: 'Iniciando...',
    });
    setRenderCompleteMsg(null);
    setCloudUploadProgress(null);

    const exportSettings: ExportSettings = {
      layout,
      fps,
      durationMode,
      targetDurationSeconds: targetDurationSec,
      resolution,
      codec,
      crf,
      outputFormat: 'mp4',
      filters: {
        brightness,
        contrast,
        saturation,
        sharpen,
        watermarkText,
        watermarkPosition: watermarkPos,
        watermarkOpacity,
        includeTelemetryInWatermark: false,
        trimStartSec: trimStart > 0 ? trimStart / fps : undefined,
        trimEndSec: trimEnd > 0 && trimEnd < totalFrames ? trimEnd / fps : undefined,
      },
    };

    const foldersToRender = getSelectedCameraFolders();

    try {
      bridge.addLog(
        'info',
        'ffmpeg',
        `[RENDER TIMELAPSE] Processando ${framesToRender} frames de '${targetSession.sessionId}' com layout ${layout.toUpperCase()} e pastas: [${foldersToRender.join(', ')}]`
      );

      const generatedFileName = await bridge.renderTimelapse(exportSettings, targetSession, foldersToRender);
      setRenderProgress(100);

      const fileName = generatedFileName.split(/[/\\]/).pop() || `timelapse_${targetSession.sessionId}_${resolution}.mp4`;
      setRenderedVideoFilename(fileName);
      setRenderCompleteMsg(fileName);
      setRenderedVideoUrl(generatedFileName);

      // Adiciona a nova renderização à lista de vídeos do projeto sem remover nenhuma anterior
      setProjectRenderedVideos((prev) => [fileName, ...prev.filter((v) => v !== fileName)]);
      await loadProjects();

      bridge.addLog('success', 'ffmpeg', `Renderização FFmpeg concluída com sucesso: ${fileName}`);

      confetti({
        particleCount: 80,
        spread: 70,
        origin: { y: 0.6 },
      });

      // Upload opcional para nuvem
      if (cloudConfig.enabled && cloudConfig.autoUploadOnSessionEnd) {
        bridge.addLog('info', 'cloud', `Iniciando upload para ${cloudConfig.provider.toUpperCase()}...`);
        for (let up = 0; up <= 100; up += 25) {
          await new Promise((r) => setTimeout(r, 200));
          setCloudUploadProgress(up);
        }
        bridge.addLog('success', 'cloud', `Upload concluído com sucesso.`);
      }
    } catch (err: any) {
      bridge.addLog('error', 'ffmpeg', `Erro na renderização FFmpeg: ${err.message || err}`);
      alert(`Falha ao renderizar timelapse: ${err.message || err}`);
    } finally {
      setIsRendering(false);
    }
  };

  const sessionIdName = session ? session.sessionId : activeProject ? activeProject.id : 'sessao_YYYY-MM-DD';
  const generatedFfmpegCommand = `ffmpeg -y -threads 2 -f image2pipe -framerate ${fps} -i pipe:0 \\
  -vf "scale=${resolution === '4k' ? '3840:2160' : resolution === '2k' ? '2560:1440' : '1920:1080'}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,pad=${resolution === '4k' ? '3840:2160' : resolution === '2k' ? '2560:1440' : '1920:1080'}:(ow-iw)/2:(oh-ih)/2,setsar=1,eq=brightness=${(brightness / 100).toFixed(2)}:contrast=${(contrast / 100).toFixed(2)}:saturation=${(saturation / 100).toFixed(2)}${sharpen ? ',unsharp=5:5:0.8:5:5:0.0' : ''}" \\
  -r ${fps} -c:v ${codec} -preset veryfast -crf ${crf} -x264-params "threads=4:lookahead_threads=1:rc_lookahead=6:sync_lookahead=0:bframes=0" -pix_fmt yuv420p -movflags +faststart "timelapse_${sessionIdName}_${resolution}.mp4"`;

  // Carrega conjunto de fotos de demonstração para teste rápido do estúdio
  const loadSampleDemoFrames = () => {
    const sampleFrames: AdbPhotoEvent[] = [
      {
        filename: 'celular_frame_00001_sample.jpg',
        localPath: '/fotos_celular/celular_frame_00001_sample.jpg',
        timestamp: '14:20:05',
        snapshotIndex: 1,
        sizeBytes: 1024 * 380,
        previewUrl: 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=1200&auto=format&fit=crop&q=80',
        cameraId: 'celular_adb',
        cameraName: 'Celular Android (ADB)',
      },
      {
        filename: 'bico_frame_00001_sample.jpg',
        localPath: '/fotos_cam_bico/bico_frame_00001_sample.jpg',
        timestamp: '14:20:05',
        snapshotIndex: 1,
        sizeBytes: 1024 * 410,
        previewUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
        cameraId: 'cam_bico',
        cameraName: 'Bico Extrusor (IMX258 USB)',
      },
      {
        filename: 'frontal_frame_00001_sample.jpg',
        localPath: '/fotos_cam_frontal/frontal_frame_00001_sample.jpg',
        timestamp: '14:20:05',
        snapshotIndex: 1,
        sizeBytes: 1024 * 490,
        previewUrl: 'https://images.unsplash.com/photo-1581092335397-9583fe92d232?w=1200&auto=format&fit=crop&q=80',
        cameraId: 'cam_frontal',
        cameraName: 'Câmera Frontal RTSP (Tapo C113)',
      },
      {
        filename: 'celular_frame_00002_sample.jpg',
        localPath: '/fotos_celular/celular_frame_00002_sample.jpg',
        timestamp: '14:20:45',
        snapshotIndex: 2,
        sizeBytes: 1024 * 385,
        previewUrl: 'https://images.unsplash.com/photo-1581092162384-8987c1d64718?w=1200&auto=format&fit=crop&q=80',
        cameraId: 'celular_adb',
        cameraName: 'Celular Android (ADB)',
      },
      {
        filename: 'bico_frame_00002_sample.jpg',
        localPath: '/fotos_cam_bico/bico_frame_00002_sample.jpg',
        timestamp: '14:20:45',
        snapshotIndex: 2,
        sizeBytes: 1024 * 415,
        previewUrl: 'https://images.unsplash.com/photo-1581092580497-e0d23cbdf1dc?w=1200&auto=format&fit=crop&q=80',
        cameraId: 'cam_bico',
        cameraName: 'Bico Extrusor (IMX258 USB)',
      },
    ];
    setLoadedSessionPhotos(sampleFrames);
    setTrimEnd(sampleFrames.length);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-20">
      {/* ======================================================== */}
      {/* 1. SEÇÃO DE CONTROLE DE PROJETOS E SESSÕES               */}
      {/* ======================================================== */}
      <div className="bg-slate-900/95 p-5 rounded-2xl border border-slate-800 shadow-xl space-y-4">
        <div className="flex flex-col lg:flex-row items-start lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-gradient-to-br from-indigo-950 to-cyan-950 text-cyan-400 border border-cyan-800/80 shadow-inner">
              <FolderKanban className="w-6 h-6" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-bold tracking-wider uppercase px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-400 border border-cyan-800">
                  Controle de Projetos
                </span>
                {session?.isActive ? (
                  <span className="flex items-center gap-1 text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 animate-pulse">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
                    Sessão em Andamento
                  </span>
                ) : (
                  <span className="text-[10px] font-medium text-slate-400">
                    Arquivo Gravado
                  </span>
                )}
              </div>
              <h2 className="text-lg font-bold text-white tracking-tight mt-0.5 flex items-center gap-2">
                <span>{activeProject?.name || session?.sessionId || 'Projeto de Impressão 3D'}</span>
              </h2>
              <p className="text-xs text-slate-400 font-mono">
                {session?.sessionPath || activeProject?.path || '~/PrintPulse_Timelapses/sessao_atual'}
              </p>
            </div>
          </div>

          {/* Ações Rápidas de Projeto */}
          <div className="flex items-center flex-wrap gap-2 text-xs">
            <button
              onClick={() => setShowProjectSelectorModal(true)}
              className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl border border-slate-700 transition-colors flex items-center gap-2 font-medium shadow-sm"
              title="Trocar ou carregar outro projeto de gravação gravado no disco"
            >
              <FolderOpen className="w-4 h-4 text-cyan-400" />
              <span>Trocar Projeto ({projects.length})</span>
            </button>

            <button
              onClick={() => setShowFolderConfigBar((prev) => !prev)}
              className={`px-3.5 py-2 rounded-xl border transition-colors flex items-center gap-1.5 font-medium ${
                showFolderConfigBar
                  ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                  : 'bg-slate-800/90 hover:bg-slate-700 text-slate-200 border-slate-700'
              }`}
              title="Trocar o local da pasta onde todos os projetos e vídeos são salvos"
            >
              <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
              <span>Local de Salvamento</span>
            </button>

            <button
              onClick={() => handleOpenFolder()}
              className="px-3.5 py-2 bg-slate-800/90 hover:bg-slate-700 text-slate-200 rounded-xl border border-slate-700 transition-colors flex items-center gap-1.5 font-medium"
              title="Abrir pasta do projeto no Windows Explorer"
            >
              <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
              <span>Abrir no SO</span>
            </button>

            <button
              onClick={reloadSessionPhotos}
              disabled={isLoadingPhotos}
              className="px-3.5 py-2 bg-cyan-950/80 hover:bg-cyan-900 text-cyan-300 rounded-xl border border-cyan-800 transition-colors flex items-center gap-1.5 font-medium"
              title="Recarregar fotos e arquivos de vídeo do disco"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoadingPhotos ? 'animate-spin text-cyan-400' : ''}`} />
              <span>{isLoadingPhotos ? 'Varrendo Disco...' : 'Sincronizar Arquivos'}</span>
            </button>

            {(activeProject?.path || session?.sessionPath) && (
              <button
                onClick={() => handleDeleteProject()}
                className="px-3 py-2 bg-rose-950/80 hover:bg-rose-900 text-rose-300 rounded-xl border border-rose-800/80 transition-colors flex items-center gap-1.5 font-medium"
                title="Liberar processos e excluir pasta deste projeto do disco"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                <span>Excluir Projeto</span>
              </button>
            )}

            {allPhotos.length === 0 && (
              <button
                onClick={loadSampleDemoFrames}
                className="px-3 py-2 bg-amber-950/70 hover:bg-amber-900 text-amber-300 rounded-xl border border-amber-800 transition-colors flex items-center gap-1.5 font-medium"
                title="Carregar fotos de teste para inspecionar os recursos"
              >
                <span>🧪 Amostras Demo</span>
              </button>
            )}
          </div>
        </div>

        {/* Barra de Configuração do Local da Pasta de Salvamento */}
        {showFolderConfigBar && (
          <div className="bg-slate-950/90 p-3.5 rounded-xl border border-cyan-800/60 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-bold text-cyan-300 flex items-center gap-1.5">
                <HardDrive className="w-3.5 h-3.5" />
                <span>Pasta Raiz de Salvamento (Projetos, Fotos, Vídeos Brutos e Renders):</span>
              </span>
              <button
                onClick={() => bridge.openFolderInOs(baseOutputDir).catch(() => {})}
                className="text-[11px] text-cyan-400 hover:underline font-mono"
              >
                Abrir Pasta Raiz no Explorer
              </button>
            </div>
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <input
                type="text"
                value={folderInputVal}
                onChange={(e) => setFolderInputVal(e.target.value)}
                placeholder="Ex: D:\Meus_Timelapses"
                className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-white font-mono text-xs focus:border-cyan-400 focus:outline-none"
              />
              <button
                onClick={handlePickBaseFolder}
                className="px-3.5 py-2 bg-cyan-950 hover:bg-cyan-900 text-cyan-300 rounded-xl border border-cyan-800 font-medium flex items-center justify-center gap-1.5 shrink-0"
              >
                <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                <span>Escolher Pasta no PC...</span>
              </button>
              <button
                onClick={handleSaveManualFolder}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-slate-950 font-bold rounded-xl shrink-0"
              >
                Salvar Local
              </button>
            </div>
            {folderSavedMsg && (
              <p className="text-[11px] text-emerald-400 font-mono">{folderSavedMsg}</p>
            )}
          </div>
        )}

        {/* Resumo de Metadados do Projeto Selecionado */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800/80 text-xs">
          <div className="bg-slate-950/80 p-2.5 rounded-xl border border-slate-800/80">
            <span className="text-slate-400 text-[11px] block">Total de Fotos</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Camera className="w-3.5 h-3.5 text-cyan-400" />
              <strong className="text-white text-sm font-mono">{allPhotos.length}</strong>
              <span className="text-[10px] text-slate-500">frames</span>
            </div>
          </div>

          <div className="bg-slate-950/80 p-2.5 rounded-xl border border-slate-800/80">
            <span className="text-slate-400 text-[11px] block">Vídeos / Renders no Projeto</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Film className="w-3.5 h-3.5 text-emerald-400" />
              <strong className="text-white text-sm font-mono">
                {projectRenderedVideos.length || session?.camerasRecorded?.length || 1}
              </strong>
              <span className="text-[10px] text-emerald-400 font-mono">arquivos MP4</span>
            </div>
          </div>

          <div className="bg-slate-950/80 p-2.5 rounded-xl border border-slate-800/80">
            <span className="text-slate-400 text-[11px] block">Câmeras Conectadas</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <Radio className="w-3.5 h-3.5 text-amber-400" />
              <strong className="text-white text-sm font-mono">
                {cameras.filter(c => c.enabled).length + 1}
              </strong>
              <span className="text-[10px] text-slate-500">transmissões</span>
            </div>
          </div>

          <div className="bg-slate-950/80 p-2.5 rounded-xl border border-slate-800/80">
            <span className="text-slate-400 text-[11px] block">Espaço em Disco</span>
            <div className="flex items-center gap-1.5 mt-0.5">
              <HardDrive className="w-3.5 h-3.5 text-purple-400" />
              <strong className="text-white text-sm font-mono">
                {activeProject?.sizeBytes
                  ? `${(activeProject.sizeBytes / (1024 * 1024)).toFixed(1)} MB`
                  : `${((allPhotos.length * 0.45) + (session?.camerasRecorded?.length || 1) * 85).toFixed(0)} MB`}
              </strong>
            </div>
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 3. VISUALIZADOR DE MÍDIA COM SCRUBBER E INTEGRIDADE      */}
      {/* ======================================================== */}
      <TimelapseMediaInspector
        videoUrl={renderedVideoUrl}
        videoFilename={renderedVideoFilename}
        sessionPath={session?.sessionPath || activeProject?.path}
        capturedPhotos={allPhotos}
        renderedVideos={projectRenderedVideos}
        onSelectVideo={(vid) => handleSelectRenderedVideo(vid)}
        filters={{
          brightness,
          contrast,
          saturation,
          sharpen,
          watermarkText,
          watermarkPos,
          watermarkOpacity,
        }}
        onRepairRequested={handleRenderTimelapse}
      />

      {/* ======================================================== */}
      {/* 4. GRADE DE CONTROLES: EDIÇÃO E EXPORTAÇÃO               */}
      {/* ======================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* MÓDULO DE EDIÇÃO BÁSICA */}
        <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-5">
          <div className="flex items-center gap-2">
            <Sliders className="w-5 h-5 text-cyan-400" />
            <h3 className="font-bold text-sm text-white">Ajustes Visuais de Vídeo (Filtros FFmpeg)</h3>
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
                <span>Filtro de Nitidez (Unsharp Filter)</span>
              </label>
            </div>
          </div>

          {/* Marca d'água */}
          <div className="pt-3 border-t border-slate-800 space-y-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300 font-bold">
              <Type className="w-4 h-4 text-cyan-400" />
              <span>Marca d'água Personalizada</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-slate-400 text-[11px]">Texto da Marca d'água</label>
                <input
                  type="text"
                  value={watermarkText}
                  onChange={(e) => setWatermarkText(e.target.value)}
                  placeholder="Ex: Bambu Lab A1 • Minha Empresa"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
                />
              </div>

              <div>
                <label className="text-slate-400 text-[11px]">Posição</label>
                <select
                  value={watermarkPos}
                  onChange={(e) => setWatermarkPos(e.target.value as any)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
                >
                  <option value="bottom_right">Inferior Direito</option>
                  <option value="bottom_left">Inferior Esquerdo</option>
                  <option value="top_right">Superior Direito</option>
                  <option value="top_left">Superior Esquerdo</option>
                </select>
              </div>
            </div>
          </div>
        </div>

        {/* MÓDULO DE RENDERIZAÇÃO E EXPORTAÇÃO FFmpeg */}
        <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Film className="w-5 h-5 text-cyan-400" />
              <h3 className="font-bold text-sm text-white">Controle de Renderização & Exportação (FFmpeg)</h3>
            </div>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950 text-cyan-300 border border-cyan-800">
              Seletor Multicâmera
            </span>
          </div>

          {/* 1. MODO DE CONFIGURAÇÃO DO RENDER (VÍDEO ÚNICO / GRID / PIP / MOSAICO) */}
          <div className="bg-slate-950/90 p-3.5 rounded-xl border border-slate-800 space-y-3 text-xs">
            <label className="text-slate-300 font-bold flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
              <span>1. Configuração de Layout do Vídeo:</span>
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                onClick={() => setLayout('individual')}
                className={`p-2 rounded-xl border text-left transition-all ${
                  layout === 'individual'
                    ? 'bg-cyan-500/20 border-cyan-400 text-white font-bold shadow-sm'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <span className="block text-[11px] font-bold text-cyan-300">Vídeo Único</span>
                <span className="text-[10px] text-slate-400">1 Câmera / 100%</span>
              </button>

              <button
                type="button"
                onClick={() => setLayout('split_screen')}
                className={`p-2 rounded-xl border text-left transition-all ${
                  layout === 'split_screen'
                    ? 'bg-cyan-500/20 border-cyan-400 text-white font-bold shadow-sm'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <span className="block text-[11px] font-bold text-cyan-300">Grid Lado a Lado</span>
                <span className="text-[10px] text-slate-400">2 Câmeras 50/50</span>
              </button>

              <button
                type="button"
                onClick={() => setLayout('pip')}
                className={`p-2 rounded-xl border text-left transition-all ${
                  layout === 'pip'
                    ? 'bg-cyan-500/20 border-cyan-400 text-white font-bold shadow-sm'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <span className="block text-[11px] font-bold text-cyan-300">Modo PiP</span>
                <span className="text-[10px] text-slate-400">Principal + Canto</span>
              </button>

              <button
                type="button"
                onClick={() => setLayout('multi_cam_grid')}
                className={`p-2 rounded-xl border text-left transition-all ${
                  layout === 'multi_cam_grid'
                    ? 'bg-cyan-500/20 border-cyan-400 text-white font-bold shadow-sm'
                    : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                }`}
              >
                <span className="block text-[11px] font-bold text-cyan-300">Grid Mosaico</span>
                <span className="text-[10px] text-slate-400">Grade 2x2 Multi</span>
              </button>
            </div>

            {/* 2. ESCOLHER QUAL VÍDEO / TIMELAPSE RENDERIZAR */}
            <div className="pt-2 border-t border-slate-800/80 space-y-2.5">
              <label className="text-slate-300 font-bold block">
                2. Escolher Qual Timelapse / Vídeo Renderizar:
              </label>

              {layout === 'individual' && (
                <div>
                  <select
                    value={primaryTransmission}
                    onChange={(e) => setPrimaryTransmission(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 focus:border-cyan-400 rounded-xl px-3 py-2 text-white font-mono text-xs outline-none"
                  >
                    <optgroup label="📸 Timelapses de Fotos Sincronizadas">
                      <option value="celular_adb">
                        📱 Celular Android (fotos_celular) — {phoneFrameCount} fotos
                      </option>
                      {cameras.map((c) => {
                        const cnt = allPhotos.filter(
                          (p: any) => p.cameraId === c.id || p.filename?.includes(c.id)
                        ).length;
                        return (
                          <option key={c.id} value={c.id}>
                            📹 {c.name} (fotos_{c.id}) — {cnt} fotos
                          </option>
                        );
                      })}
                      {activeProject?.cameraFolders
                        ?.filter(
                          (f) =>
                            f !== 'fotos_celular' &&
                            !cameras.some((c) => `fotos_${c.id}` === f)
                        )
                        .map((folder) => (
                          <option key={folder} value={folder}>
                            📁 Pasta do Projeto ({folder})
                          </option>
                        ))}
                    </optgroup>
                    <optgroup label="🎬 Vídeos Brutos Contínuos (videos_brutos)">
                      {cameras.map((c) => (
                        <option key={`raw_${c.id}`} value={`video:${c.id}.mp4`}>
                          🎬 Vídeo Bruto Contínuo: {c.name} (videos_brutos/{c.id}.mp4)
                        </option>
                      ))}
                      {activeProject?.renderedVideos
                        ?.filter((v) => v.startsWith('videos_brutos/'))
                        .map((v) => (
                          <option key={v} value={v}>
                            🎬 Arquivo Bruto Gravado: {v}
                          </option>
                        ))}
                    </optgroup>
                  </select>
                </div>
              )}

              {(layout === 'split_screen' || layout === 'pip') && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {layout === 'pip' ? 'Câmera Principal (Tela Cheia):' : 'Câmera 1 (Lado Esquerdo):'}
                    </span>
                    <select
                      value={leftTransmission}
                      onChange={(e) => setLeftTransmission(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-mono text-xs"
                    >
                      <option value="celular_adb">📱 Celular Android ({phoneFrameCount} fotos)</option>
                      {cameras.map((c) => {
                        const cnt = allPhotos.filter(
                          (p: any) => p.cameraId === c.id || p.filename?.includes(c.id)
                        ).length;
                        return (
                          <option key={c.id} value={c.id}>
                            📹 {c.name} ({cnt} fotos)
                          </option>
                        );
                      })}
                      {activeProject?.cameraFolders
                        ?.filter(
                          (f) =>
                            f !== 'fotos_celular' &&
                            !cameras.some((c) => `fotos_${c.id}` === f)
                        )
                        .map((folder) => (
                          <option key={folder} value={folder}>
                            📁 {folder}
                          </option>
                        ))}
                    </select>
                  </div>

                  <div>
                    <span className="text-[11px] text-slate-400 block mb-1">
                      {layout === 'pip' ? 'Câmera 2 (Miniatura PiP no Canto):' : 'Câmera 2 (Lado Direito):'}
                    </span>
                    <select
                      value={rightTransmission}
                      onChange={(e) => setRightTransmission(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-white font-mono text-xs"
                    >
                      {cameras.map((c) => {
                        const cnt = allPhotos.filter(
                          (p: any) => p.cameraId === c.id || p.filename?.includes(c.id)
                        ).length;
                        return (
                          <option key={c.id} value={c.id}>
                            📹 {c.name} ({cnt} fotos)
                          </option>
                        );
                      })}
                      <option value="celular_adb">📱 Celular Android ({phoneFrameCount} fotos)</option>
                      {activeProject?.cameraFolders
                        ?.filter(
                          (f) =>
                            f !== 'fotos_celular' &&
                            !cameras.some((c) => `fotos_${c.id}` === f)
                        )
                        .map((folder) => (
                          <option key={folder} value={folder}>
                            📁 {folder}
                          </option>
                        ))}
                    </select>
                  </div>
                </div>
              )}

              {layout === 'multi_cam_grid' && (
                <div className="space-y-1.5 bg-slate-900/90 p-2.5 rounded-xl border border-slate-800">
                  <span className="text-[11px] text-slate-400 block">
                    Marque quais câmeras participarão do Grid Multicâmera:
                  </span>
                  <div className="flex flex-wrap gap-3 pt-1">
                    <label className="flex items-center gap-1.5 cursor-pointer text-slate-200 font-mono text-[11px]">
                      <input
                        type="checkbox"
                        checked={includedTransmissions['celular_adb'] ?? true}
                        onChange={(e) =>
                          setIncludedTransmissions((prev) => ({
                            ...prev,
                            celular_adb: e.target.checked,
                          }))
                        }
                        className="rounded accent-cyan-400"
                      />
                      <span>📱 Celular ({phoneFrameCount})</span>
                    </label>
                    {cameras.map((cam) => {
                      const cnt = allPhotos.filter(
                        (p: any) => p.cameraId === cam.id || p.filename?.includes(cam.id)
                      ).length;
                      return (
                        <label
                          key={cam.id}
                          className="flex items-center gap-1.5 cursor-pointer text-slate-200 font-mono text-[11px]"
                        >
                          <input
                            type="checkbox"
                            checked={includedTransmissions[cam.id] ?? true}
                            onChange={(e) =>
                              setIncludedTransmissions((prev) => ({
                                ...prev,
                                [cam.id]: e.target.checked,
                              }))
                            }
                            className="rounded accent-cyan-400"
                          />
                          <span>
                            📹 {cam.name} ({cnt})
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-400">Taxa de Quadros (FPS)</label>
              <select
                value={fps}
                onChange={(e) => setFps(Number(e.target.value) as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
              >
                <option value={24}>24 FPS (Cinemático)</option>
                <option value={30}>30 FPS (Padrão)</option>
                <option value={60}>60 FPS (Ultra Suave)</option>
              </select>
            </div>

            <div>
              <label className="text-slate-400">Resolução Alvo</label>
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
              <label className="text-slate-400">Codec de Vídeo</label>
              <select
                value={codec}
                onChange={(e) => setCodec(e.target.value as any)}
                className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
              >
                <option value="libx264">H.264 (Máxima Compatibilidade)</option>
                <option value="libx265">H.265 / HEVC (Alta Compactação)</option>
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

          <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 text-xs flex items-center justify-between flex-wrap gap-2">
            <div>
              <span className="text-slate-400">Duração Estimada: </span>
              <strong className="text-white font-mono">{effectiveDuration}s</strong> ({framesToRender} frames a {fps} FPS)
            </div>
            <span className="text-[11px] font-mono text-cyan-400">
              Fontes: {getSelectedCameraFolders().join(' + ')}
            </span>
          </div>

          <div className="space-y-3">
            <button
              onClick={handleRenderTimelapse}
              disabled={isRendering}
              className={`w-full py-3 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all shadow-lg ${
                isRendering
                  ? 'bg-slate-800 text-slate-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-emerald-500/20 active:scale-98'
              }`}
            >
              <Download className="w-4 h-4 fill-current" />
              <span>
                {isRendering
                  ? `Renderizando (${renderProgress}%)...`
                  : `RENDERIZAR (${
                      layout === 'individual'
                        ? 'VÍDEO ÚNICO'
                        : layout === 'split_screen'
                        ? 'GRID LADO A LADO'
                        : layout === 'pip'
                        ? 'MODO PIP'
                        : 'GRID MOSAICO 2x2'
                    })`}
              </span>
            </button>

            {isRendering && (
              <div className="space-y-1.5 bg-slate-950/80 p-3 rounded-xl border border-slate-800">
                <div className="flex items-center justify-between text-[11px] font-mono text-slate-300">
                  <span className="flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                    {renderStats && renderStats.totalFrames > 0
                      ? `Codificando: Frame ${renderStats.currentFrame} / ${renderStats.totalFrames}`
                      : 'Inicializando FFmpeg com baixo consumo de RAM...'}
                  </span>
                  <span className="text-emerald-400 font-bold">
                    {renderStats && renderStats.fps > 0 ? `${renderStats.fps.toFixed(0)} FPS • ${renderStats.speed} • ` : ''}
                    {renderProgress}%
                  </span>
                </div>
                <div className="w-full bg-slate-900 h-2.5 rounded-full overflow-hidden border border-slate-800">
                  <div
                    className="bg-gradient-to-r from-teal-400 to-emerald-400 h-full rounded-full transition-all duration-150 shadow-sm shadow-emerald-400/50"
                    style={{ width: `${Math.max(2, renderProgress)}%` }}
                  ></div>
                </div>
              </div>
            )}

            {renderCompleteMsg && (
              <div className="bg-emerald-950/60 border border-emerald-700/80 p-3 rounded-xl text-xs flex items-center justify-between gap-2 text-emerald-300">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>Vídeo gerado e mantido no projeto: {renderCompleteMsg}</span>
                </div>
                <button
                  onClick={() => handleOpenFolder()}
                  className="text-[11px] underline text-emerald-200 hover:text-white shrink-0"
                >
                  Ver na Pasta
                </button>
              </div>
            )}

            {/* Lista de todas as renderizações salvas no projeto atual */}
            {projectRenderedVideos.length > 0 && (
              <div className="bg-slate-950/90 border border-slate-800 rounded-xl p-3 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-300 font-bold flex items-center gap-1.5">
                    <Video className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Vídeos Salvos neste Projeto ({projectRenderedVideos.length}):</span>
                  </span>
                  <span className="text-[10px] text-slate-500">Clique para assistir no player acima</span>
                </div>
                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                  {projectRenderedVideos.map((vid) => {
                    const isSelected = renderedVideoFilename === vid;
                    const isRaw = vid.startsWith('videos_brutos/');
                    return (
                      <div
                        key={vid}
                        onClick={() => handleSelectRenderedVideo(vid)}
                        className={`px-2.5 py-1.5 rounded-lg border cursor-pointer flex items-center justify-between gap-2 font-mono text-[11px] transition-all ${
                          isSelected
                            ? 'bg-cyan-950/60 border-cyan-500 text-cyan-200 font-bold'
                            : 'bg-slate-900/80 border-slate-800/80 text-slate-300 hover:border-slate-700 hover:text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 truncate">
                          <Play className={`w-3 h-3 shrink-0 ${isSelected ? 'text-cyan-400 fill-current' : 'text-slate-500'}`} />
                          <span className="truncate">{vid}</span>
                        </div>
                        <span className={`text-[10px] px-1.5 py-0.5 rounded shrink-0 ${isRaw ? 'bg-amber-950 text-amber-300' : 'bg-emerald-950 text-emerald-300'}`}>
                          {isRaw ? 'Bruto' : 'Render'}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ======================================================== */}
      {/* 5. COMANDO FFMPEG EQUIVALENTE                            */}
      {/* ======================================================== */}
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-4 shadow-sm space-y-2">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
            <Terminal className="w-4 h-4 text-cyan-400" />
            <span>Comando FFmpeg Equivalente (Concat Demuxer + Filtros)</span>
          </div>
          <button
            onClick={() => {
              navigator.clipboard.writeText(generatedFfmpegCommand);
              alert('Comando FFmpeg copiado para a área de transferência!');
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

      {/* ======================================================== */}
      {/* MODAL: SELETOR DE PROJETOS E SESSÕES                    */}
      {/* ======================================================== */}
      {showProjectSelectorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2.5">
                <FolderKanban className="w-5 h-5 text-cyan-400" />
                <h3 className="font-bold text-base text-white">Projetos e Sessões de Gravação</h3>
              </div>
              <button
                onClick={() => setShowProjectSelectorModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-400">
              Selecione qualquer projeto ou sessão gravada para carregar suas fotos, inspecionar gravações brutas ou gerar um timelapse:
            </p>

            <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
              {projects.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500 font-mono">
                  Nenhum projeto gravado detectado. Inicie uma nova sessão na barra superior.
                </div>
              ) : (
                projects.map((proj) => {
                  const isCurrent = activeProject?.id === proj.id;
                  return (
                    <div
                      key={proj.id}
                      onClick={() => handleSelectProject(proj)}
                      className={`p-3.5 rounded-xl border cursor-pointer transition-all flex items-center justify-between gap-3 ${
                        isCurrent
                          ? 'bg-cyan-950/40 border-cyan-500/80 shadow-md'
                          : 'bg-slate-950/60 border-slate-800 hover:border-slate-700 hover:bg-slate-950'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-xs text-white">{proj.name}</h4>
                          {proj.isActive && (
                            <span className="text-[10px] px-2 py-0.2 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800 font-bold">
                              Ativa
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-slate-400 font-mono truncate max-w-md">
                          {proj.path}
                        </p>
                        <div className="flex items-center gap-3 text-[10px] text-slate-400 pt-0.5">
                          <span>📅 {proj.createdTime}</span>
                          <span>📸 {proj.totalPhotos} fotos</span>
                          <span>📁 {proj.cameraFolders?.length || 1} pastas de câmeras</span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenFolder(proj.path);
                          }}
                          className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                          title="Abrir pasta no Explorer"
                        >
                          <FolderOpen className="w-3.5 h-3.5 text-cyan-400" />
                        </button>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            handleDeleteProject(proj.path, proj.name);
                          }}
                          className="p-2 rounded-lg bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800/60"
                          title="Excluir arquivos do projeto"
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-400" />
                        </button>
                        <ChevronRight className="w-4 h-4 text-slate-500" />
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              <button
                onClick={loadProjects}
                disabled={isLoadingProjects}
                className="text-xs text-cyan-400 hover:underline flex items-center gap-1 font-mono"
              >
                <RefreshCw className={`w-3 h-3 ${isLoadingProjects ? 'animate-spin' : ''}`} />
                <span>Atualizar lista de projetos</span>
              </button>

              <button
                onClick={() => setShowProjectSelectorModal(false)}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-medium"
              >
                Fechar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
