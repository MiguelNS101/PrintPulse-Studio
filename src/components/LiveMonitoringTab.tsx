import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Play,
  Square,
  Zap,
  Maximize2,
  Minimize2,
  Layers,
  Thermometer,
  Pause,
  Clock,
  HardDrive,
  FileText,
  ChevronDown,
  ChevronUp,
  Download,
  Flame,
  Radio,
  Video,
  Eye,
  ShieldCheck,
  CheckCircle2,
  AlertCircle,
  Smartphone,
  Sparkles,
  AlertTriangle,
} from 'lucide-react';
import {
  CameraConfig,
  SessionMetadata,
  PrinterTelemetry,
  LogEvent,
  AdbPhotoEvent,
  AdbConfig,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';
import { ConfigStorage } from '../services/storage';

interface LiveMonitoringTabProps {
  cameras: CameraConfig[];
  adbConfig: AdbConfig;
  setAdbConfig?: React.Dispatch<React.SetStateAction<AdbConfig>>;
  session: SessionMetadata | null;
  onStartSession: () => void;
  onStopSession: () => void;
  onManualTrigger: () => void;
  printerTelemetry: PrinterTelemetry | null;
  onPrinterAction: (action: 'pause' | 'resume' | 'toggle_light') => void;
  powerSaving: boolean;
}

export const LiveMonitoringTab: React.FC<LiveMonitoringTabProps> = ({
  cameras,
  adbConfig,
  setAdbConfig,
  session,
  onStartSession,
  onStopSession,
  onManualTrigger,
  printerTelemetry,
  onPrinterAction,
  powerSaving,
}) => {
  const bridge = TauriBridge.getInstance();

  const [logs, setLogs] = useState<LogEvent[]>(bridge.getLogs());
  const [isLogsOpen, setIsLogsOpen] = useState(false);
  const [latestPhoto, setLatestPhoto] = useState<AdbPhotoEvent | null>(null);
  const [photoFlash, setPhotoFlash] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'adb' | 'ffmpeg' | 'printer' | 'camera'>('all');

  // IP persistente do ADB exibido e editável no monitoramento
  const [adbIpInput, setAdbIpInput] = useState<string>(() => adbConfig.wifiAddress || ConfigStorage.getLastAdbIp());
  const [ipSavedAlert, setIpSavedAlert] = useState(false);

  useEffect(() => {
    if (adbConfig.wifiAddress) {
      setAdbIpInput(adbConfig.wifiAddress);
    }
  }, [adbConfig.wifiAddress]);

  const handleSaveAdbIp = () => {
    const clean = adbIpInput.trim();
    if (clean) {
      ConfigStorage.saveAdbIp(clean);
      const next = { ...adbConfig, wifiAddress: clean };
      ConfigStorage.saveAdbConfig(next);
      if (setAdbConfig) {
        setAdbConfig((prev) => ({ ...prev, wifiAddress: clean }));
      }
    }
    setIpSavedAlert(true);
    setTimeout(() => setIpSavedAlert(false), 2500);
  };

  // Referência para webcam real caso haja alguma câmera USB conectada
  const videoRefs = useRef<Record<string, HTMLVideoElement | null>>({});

  // Frames em tempo real de câmeras RTSP transmitidos pelo FFmpeg
  const [rtspFrames, setRtspFrames] = useState<Record<string, string>>({});
  const [rtspErrors, setRtspErrors] = useState<Record<string, string>>({});
  const [capturingFrame, setCapturingFrame] = useState<Record<string, boolean>>({});
  const [reconnectingCamera, setReconnectingCamera] = useState<Record<string, boolean>>({});

  const [cameraPhotos, setCameraPhotos] = useState<Record<string, AdbPhotoEvent>>({});
  const [cameraFlashes, setCameraFlashes] = useState<Record<string, boolean>>({});
  const [cameraPipExpanded, setCameraPipExpanded] = useState<Record<string, boolean>>({});

  // Inscrição em logs e fotos (apenas no montagem)
  useEffect(() => {
    const unsubLogs = bridge.subscribeLogs((newLog) => {
      setLogs((prev) => [newLog, ...prev.slice(0, 199)]);
    });

    const unsubPhotos = bridge.subscribePhotos((photo) => {
      const isPhone =
        (photo.cameraId === 'celular_adb' ||
          photo.cameraId === 'celular' ||
          (!photo.cameraId && !!photo.filename?.startsWith('celular_'))) &&
        !photo.localPath?.includes('fotos_rtsp_') &&
        !photo.localPath?.includes('fotos_usb_') &&
        !photo.localPath?.includes('fotos_dshow_');

      if (isPhone) {
        if (photo.previewUrl) {
          setLatestPhoto(photo);
          setPhotoFlash(true);
          setTimeout(() => setPhotoFlash(false), 500);
        } else if (photo.localPath) {
          bridge.getPhotoDataUrl(photo.localPath).then((dataUrl) => {
            if (dataUrl) {
              setLatestPhoto({ ...photo, previewUrl: dataUrl });
              setPhotoFlash(true);
              setTimeout(() => setPhotoFlash(false), 500);
            }
          });
        }
      } else if (photo.cameraId && photo.cameraId !== 'celular_adb' && photo.cameraId !== 'celular') {
        const cId = photo.cameraId;
        if (photo.previewUrl) {
          setCameraPhotos((prev) => ({ ...prev, [cId]: photo }));
        } else if (photo.localPath) {
          bridge.getPhotoDataUrl(photo.localPath).then((dataUrl) => {
            setCameraPhotos((prev) => ({ ...prev, [cId]: { ...photo, previewUrl: dataUrl || undefined } }));
          });
        } else {
          setCameraPhotos((prev) => ({ ...prev, [cId]: photo }));
        }
        setCameraFlashes((prev) => ({ ...prev, [cId]: true }));
        setCameraPipExpanded((prev) => ({ ...prev, [cId]: true }));
        setTimeout(() => {
          setCameraFlashes((prev) => ({ ...prev, [cId]: false }));
        }, 600);
        setTimeout(() => {
          setCameraPipExpanded((prev) => ({ ...prev, [cId]: false }));
        }, 4500);
      }
    });

    return () => {
      unsubLogs();
      unsubPhotos();
    };
  }, []);

  // Inicia o monitoramento contínuo e inteligente de fotos do celular via ADB
  useEffect(() => {
    if (adbConfig.enabled) {
      bridge.startAdbMonitoring().catch((err) => {
        console.warn('startAdbMonitoring notice:', err);
      });
    }
  }, [adbConfig.enabled, adbConfig.isConnected]);

  // Chave estável para evitar reconexões infinitas quando outro estado do app mudar
  const rtspCameras = cameras.filter((cam) => cam.enabled && cam.cameraType === 'rtsp');
  const rtspKey = rtspCameras.map((c) => `${c.id}:${c.source}`).join('|');

  useEffect(() => {
    if (rtspCameras.length === 0) return;

    const unsubsRtsp: Array<() => void> = [];

    rtspCameras.forEach((cam) => {
      bridge.addLog('info', 'camera', `Iniciando decodificação de preview RTSP para ${cam.name}...`);

      // Inicia o worker FFmpeg no backend Rust
      bridge.startCameraPreview(cam.id, cam.source).catch((err: any) => {
        setRtspErrors((prev) => ({ ...prev, [cam.id]: err.message || String(err) }));
      });

      // Se inscreve para receber os frames JPEG emitidos pelo backend
      const unsubFrame = bridge.subscribeCameraFrame(cam.id, (frameDataUrl) => {
        setRtspFrames((prev) => ({ ...prev, [cam.id]: frameDataUrl }));
        // Limpa erro anterior quando os frames começarem a fluir
        setRtspErrors((prev) => {
          if (!prev[cam.id]) return prev;
          const updated = { ...prev };
          delete updated[cam.id];
          return updated;
        });
      });
      unsubsRtsp.push(unsubFrame);

      // Se inscreve para capturar logs de erro do processo FFmpeg
      const unsubErr = bridge.subscribeCameraError(cam.id, (errMsg) => {
        setRtspErrors((prev) => ({ ...prev, [cam.id]: errMsg }));
      });
      unsubsRtsp.push(unsubErr);
    });

    return () => {
      unsubsRtsp.forEach((unsub) => unsub());
      rtspCameras.forEach((cam) => {
        bridge.stopCameraPreview(cam.id);
      });
    };
  }, [rtspKey]);

  // Inicializa streams reais de webcam para câmeras USB conectadas (com chave estável e limpeza contra vazamento)
  const usbCameras = cameras.filter((cam) => cam.enabled && cam.cameraType === 'usb');
  const usbKey = usbCameras.map((c) => `${c.id}:${c.source}`).join('|');

  useEffect(() => {
    if (usbCameras.length === 0 || typeof navigator === 'undefined' || !navigator.mediaDevices) {
      return;
    }

    let cancelled = false;
    const activeStreams: MediaStream[] = [];

    usbCameras.forEach(async (cam) => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: cam.id ? { deviceId: { exact: cam.id } } : true,
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        activeStreams.push(stream);
        const el = videoRefs.current[cam.id];
        if (el) {
          el.srcObject = stream;
          el.play().catch(() => {});
        }
      } catch {
        // Permissão não concedida ou dispositivo ocupado
      }
    });

    return () => {
      cancelled = true;
      activeStreams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
      Object.values(videoRefs.current).forEach((el) => {
        if (el && el.srcObject) {
          (el.srcObject as MediaStream).getTracks().forEach((t) => t.stop());
          el.srcObject = null;
        }
      });
    };
  }, [usbKey]);

  const activeCameras = cameras.filter((c) => c.enabled);

  const filteredLogs = logs.filter((l) => {
    if (logFilter === 'all') return true;
    return l.category === logFilter;
  });

  return (
    <div className="max-w-7xl mx-auto space-y-4 pb-16">
      {/* Barra de Controle de Sessão */}
      <div className="bg-slate-900/90 p-4 rounded-2xl border border-slate-800 shadow-md flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div
            className={`p-2.5 rounded-xl ${
              session?.isActive
                ? 'bg-rose-950/80 text-rose-400 border border-rose-800'
                : 'bg-slate-800 text-slate-400'
            }`}
          >
            <Radio className={`w-5 h-5 ${session?.isActive ? 'animate-pulse text-rose-500' : ''}`} />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-white">
                {session?.isActive ? 'SESSÃO DE GRAVAÇÃO ATIVA' : 'SISTEMA EM MODO STANDBY (PRONTO)'}
              </span>
              {session?.isActive && (
                <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 animate-pulse">
                  GRAVANDO EM DISCO
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400 font-mono">
              {session?.isActive
                ? `${session.sessionId} • ${session.totalSnapshots} fotos sincronizadas`
                : 'Inicie uma sessão para começar o monitoramento e gravação sob demanda.'}
            </p>
          </div>
        </div>

        {/* Botões Centrais */}
        <div className="flex items-center gap-2.5 w-full md:w-auto justify-end">
          <button
            onClick={onManualTrigger}
            disabled={!session?.isActive}
            className={`px-4 py-2 rounded-xl text-xs font-bold flex items-center gap-2 transition-all ${
              session?.isActive
                ? 'bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 shadow-md shadow-cyan-500/20 active:scale-95'
                : 'bg-slate-800/60 text-slate-500 border border-slate-800 cursor-not-allowed'
            }`}
          >
            <Zap className="w-4 h-4 fill-current" />
            <span>DISPARO MANUAL DE CAMADA</span>
          </button>

          {session?.isActive ? (
            <button
              onClick={onStopSession}
              className="px-5 py-2 rounded-xl text-xs font-extrabold bg-rose-600 hover:bg-rose-500 text-white shadow-lg shadow-rose-600/30 flex items-center gap-2 transition-all active:scale-95"
            >
              <Square className="w-4 h-4 fill-current" />
              <span>ENCERRAR SESSÃO</span>
            </button>
          ) : (
            <button
              onClick={onStartSession}
              className="px-5 py-2 rounded-xl text-xs font-extrabold bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-lg shadow-emerald-500/30 flex items-center gap-2 transition-all active:scale-95"
            >
              <Play className="w-4 h-4 fill-current" />
              <span>INICIAR GRAVAÇÃO DA SESSÃO</span>
            </button>
          )}
        </div>
      </div>

      {/* Barra de Telemetria (somente se conectada) */}
      {printerTelemetry && (
        <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/20 p-3.5 rounded-xl border border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-4 flex-wrap">
            <div className="flex items-center gap-1.5 font-bold text-white">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse"></span>
              <span>IMPRESSORA 3D</span>
              <span className="text-[10px] text-slate-400 font-mono font-normal">({printerTelemetry.currentFile})</span>
            </div>
            <div className="flex items-center gap-1 text-amber-400 font-mono">
              <Thermometer className="w-3.5 h-3.5" />
              <span>Bico: {printerTelemetry.nozzleTemp.toFixed(1)} / {printerTelemetry.nozzleTarget}°C</span>
            </div>
            <div className="flex items-center gap-1 text-cyan-400 font-mono">
              <span>Mesa: {printerTelemetry.bedTemp.toFixed(1)} / {printerTelemetry.bedTarget}°C</span>
            </div>
            <div className="flex items-center gap-1 text-slate-300 font-mono">
              <Layers className="w-3.5 h-3.5 text-slate-400" />
              <span>Camada: {printerTelemetry.currentLayer} de {printerTelemetry.totalLayers}</span>
            </div>
            <div className="flex items-center gap-1 text-slate-400 font-mono">
              <Clock className="w-3.5 h-3.5" />
              <span>Restante: {Math.floor(printerTelemetry.remainingTimeSeconds / 3600)}h {Math.floor((printerTelemetry.remainingTimeSeconds % 3600) / 60)}m</span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => onPrinterAction(printerTelemetry.state === 'PAUSED' ? 'resume' : 'pause')}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1 transition-all"
            >
              {printerTelemetry.state === 'PAUSED' ? <Play className="w-3 h-3 text-emerald-400" /> : <Pause className="w-3 h-3 text-amber-400" />}
              <span>{printerTelemetry.state === 'PAUSED' ? 'Retomar' : 'Pausar Impressão'}</span>
            </button>
            <button
              onClick={() => onPrinterAction('toggle_light')}
              className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-all"
              title="Ligar/Desligar LED"
            >
              💡 LED
            </button>
          </div>
        </div>
      )}

      {/* AVISO SE NENHUMA CÂMERA ESTIVER CADASTRADA */}
      {activeCameras.length === 0 && (
        <div className="bg-slate-900/80 border border-amber-900/50 p-6 rounded-2xl text-center space-y-2">
          <AlertTriangle className="w-8 h-8 text-amber-400 mx-auto" />
          <h3 className="text-sm font-bold text-white">Nenhuma Câmera Ativa para Visualização</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Acesse a aba <strong>1. Dispositivos & Config</strong> para escanear câmeras USB conectadas ou cadastrar uma Câmera IP (RTSP).
          </p>
        </div>
      )}

      {/* GRID ADAPTATIVO DE VÍDEO REAL */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-4">
        {/* QUADRANTE DEDICADO DO CELULAR (OPEN CAMERA VIA ADB) */}
        <div
          className={`relative rounded-2xl overflow-hidden border bg-black shadow-lg flex flex-col group transition-all duration-300 ${
            photoFlash ? 'ring-4 ring-cyan-400 scale-[1.01]' : 'border-emerald-800/60 hover:border-emerald-600'
          }`}
        >
          {/* Header do Quadrante */}
          <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/90 via-black/40 to-transparent p-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="p-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold">
                <Smartphone className="w-3.5 h-3.5" />
              </div>
              <div>
                <span className="font-bold text-xs text-white drop-shadow">
                  Celular Android {adbConfig.deviceModel ? `(${adbConfig.deviceModel})` : '(Open Camera / Câmera Padrão)'}
                </span>
                <span className="block text-[10px] text-emerald-400 font-mono flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse inline-block" />
                  DETECÇÃO AUTOMÁTICA ATIVA (Camera & OpenCamera)
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  try {
                    await bridge.testAdbPhotoCapture();
                  } catch (e: any) {
                    alert(`Erro ao acionar celular via ADB: ${e.message || e}`);
                  }
                }}
                className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg flex items-center gap-1 transition-all shadow-sm"
                title="Dispara o obturador do celular via ADB e sincroniza a foto imediatamente"
              >
                <Camera className="w-3 h-3" />
                <span>📸 Disparar Celular</span>
              </button>
              <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-950/80 text-emerald-300 border border-emerald-700">
                TIMELAPSE ADB
              </span>
            </div>
          </div>

          {/* Área da Imagem do Celular (sem mockups falsos) */}
          <div className="relative aspect-video w-full bg-slate-950 flex items-center justify-center overflow-hidden">
            {latestPhoto?.previewUrl ? (
              <img src={latestPhoto.previewUrl} alt="Foto Capturada" className="w-full h-full object-contain" />
            ) : (
              <div className="text-center p-6 text-slate-500 space-y-3">
                <Smartphone className="w-10 h-10 mx-auto text-slate-700" />
                <div>
                  <p className="text-xs text-slate-300 font-medium">Aguardando fotos do celular...</p>
                  <p className="text-[11px] text-slate-400 max-w-xs mx-auto mt-0.5">
                    Tire uma foto diretamente no celular (aplicativo de câmera, tecla volume ou microswitch) ou clique abaixo: a foto será reconhecida e aparecerá aqui em alta definição!
                  </p>
                </div>
                <button
                  onClick={async () => {
                    try {
                      await bridge.testAdbPhotoCapture();
                    } catch (e: any) {
                      alert(`Falha ao testar celular: ${e.message || e}`);
                    }
                  }}
                  className="px-3 py-1.5 text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-emerald-300 rounded-lg border border-emerald-800/80 transition-colors inline-flex items-center gap-1.5 shadow"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>📸 Tirar Foto de Teste via ADB</span>
                </button>
              </div>
            )}

            {latestPhoto?.previewUrl && (
              <div className="absolute top-12 right-2 opacity-0 group-hover:opacity-100 transition-opacity z-20">
                <button
                  onClick={async () => {
                    try {
                      await bridge.testAdbPhotoCapture();
                    } catch (e: any) {
                      alert(`Erro: ${e.message || e}`);
                    }
                  }}
                  className="px-2 py-1 bg-black/80 hover:bg-black text-emerald-300 text-[10px] font-mono rounded border border-emerald-800 backdrop-blur shadow"
                  title="Tirar e sincronizar nova foto agora via ADB"
                >
                  📸 Nova Foto
                </button>
              </div>
            )}

            {photoFlash && <div className="absolute inset-0 bg-white/40 pointer-events-none animate-ping"></div>}

            {latestPhoto && (
              <div className="absolute bottom-2 left-2 z-20 bg-black/80 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-slate-800 text-[11px] font-mono flex items-center gap-2 text-slate-200">
                <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                <span>Foto #{latestPhoto.snapshotIndex}</span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-400">{latestPhoto.timestamp}</span>
              </div>
            )}
          </div>

          {/* Barra de Conexão Rápida e Auto-Descoberta do ADB */}
          <div className="bg-slate-950/95 border-t border-slate-800 p-2.5 px-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[11px] text-slate-400 font-medium">IP Wi-Fi (ADB):</span>
              <input
                type="text"
                value={adbIpInput}
                onChange={(e) => setAdbIpInput(e.target.value)}
                placeholder="Auto-detectado na rede"
                className="bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg px-2.5 py-1 text-xs text-emerald-300 font-mono w-40 outline-none"
              />
              <button
                onClick={handleSaveAdbIp}
                className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold rounded-lg text-[11px] transition-colors border border-slate-700"
              >
                {ipSavedAlert ? '✓ IP Salvo!' : 'Salvar IP'}
              </button>
            </div>

            <div className="flex items-center gap-2 text-[11px]">
              <button
                onClick={async () => {
                  try {
                    const res = await bridge.autoDiscoverAdb(adbIpInput || undefined);
                    const isWifi = res.serial.includes(':');
                    if (isWifi) {
                      setAdbIpInput(res.serial);
                      ConfigStorage.saveAdbIp(res.serial);
                    }
                    const nextCfg: AdbConfig = {
                      ...adbConfig,
                      enabled: true,
                      isConnected: true,
                      deviceModel: res.model,
                      serial: res.serial,
                      batteryLevel: res.batteryLevel,
                      connectionMode: isWifi ? 'wifi' : adbConfig.connectionMode,
                      wifiAddress: isWifi ? res.serial : adbConfig.wifiAddress,
                    };
                    ConfigStorage.saveAdbConfig(nextCfg);
                    if (setAdbConfig) {
                      setAdbConfig((prev) => ({
                        ...prev,
                        enabled: true,
                        isConnected: true,
                        deviceModel: res.model,
                        serial: res.serial,
                        batteryLevel: res.batteryLevel,
                        connectionMode: isWifi ? 'wifi' : prev.connectionMode,
                        wifiAddress: isWifi ? res.serial : prev.wifiAddress,
                      }));
                    }
                    alert(`Celular encontrado e conectado automaticamente!\nAparelho: ${res.model} (${res.serial})`);
                  } catch (e: any) {
                    alert(`Erro na auto-descoberta ADB: ${e.message || e}`);
                  }
                }}
                className="px-2.5 py-1 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold transition-colors shadow-sm"
                title="Varre automaticamente USB e Wi-Fi local (porta 5555) sem precisar olhar o IP no celular"
              >
                🔍 Auto-Conectar (Sem IP)
              </button>
              <button
                onClick={async () => {
                  handleSaveAdbIp();
                  try {
                    const res = await bridge.testAdbConnection(adbIpInput || undefined, true);
                    const isWifi = res.serial.includes(':');
                    if (isWifi) {
                      setAdbIpInput(res.serial);
                      ConfigStorage.saveAdbIp(res.serial);
                    }
                    if (setAdbConfig) {
                      setAdbConfig((prev) => ({
                        ...prev,
                        isConnected: true,
                        deviceModel: res.model,
                        serial: res.serial,
                        batteryLevel: res.batteryLevel,
                        wifiAddress: isWifi ? res.serial : prev.wifiAddress,
                      }));
                    }
                    alert(`Conectado com sucesso ao aparelho: ${res.model} (${res.serial})`);
                  } catch (e: any) {
                    alert(`Erro ao conectar via ADB: ${e.message || e}`);
                  }
                }}
                className="text-emerald-400 hover:text-emerald-300 hover:underline font-mono"
              >
                ⚡ Testar IP
              </button>
            </div>
          </div>
        </div>

        {/* QUADRANTES DEDICADOS PARA CELULARES EXTRAS VIA ADB */}
        {(adbConfig.devices || [])
          .filter((dev) => dev.enabled)
          .map((dev) => {
            const devPhoto = cameraPhotos[dev.id];
            const devFlash = cameraFlashes[dev.id];
            const targetSerial = dev.connectionMode === 'wifi' ? dev.wifiAddress || dev.serial : dev.serial;
            return (
              <div
                key={dev.id}
                className={`relative rounded-2xl overflow-hidden border bg-black shadow-lg flex flex-col group transition-all duration-300 ${
                  devFlash ? 'ring-4 ring-emerald-400 scale-[1.01]' : 'border-emerald-800/50 hover:border-emerald-600'
                }`}
              >
                <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/90 via-black/40 to-transparent p-3 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="p-1.5 rounded-lg bg-emerald-600 text-slate-950 font-bold">
                      <Smartphone className="w-3.5 h-3.5" />
                    </div>
                    <div>
                      <span className="font-bold text-xs text-white drop-shadow">{dev.name}</span>
                      <span className="block text-[10px] text-emerald-400 font-mono">
                        ADB MULTI-CELULAR ({targetSerial || dev.connectionMode.toUpperCase()})
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={async () => {
                        try {
                          await bridge.testAdbPhotoCapture(dev.remotePath, targetSerial, dev.id, dev.name);
                        } catch (e: any) {
                          alert(`Erro ao acionar ${dev.name}: ${e.message || e}`);
                        }
                      }}
                      className="px-2.5 py-1 text-[11px] font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 rounded-lg flex items-center gap-1 transition-all shadow-sm"
                    >
                      <Camera className="w-3 h-3" />
                      <span>📸 Disparar</span>
                    </button>
                  </div>
                </div>

                <div className="relative aspect-video w-full bg-slate-950 flex items-center justify-center overflow-hidden">
                  {devPhoto?.previewUrl ? (
                    <img src={devPhoto.previewUrl} alt={dev.name} className="w-full h-full object-contain" />
                  ) : (
                    <div className="text-center p-6 text-slate-500 space-y-2">
                      <Smartphone className="w-9 h-9 mx-auto text-slate-700" />
                      <p className="text-xs text-slate-300 font-medium">{dev.name} pronto para disparo sincronizado</p>
                      <p className="text-[11px] text-slate-400 max-w-xs mx-auto">
                        Dispara automaticamente junto com o celular principal a cada camada!
                      </p>
                    </div>
                  )}
                  {devFlash && <div className="absolute inset-0 bg-white/40 pointer-events-none animate-ping" />}
                  {devPhoto && (
                    <div className="absolute bottom-2 left-2 z-20 bg-black/80 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-slate-800 text-[11px] font-mono flex items-center gap-2 text-slate-200">
                      <Sparkles className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Foto #{devPhoto.snapshotIndex}</span>
                      <span className="text-slate-500">•</span>
                      <span className="text-slate-400">{devPhoto.timestamp}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

        {/* QUADRANTES PARA CÂMERAS CONECTADAS */}
        {activeCameras.map((cam) => (
          <div
            key={cam.id}
            className="relative rounded-2xl overflow-hidden border border-slate-800 bg-black shadow-lg flex flex-col group hover:border-slate-700 transition-all"
          >
            {/* Header */}
            <div className="absolute top-0 left-0 right-0 z-20 bg-gradient-to-b from-black/90 via-black/40 to-transparent p-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div
                  className={`p-1.5 rounded-lg ${
                    cam.cameraType === 'rtsp' ? 'bg-cyan-500 text-slate-950' : 'bg-blue-500 text-white'
                  }`}
                >
                  {cam.cameraType === 'rtsp' ? <Radio className="w-3.5 h-3.5" /> : <Video className="w-3.5 h-3.5" />}
                </div>
                <div>
                  <span className="font-bold text-xs text-white drop-shadow">{cam.name}</span>
                  <span className="block text-[10px] text-slate-400 font-mono">
                    {cam.cameraType === 'rtsp' ? 'RTSP TCP' : `USB (${cam.source})`}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {session?.isActive && cam.recordContinuousVideo && !cam.liveViewOnly && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-rose-950/80 text-rose-300 border border-rose-700 animate-pulse">
                    REC VÍDEO
                  </span>
                )}
                {cam.captureTimelapsePhoto && !cam.liveViewOnly && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-950/80 text-emerald-300 border border-emerald-700">
                    TIMELAPSE
                  </span>
                )}
                {cam.liveViewOnly && (
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded-full bg-cyan-950/80 text-cyan-300 border border-cyan-800">
                    AO VIVO
                  </span>
                )}
              </div>
            </div>

            {/* Elemento de Vídeo Real */}
            <div className="relative aspect-video w-full bg-slate-950 flex items-center justify-center overflow-hidden">
              {cam.cameraType === 'usb' ? (
                <video
                  ref={(el) => {
                    videoRefs.current[cam.id] = el;
                  }}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              ) : rtspFrames[cam.id] ? (
                <div className="relative w-full h-full group/frame">
                  <img
                    src={rtspFrames[cam.id]}
                    alt={cam.name}
                    className="w-full h-full object-cover"
                  />
                  {/* Aviso de erro sobreposto preservando o frame já recebido */}
                  {rtspErrors[cam.id] && (
                    <div className="absolute top-2 left-2 right-2 px-2.5 py-1.5 bg-slate-950/90 border border-amber-600/60 text-amber-300 text-[11px] rounded backdrop-blur flex items-center justify-between z-20 shadow-lg">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span className="truncate">{rtspErrors[cam.id]}</span>
                      </div>
                      <button
                        onClick={async () => {
                          setReconnectingCamera((prev) => ({ ...prev, [cam.id]: true }));
                          try {
                            await bridge.stopCameraPreview(cam.id);
                            await bridge.startCameraPreview(cam.id, cam.source);
                          } catch (e: any) {
                            setRtspErrors((prev) => ({ ...prev, [cam.id]: e.message || String(e) }));
                          } finally {
                            setReconnectingCamera((prev) => ({ ...prev, [cam.id]: false }));
                          }
                        }}
                        disabled={reconnectingCamera[cam.id]}
                        className="ml-2 text-cyan-300 hover:text-cyan-200 underline font-semibold text-[10px] shrink-0"
                      >
                        {reconnectingCamera[cam.id] ? 'Reconectando...' : 'Reconectar'}
                      </button>
                    </div>
                  )}
                  {/* Botão sutil de captura rápida sob demanda sobre a imagem */}
                  <div className="absolute top-2 right-2 opacity-0 group-hover/frame:opacity-100 transition-opacity flex items-center gap-1.5 z-20">
                    <button
                      onClick={async () => {
                        setCapturingFrame((prev) => ({ ...prev, [cam.id]: true }));
                        try {
                          const frame = await bridge.grabRtspFrame(cam.source);
                          if (frame) setRtspFrames((prev) => ({ ...prev, [cam.id]: frame }));
                        } catch (e: any) {
                          alert(`Erro ao atualizar frame: ${e.message || e}`);
                        } finally {
                          setCapturingFrame((prev) => ({ ...prev, [cam.id]: false }));
                        }
                      }}
                      disabled={capturingFrame[cam.id]}
                      className="px-2 py-1 bg-black/80 hover:bg-black text-cyan-300 text-[10px] font-mono rounded border border-cyan-800 backdrop-blur shadow"
                      title="Forçar captura de frame estático"
                    >
                      {capturingFrame[cam.id] ? 'Capturando...' : '📸 Novo Frame'}
                    </button>
                  </div>
                </div>
              ) : rtspErrors[cam.id] ? (
                <div className="text-center p-6 text-rose-400 space-y-3 bg-rose-950/20 w-full h-full flex flex-col items-center justify-center">
                  <AlertTriangle className="w-8 h-8 text-rose-500 animate-pulse" />
                  <div>
                    <p className="text-xs font-bold text-rose-300">Falha ao Conectar Câmera RTSP</p>
                    <p className="text-[11px] text-rose-400/90 font-mono mt-1 max-w-sm px-2 break-all bg-rose-950/50 py-1 rounded border border-rose-900/50">
                      {rtspErrors[cam.id]}
                    </p>
                    <p className="text-[10px] text-slate-400 mt-2 max-w-xs mx-auto">
                      Verifique se a impressora/câmera está ligada na mesma rede local e se o usuário e senha estão corretos.
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      onClick={async () => {
                        setCapturingFrame((prev) => ({ ...prev, [cam.id]: true }));
                        try {
                          const frame = await bridge.grabRtspFrame(cam.source);
                          if (frame) {
                            setRtspFrames((prev) => ({ ...prev, [cam.id]: frame }));
                            setRtspErrors((prev) => {
                              const copy = { ...prev };
                              delete copy[cam.id];
                              return copy;
                            });
                          }
                        } catch (e: any) {
                          setRtspErrors((prev) => ({ ...prev, [cam.id]: e.message || String(e) }));
                        } finally {
                          setCapturingFrame((prev) => ({ ...prev, [cam.id]: false }));
                        }
                      }}
                      disabled={capturingFrame[cam.id]}
                      className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-cyan-300 font-medium rounded-lg border border-cyan-800/80 transition-all flex items-center gap-1.5"
                    >
                      {capturingFrame[cam.id] ? 'Capturando...' : '📸 Capturar Snapshot'}
                    </button>
                    <button
                      onClick={async () => {
                        setReconnectingCamera((prev) => ({ ...prev, [cam.id]: true }));
                        setRtspErrors((prev) => {
                          const copy = { ...prev };
                          delete copy[cam.id];
                          return copy;
                        });
                        try {
                          await bridge.stopCameraPreview(cam.id);
                          await bridge.startCameraPreview(cam.id, cam.source);
                        } catch (e: any) {
                          setRtspErrors((prev) => ({ ...prev, [cam.id]: e.message || String(e) }));
                        } finally {
                          setReconnectingCamera((prev) => ({ ...prev, [cam.id]: false }));
                        }
                      }}
                      disabled={reconnectingCamera[cam.id]}
                      className="px-3 py-1.5 text-xs bg-cyan-600 hover:bg-cyan-500 text-slate-950 font-bold rounded-lg shadow-md transition-all flex items-center gap-1.5"
                    >
                      {reconnectingCamera[cam.id] ? 'Reconectando...' : '🔄 Tentar Novamente'}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-center p-6 text-slate-500 space-y-3">
                  <div className="w-10 h-10 mx-auto relative flex items-center justify-center">
                    <div className="w-10 h-10 rounded-full border-2 border-cyan-500/30 border-t-cyan-400 animate-spin" />
                    <Radio className="w-5 h-5 text-cyan-400 absolute" />
                  </div>
                  <div>
                    <p className="text-xs text-slate-200 font-bold">Conectando ao Fluxo RTSP...</p>
                    <p className="text-[11px] text-slate-400 font-mono truncate max-w-xs mx-auto mt-0.5">{cam.source}</p>
                    <p className="text-[10px] text-slate-500 mt-1">
                      Iniciando decodificador FFmpeg sobre TCP. Aguardando keyframe...
                    </p>
                  </div>
                  <div className="flex items-center justify-center gap-2 pt-1">
                    <button
                      onClick={async () => {
                        setCapturingFrame((prev) => ({ ...prev, [cam.id]: true }));
                        try {
                          bridge.addLog('info', 'camera', `Requisitando frame de ${cam.name}...`);
                          const frame = await bridge.grabRtspFrame(cam.source);
                          if (frame) {
                            setRtspFrames((prev) => ({ ...prev, [cam.id]: frame }));
                          }
                        } catch (e: any) {
                          setRtspErrors((prev) => ({ ...prev, [cam.id]: e.message || String(e) }));
                        } finally {
                          setCapturingFrame((prev) => ({ ...prev, [cam.id]: false }));
                        }
                      }}
                      disabled={capturingFrame[cam.id]}
                      className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-cyan-300 font-medium rounded-lg border border-cyan-900/60 transition-colors flex items-center gap-1"
                    >
                      {capturingFrame[cam.id] ? 'Capturando...' : '📸 Capturar Snapshot'}
                    </button>
                    <button
                      onClick={async () => {
                        setReconnectingCamera((prev) => ({ ...prev, [cam.id]: true }));
                        try {
                          await bridge.stopCameraPreview(cam.id);
                          await bridge.startCameraPreview(cam.id, cam.source);
                        } catch (e: any) {
                          setRtspErrors((prev) => ({ ...prev, [cam.id]: e.message || String(e) }));
                        } finally {
                          setReconnectingCamera((prev) => ({ ...prev, [cam.id]: false }));
                        }
                      }}
                      disabled={reconnectingCamera[cam.id]}
                      className="px-3 py-1.5 text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg border border-slate-700 transition-colors"
                    >
                      {reconnectingCamera[cam.id] ? 'Reconectando...' : 'Reconectar'}
                    </button>
                  </div>
                </div>
              )}

              {cameraFlashes[cam.id] && (
                <div className="absolute inset-0 bg-white/40 pointer-events-none animate-ping z-30"></div>
              )}

              {/* Overlay Inferior */}
              <div className="absolute bottom-2 left-2 z-20 bg-black/80 backdrop-blur-sm px-2.5 py-1 rounded-lg border border-slate-800 text-[11px] font-mono flex items-center gap-2 text-slate-200">
                <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
                <span>{powerSaving ? '15 FPS (Eco)' : `${cam.fps || 30} FPS`}</span>
                <span className="text-slate-500">•</span>
                <span className="text-slate-400">{cam.resolution || '1080p'}</span>
              </div>

              {cameraPhotos[cam.id] && (
                <div
                  onClick={() =>
                    setCameraPipExpanded((prev) => ({ ...prev, [cam.id]: !prev[cam.id] }))
                  }
                  className="absolute bottom-2 right-2 z-30 cursor-pointer transition-all duration-300"
                  title="Clique para expandir/recolher miniatura PiP da última foto capturada nesta câmera"
                >
                  {cameraPipExpanded[cam.id] && cameraPhotos[cam.id].previewUrl ? (
                    <div className="bg-slate-950/95 border-2 border-emerald-400 rounded-xl p-1.5 shadow-2xl w-44 space-y-1 animate-in fade-in zoom-in-95 duration-200">
                      <div className="relative aspect-video rounded-lg overflow-hidden bg-black">
                        <img
                          src={cameraPhotos[cam.id].previewUrl}
                          alt={`Foto ${cam.name}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-emerald-500 text-slate-950 font-extrabold text-[9px] font-mono uppercase shadow">
                          PiP • {cam.name}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] font-mono px-1 text-emerald-300">
                        <span className="flex items-center gap-1 font-bold">
                          <Camera className="w-3 h-3 text-emerald-400" />
                          Foto #{cameraPhotos[cam.id].snapshotIndex}
                        </span>
                        <span className="text-slate-400">{cameraPhotos[cam.id].timestamp}</span>
                      </div>
                    </div>
                  ) : (
                    <div className="bg-emerald-950/95 hover:bg-emerald-900 border border-emerald-500/80 px-2.5 py-1 rounded-lg text-[10px] font-mono text-emerald-300 flex items-center gap-1.5 shadow-lg">
                      <Camera className="w-3 h-3 text-emerald-400" />
                      <span>PiP Foto #{cameraPhotos[cam.id].snapshotIndex} ({cam.name})</span>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Terminal de Logs */}
      <div className="bg-slate-900/90 rounded-2xl border border-slate-800 shadow-md overflow-hidden">
        <div
          onClick={() => setIsLogsOpen(!isLogsOpen)}
          className="p-3.5 flex items-center justify-between cursor-pointer hover:bg-slate-800/40 transition-colors"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-slate-200">
            <FileText className="w-4 h-4 text-cyan-400" />
            <span>Terminal & Logs de Eventos em Tempo Real</span>
            <span className="text-[10px] font-mono bg-slate-800 px-2 py-0.5 rounded text-slate-400">
              {logs.length} eventos
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400 font-mono hidden sm:inline">
              {isLogsOpen ? 'Recolher' : 'Expandir'}
            </span>
            {isLogsOpen ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </div>
        </div>

        {isLogsOpen && (
          <div className="border-t border-slate-800 p-4 space-y-3">
            <div className="flex items-center gap-2 flex-wrap text-xs">
              <span className="text-slate-400 font-medium">Filtrar:</span>
              {(['all', 'adb', 'ffmpeg', 'camera', 'printer', 'cloud'] as const).map((cat) => (
                <button
                  key={cat}
                  onClick={() => setLogFilter(cat as any)}
                  className={`px-2.5 py-1 rounded-lg font-mono text-[11px] uppercase transition-all ${
                    logFilter === cat ? 'bg-cyan-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-400 hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <div className="bg-slate-950 rounded-xl p-3 border border-slate-800/80 max-h-56 overflow-y-auto font-mono text-xs space-y-1">
              {filteredLogs.map((l) => (
                <div key={l.id} className="flex items-start gap-2 leading-relaxed">
                  <span className="text-slate-500 select-none text-[11px]">{l.timestamp}</span>
                  <span
                    className={`text-[10px] uppercase px-1 rounded select-none ${
                      l.category === 'adb'
                        ? 'bg-emerald-950 text-emerald-400'
                        : l.category === 'ffmpeg'
                        ? 'bg-rose-950 text-rose-400'
                        : l.category === 'printer'
                        ? 'bg-amber-950 text-amber-400'
                        : l.category === 'cloud'
                        ? 'bg-blue-950 text-blue-400'
                        : 'bg-slate-800 text-slate-300'
                    }`}
                  >
                    {l.category}
                  </span>
                  <span
                    className={`${
                      l.level === 'error'
                        ? 'text-rose-400 font-bold'
                        : l.level === 'warn'
                        ? 'text-amber-300'
                        : l.level === 'success'
                        ? 'text-emerald-300'
                        : 'text-slate-300'
                    }`}
                  >
                    {l.message}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
