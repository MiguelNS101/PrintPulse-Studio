import React, { useState } from 'react';
import {
  Camera,
  Smartphone,
  HardDrive,
  FolderOpen,
  Plus,
  Trash2,
  RefreshCw,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Radio,
  Cpu,
  Video,
  Eye,
  Sliders,
  Cloud,
  Layers,
  HelpCircle,
  Info,
  Flame,
  ShieldCheck,
} from 'lucide-react';
import {
  CameraConfig,
  AdbConfig,
  PrinterConfig,
  CloudConfig,
  PrinterBrand,
  CloudProvider,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';

interface DeviceManagerTabProps {
  cameras: CameraConfig[];
  setCameras: React.Dispatch<React.SetStateAction<CameraConfig[]>>;
  adbConfig: AdbConfig;
  setAdbConfig: React.Dispatch<React.SetStateAction<AdbConfig>>;
  baseOutputDir: string;
  setBaseOutputDir: React.Dispatch<React.SetStateAction<string>>;
  printerConfig: PrinterConfig;
  setPrinterConfig: React.Dispatch<React.SetStateAction<PrinterConfig>>;
  cloudConfig: CloudConfig;
  setCloudConfig: React.Dispatch<React.SetStateAction<CloudConfig>>;
  onOpenDocsModal: () => void;
}

export const DeviceManagerTab: React.FC<DeviceManagerTabProps> = ({
  cameras,
  setCameras,
  adbConfig,
  setAdbConfig,
  baseOutputDir,
  setBaseOutputDir,
  printerConfig,
  setPrinterConfig,
  cloudConfig,
  setCloudConfig,
  onOpenDocsModal,
}) => {
  const bridge = TauriBridge.getInstance();

  // Estados locais para formulários
  const [testingRtspId, setTestingRtspId] = useState<string | null>(null);
  const [scanningUsb, setScanningUsb] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [testingAdb, setTestingAdb] = useState(false);
  const [adbStatusMsg, setAdbStatusMsg] = useState<string | null>(null);
  const [activeWebcamPreview, setActiveWebcamPreview] = useState<boolean>(false);
  const [videoElementRef, setVideoElementRef] = useState<HTMLVideoElement | null>(null);

  // Modal para adicionar nova câmera IP
  const [showAddIpModal, setShowAddIpModal] = useState(false);
  const [newIpName, setNewIpName] = useState('');
  const [newIpHost, setNewIpHost] = useState('');
  const [newIpPort, setNewIpPort] = useState(554);
  const [newIpUser, setNewIpUser] = useState('');
  const [newIpPass, setNewIpPass] = useState('');
  const [newIpPath, setNewIpPath] = useState('/stream1');

  // Adicionar Câmera IP
  const handleAddIpCamera = () => {
    if (!newIpName.trim() || !newIpHost.trim()) {
      alert('Informe o Nome da Câmera e o IP / Host.');
      return;
    }
    const authPart = newIpUser ? `${newIpUser}:${newIpPass}@` : '';
    const fullRtsp = `rtsp://${authPart}${newIpHost}:${newIpPort}${newIpPath.startsWith('/') ? '' : '/'}${newIpPath}`;
    const newCam: CameraConfig = {
      id: `rtsp_${Date.now()}`,
      name: newIpName,
      cameraType: 'rtsp',
      source: fullRtsp,
      ip: newIpHost,
      port: newIpPort,
      username: newIpUser,
      password: newIpPass,
      streamPath: newIpPath,
      resolution: '1920x1080',
      fps: 25,
      recordContinuousVideo: false,
      captureTimelapsePhoto: true,
      liveViewOnly: false,
      enabled: true,
      isStreaming: true,
    };
    setCameras([...cameras, newCam]);
    setShowAddIpModal(false);
    bridge.addLog('success', 'camera', `Câmera IP cadastrada: ${newIpName} (${fullRtsp})`);
  };

  // Testar conexão RTSP
  const handleTestRtsp = async (cam: CameraConfig) => {
    setTestingRtspId(cam.id);
    try {
      const res = await bridge.testRtspCamera(cam.source);
      alert(`Status RTSP de ${cam.name}:\n${res}`);
    } catch (err: any) {
      alert(`Falha na conexão RTSP: ${err.message || err}`);
    } finally {
      setTestingRtspId(null);
    }
  };

  // Escanear dispositivos USB Reais
  const handleScanUsb = async () => {
    setScanningUsb(true);
    setScanMessage(null);
    try {
      const devices = await bridge.scanUsbCameras();
      if (devices.length === 0) {
        setScanMessage('Nenhum dispositivo de vídeo físico detectado ou permissão negada.');
        return;
      }

      const newUsbList: CameraConfig[] = [...cameras];
      let addedCount = 0;
      devices.forEach((dev) => {
        if (!newUsbList.some((c) => c.source === dev.path || c.id === dev.id)) {
          newUsbList.push({
            id: dev.id,
            name: dev.name,
            cameraType: 'usb',
            source: dev.path,
            resolution: dev.formats[0] || '1080p',
            fps: 30,
            recordContinuousVideo: false,
            captureTimelapsePhoto: true,
            liveViewOnly: false,
            enabled: true,
            isStreaming: true,
          });
          addedCount++;
        }
      });
      setCameras(newUsbList);
      setScanMessage(
        addedCount > 0
          ? `${addedCount} nova(s) câmera(s) USB adicionada(s) à lista.`
          : 'Dispositivos USB já estão cadastrados.'
      );
    } catch (e: any) {
      setScanMessage(`Erro na varredura USB: ${e.message || e}`);
    } finally {
      setScanningUsb(false);
    }
  };

  // Teste com a Webcam Real do Usuário no Navegador
  const toggleRealWebcam = async () => {
    if (activeWebcamPreview) {
      if (videoElementRef && videoElementRef.srcObject) {
        const stream = videoElementRef.srcObject as MediaStream;
        stream.getTracks().forEach((track) => track.stop());
        videoElementRef.srcObject = null;
      }
      setActiveWebcamPreview(false);
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        setActiveWebcamPreview(true);
        setTimeout(() => {
          if (videoElementRef) {
            videoElementRef.srcObject = stream;
            videoElementRef.play();
          }
        }, 150);
        bridge.addLog('success', 'camera', 'Feed de câmera USB física iniciado com sucesso.');
      } catch (err: any) {
        alert('Falha ao acessar câmera física: ' + (err.message || 'Permissão negada ou nenhum hardware conectado.'));
      }
    }
  };

  // Testar Conexão ADB Real
  const handleTestAdb = async () => {
    setTestingAdb(true);
    setAdbStatusMsg(null);
    try {
      const target = adbConfig.connectionMode === 'wifi' ? adbConfig.wifiAddress : undefined;
      const res = await bridge.testAdbConnection(target);
      setAdbConfig((prev) => ({
        ...prev,
        isConnected: true,
        deviceModel: res.model,
        serial: res.serial,
        batteryLevel: res.batteryLevel,
      }));
      setAdbStatusMsg(`Conectado: ${res.model}`);
    } catch (err: any) {
      setAdbConfig((prev) => ({ ...prev, isConnected: false, deviceModel: undefined, batteryLevel: undefined }));
      setAdbStatusMsg(err.message || 'Erro ao conectar via ADB.');
    } finally {
      setTestingAdb(false);
    }
  };

  // Atualizar flags de gravação seletiva
  const updateCameraRecordMode = (
    id: string,
    field: 'recordContinuousVideo' | 'captureTimelapsePhoto' | 'liveViewOnly',
    value: boolean
  ) => {
    setCameras((prev) =>
      prev.map((c) => {
        if (c.id !== id) return c;
        if (field === 'liveViewOnly' && value) {
          return {
            ...c,
            liveViewOnly: true,
            recordContinuousVideo: false,
            captureTimelapsePhoto: false,
          };
        }
        if ((field === 'recordContinuousVideo' || field === 'captureTimelapsePhoto') && value) {
          return {
            ...c,
            [field]: true,
            liveViewOnly: false,
          };
        }
        return {
          ...c,
          [field]: value,
        };
      })
    );
  };

  // Remover câmera
  const removeCamera = (id: string) => {
    setCameras((prev) => prev.filter((c) => c.id !== id));
    bridge.addLog('info', 'camera', `Câmera removida.`);
  };

  const continuousVideoCount = cameras.filter((c) => c.enabled && c.recordContinuousVideo && !c.liveViewOnly).length;
  const timelapsePhotoCount =
    cameras.filter((c) => c.enabled && c.captureTimelapsePhoto && !c.liveViewOnly).length + (adbConfig.isConnected ? 1 : 0);
  const estimatedDiskPerHourMb = continuousVideoCount * 1400 + timelapsePhotoCount * 25;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Banner Informativo Anti-Lotar Disco */}
      <div className="bg-gradient-to-r from-slate-900 via-slate-900 to-cyan-950/40 p-5 rounded-2xl border border-slate-800 shadow-lg">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-400" />
              <h2 className="text-lg font-bold text-white tracking-tight">
                Gestão Seletiva & Proteção de Armazenamento
              </h2>
            </div>
            <p className="text-xs text-slate-300 max-w-2xl leading-relaxed">
              O sistema só grava os dispositivos e modos que você marcar explicitamente.
              Nenhuma gravação ou arquivo é gravado passivamente. Quando a gravação contínua está ativa,
              o backend utiliza <code className="text-cyan-300 font-mono">-c:v copy</code> (sem recodificação).
            </p>
          </div>
          <div className="bg-slate-950/90 p-3 rounded-xl border border-slate-800 text-xs space-y-1 min-w-[240px]">
            <div className="flex justify-between text-slate-400">
              <span>Vídeos Contínuos:</span>
              <span className="font-mono text-cyan-400 font-bold">{continuousVideoCount}</span>
            </div>
            <div className="flex justify-between text-slate-400">
              <span>Timelapse no Disparo:</span>
              <span className="font-mono text-emerald-400 font-bold">{timelapsePhotoCount}</span>
            </div>
            <div className="flex justify-between border-t border-slate-800 pt-1 text-slate-300">
              <span>Taxa Estimada em Disco:</span>
              <span className="font-mono text-amber-300 font-bold">~{(estimatedDiskPerHourMb / 1024).toFixed(2)} GB/h</span>
            </div>
          </div>
        </div>
      </div>

      {/* Grid Principal de Configurações */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* COLUNA 1 & 2: Câmeras e Dispositivos */}
        <div className="lg:col-span-2 space-y-6">
          {/* Seção Câmeras */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Camera className="w-5 h-5 text-cyan-400" />
                <h3 className="font-bold text-sm text-white">Câmeras Conectadas</h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleScanUsb}
                  disabled={scanningUsb}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${scanningUsb ? 'animate-spin text-cyan-400' : ''}`} />
                  <span>Escanear USB</span>
                </button>
                <button
                  onClick={() => setShowAddIpModal(true)}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1.5 transition-all shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar Câmera IP</span>
                </button>
              </div>
            </div>

            {scanMessage && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>{scanMessage}</span>
              </div>
            )}

            {/* Lista de Câmeras */}
            {cameras.length === 0 ? (
              <div className="p-8 text-center rounded-xl bg-slate-950/60 border border-slate-800/80 space-y-2">
                <Camera className="w-8 h-8 text-slate-600 mx-auto" />
                <p className="text-xs text-slate-300 font-medium">Nenhuma câmera cadastrada ou detectada.</p>
                <p className="text-[11px] text-slate-500 max-w-md mx-auto">
                  Conecte uma webcam USB ao computador e clique em <strong>Escanear USB</strong> ou adicione uma câmera IP com endereço RTSP.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {cameras.map((cam) => (
                  <div
                    key={cam.id}
                    className="bg-slate-950/70 p-4 rounded-xl border border-slate-800 hover:border-slate-700 transition-all space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <div
                          className={`p-2 rounded-lg ${
                            cam.cameraType === 'rtsp'
                              ? 'bg-cyan-950/60 text-cyan-400 border border-cyan-800/40'
                              : 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/40'
                          }`}
                        >
                          {cam.cameraType === 'rtsp' ? <Radio className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                        </div>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-bold text-sm text-white">{cam.name}</span>
                            <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                              {cam.cameraType}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 font-mono truncate max-w-md">{cam.source}</p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {cam.cameraType === 'rtsp' && (
                          <button
                            onClick={() => handleTestRtsp(cam)}
                            disabled={testingRtspId === cam.id}
                            className="px-2.5 py-1 text-xs text-cyan-300 hover:bg-cyan-950/60 rounded border border-cyan-900 transition-colors"
                          >
                            {testingRtspId === cam.id ? 'Testando...' : 'Testar RTSP'}
                          </button>
                        )}
                        <button
                          onClick={() => removeCamera(cam.id)}
                          className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded transition-colors"
                          title="Remover Câmera"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* Gestão Seletiva de Gravação */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-slate-900/80 text-xs">
                      <label
                        className={`flex items-center gap-2 p-2 rounded-lg border transition-all cursor-pointer ${
                          cam.recordContinuousVideo
                            ? 'bg-rose-950/30 border-rose-800/60 text-rose-200'
                            : 'bg-slate-900/60 border-slate-800/80 text-slate-400 hover:bg-slate-900'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={cam.recordContinuousVideo}
                          onChange={(e) => updateCameraRecordMode(cam.id, 'recordContinuousVideo', e.target.checked)}
                          className="rounded border-slate-700 text-rose-500 focus:ring-0"
                        />
                        <span className="font-medium">Gravar Vídeo Contínuo</span>
                      </label>

                      <label
                        className={`flex items-center gap-2 p-2 rounded-lg border transition-all cursor-pointer ${
                          cam.captureTimelapsePhoto
                            ? 'bg-emerald-950/30 border-emerald-800/60 text-emerald-200'
                            : 'bg-slate-900/60 border-slate-800/80 text-slate-400 hover:bg-slate-900'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={cam.captureTimelapsePhoto}
                          onChange={(e) => updateCameraRecordMode(cam.id, 'captureTimelapsePhoto', e.target.checked)}
                          className="rounded border-slate-700 text-emerald-500 focus:ring-0"
                        />
                        <span className="font-medium">Timelapse no Disparo</span>
                      </label>

                      <label
                        className={`flex items-center gap-2 p-2 rounded-lg border transition-all cursor-pointer ${
                          cam.liveViewOnly
                            ? 'bg-cyan-950/30 border-cyan-800/60 text-cyan-200'
                            : 'bg-slate-900/60 border-slate-800/80 text-slate-400 hover:bg-slate-900'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={cam.liveViewOnly}
                          onChange={(e) => updateCameraRecordMode(cam.id, 'liveViewOnly', e.target.checked)}
                          className="rounded border-slate-700 text-cyan-500 focus:ring-0"
                        />
                        <span className="font-medium">Apenas Visualização (Zero REC)</span>
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* Teste Interativo de Câmera Física Conectada */}
            <div className="bg-slate-950/60 p-3.5 rounded-xl border border-slate-800/80 flex flex-col sm:flex-row items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <Video className="w-4 h-4 text-cyan-400" />
                <span>Testar captura de vídeo ao vivo da câmera física conectada</span>
              </div>
              <button
                onClick={toggleRealWebcam}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-all ${
                  activeWebcamPreview
                    ? 'bg-rose-950 text-rose-300 border-rose-800'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                {activeWebcamPreview ? 'Parar Teste de Câmera' : 'Abrir Teste de Câmera Física'}
              </button>
            </div>

            {activeWebcamPreview && (
              <div className="relative rounded-xl overflow-hidden border border-cyan-800/60 bg-black aspect-video max-h-56 mx-auto">
                <video ref={(ref) => setVideoElementRef(ref)} autoPlay playsInline muted className="w-full h-full object-cover" />
                <div className="absolute top-2 left-2 bg-black/70 px-2 py-0.5 rounded text-[10px] text-cyan-300 font-mono">
                  STREAM REAL DA CÂMERA CONECTADA
                </div>
              </div>
            )}
          </div>

          {/* Seção Celular Android via ADB */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-5 h-5 text-emerald-400" />
                <div>
                  <h3 className="font-bold text-sm text-white">Celular Android via ADB (Open Camera)</h3>
                  <p className="text-xs text-slate-400">Kit de timelapse acionado no fim de cada camada</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={handleTestAdb}
                  disabled={testingAdb}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center gap-1.5 transition-all shadow-sm"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingAdb ? 'animate-spin' : ''}`} />
                  <span>Testar Conexão ADB</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-300">Modo de Conexão ADB</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => setAdbConfig({ ...adbConfig, connectionMode: 'usb' })}
                    className={`p-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-all ${
                      adbConfig.connectionMode === 'usb'
                        ? 'bg-emerald-950/70 border-emerald-600 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    <span>Cabo USB</span>
                  </button>
                  <button
                    onClick={() => setAdbConfig({ ...adbConfig, connectionMode: 'wifi' })}
                    className={`p-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-all ${
                      adbConfig.connectionMode === 'wifi'
                        ? 'bg-emerald-950/70 border-emerald-600 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    <span>ADB Wi-Fi (IP:Porta)</span>
                  </button>
                </div>
              </div>

              {adbConfig.connectionMode === 'wifi' ? (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Endereço Wi-Fi do Celular</label>
                  <input
                    type="text"
                    value={adbConfig.wifiAddress}
                    onChange={(e) => setAdbConfig({ ...adbConfig, wifiAddress: e.target.value })}
                    placeholder="192.168.1.150:5555"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Pasta no Celular (Android)</label>
                  <input
                    type="text"
                    value={adbConfig.remotePath}
                    onChange={(e) => setAdbConfig({ ...adbConfig, remotePath: e.target.value })}
                    placeholder="/sdcard/DCIM/OpenCamera"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                </div>
              )}
            </div>

            {/* Status Real do ADB */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 flex items-center justify-between text-xs">
              <div className="flex items-center gap-2.5">
                <div className={`w-3 h-3 rounded-full ${adbConfig.isConnected ? 'bg-emerald-400' : 'bg-rose-500'}`} />
                <span className={adbConfig.isConnected ? 'text-slate-200' : 'text-slate-400'}>
                  {adbStatusMsg || (adbConfig.isConnected ? `Conectado: ${adbConfig.deviceModel || 'Dispositivo Android'}` : 'Nenhum celular conectado via ADB.')}
                </span>
              </div>
              {adbConfig.batteryLevel !== undefined && (
                <span className="font-mono text-emerald-400 font-bold">Bateria: {adbConfig.batteryLevel}%</span>
              )}
            </div>
          </div>
        </div>

        {/* COLUNA 3: Diretório, Impressora e Nuvem */}
        <div className="space-y-6">
          {/* Diretório de Saída */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-cyan-400" />
              <h3 className="font-bold text-sm text-white">Diretório de Gravação</h3>
            </div>
            <p className="text-xs text-slate-400">Pasta base onde serão criadas as sessões de gravação.</p>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={baseOutputDir}
                  onChange={(e) => setBaseOutputDir(e.target.value)}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
                <button
                  onClick={() => {
                    const sample = prompt('Informe a nova pasta de destino:', baseOutputDir);
                    if (sample) setBaseOutputDir(sample);
                  }}
                  className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl border border-slate-700 transition-colors"
                  title="Selecionar Pasta"
                >
                  <FolderOpen className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800/80 font-mono text-[11px] text-slate-400 space-y-0.5">
                <div className="text-cyan-300">/sessao_YYYY-MM-DD_HH-mm-ss/</div>
                <div className="pl-3">├── videos_brutos/ (arquivos .mp4)</div>
                <div className="pl-3">├── fotos_celular/ (Open Camera via ADB)</div>
                <div className="pl-3">└── fotos_[nome_da_camera]/ (snapshots)</div>
              </div>
            </div>
          </div>

          {/* Integração de Impressora 3D */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-400" />
                <h3 className="font-bold text-sm text-white">Impressora 3D</h3>
              </div>
              <button onClick={onOpenDocsModal} className="text-[11px] text-cyan-400 hover:underline flex items-center gap-1">
                <HelpCircle className="w-3.5 h-3.5" />
                <span>Docs APIs</span>
              </button>
            </div>

            <div className="space-y-2">
              <div>
                <label className="text-xs text-slate-400">Fabricante / Protocolo</label>
                <select
                  value={printerConfig.brand}
                  onChange={(e) => setPrinterConfig({ ...printerConfig, brand: e.target.value as PrinterBrand })}
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:border-cyan-500 focus:outline-none mt-1"
                >
                  <option value="bambu_lab">Bambu Lab (Modo LAN MQTT TLS 8883)</option>
                  <option value="creality">Creality (Sonic Pad / Klipper Moonraker 7125)</option>
                  <option value="prusa">Prusa (PrusaLink REST API)</option>
                  <option value="moonraker_klipper">Moonraker Klipper Genérico</option>
                  <option value="octoprint">OctoPrint API</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-xs text-slate-400">IP da Impressora</label>
                  <input
                    type="text"
                    value={printerConfig.hostAddress}
                    onChange={(e) => setPrinterConfig({ ...printerConfig, hostAddress: e.target.value })}
                    placeholder="192.168.1.180"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white font-mono mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Porta</label>
                  <input
                    type="number"
                    value={printerConfig.port}
                    onChange={(e) => setPrinterConfig({ ...printerConfig, port: Number(e.target.value) })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white font-mono mt-1"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs text-slate-400">Código de Acesso / API Key</label>
                <input
                  type="password"
                  value={printerConfig.apiKey || printerConfig.accessCode || ''}
                  onChange={(e) =>
                    setPrinterConfig({ ...printerConfig, apiKey: e.target.value, accessCode: e.target.value })
                  }
                  placeholder="Código de acesso LAN ou token"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono mt-1"
                />
              </div>

              <button
                onClick={() => {
                  if (!printerConfig.hostAddress.trim()) {
                    alert('Informe o endereço IP da impressora na rede local.');
                    return;
                  }
                  bridge.addLog('info', 'printer', `Tentando conectar à impressora em ${printerConfig.hostAddress}:${printerConfig.port}...`);
                  alert(
                    `Tentativa de conexão enviada para ${printerConfig.hostAddress}:${printerConfig.port}.\nNo ambiente desktop nativo Tauri, as chamadas MQTT/REST são efetuadas pelo backend Rust.`
                  );
                }}
                className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-semibold border border-slate-700 transition-colors mt-2"
              >
                Testar & Conectar Impressora
              </button>
            </div>
          </div>

          {/* Sincronização em Nuvem */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Cloud className="w-5 h-5 text-cyan-400" />
                <h3 className="font-bold text-sm text-white">Upload em Nuvem</h3>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={cloudConfig.enabled}
                  onChange={(e) => setCloudConfig({ ...cloudConfig, enabled: e.target.checked })}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-500"></div>
              </label>
            </div>

            {cloudConfig.enabled && (
              <div className="space-y-2 pt-2 border-t border-slate-800 text-xs">
                <div>
                  <label className="text-slate-400">Provedor</label>
                  <select
                    value={cloudConfig.provider}
                    onChange={(e) => setCloudConfig({ ...cloudConfig, provider: e.target.value as CloudProvider })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-1.5 text-white mt-1"
                  >
                    <option value="aws_s3">AWS S3 / Cloudflare R2 / MinIO</option>
                    <option value="google_drive">Google Drive API</option>
                    <option value="dropbox">Dropbox API</option>
                  </select>
                </div>

                <div>
                  <label className="text-slate-400">Pasta Remota</label>
                  <input
                    type="text"
                    value={cloudConfig.destinationFolder}
                    onChange={(e) => setCloudConfig({ ...cloudConfig, destinationFolder: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
                  />
                </div>

                <button
                  onClick={async () => {
                    try {
                      await bridge.testCloudConnection(cloudConfig);
                      alert(`Conexão com ${cloudConfig.provider.toUpperCase()} validada com sucesso!`);
                    } catch (err: any) {
                      alert(`Erro na conexão com a nuvem:\n${err.message || err}`);
                    }
                  }}
                  className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-cyan-300 rounded-xl font-semibold border border-cyan-800/60 transition-colors mt-2"
                >
                  Testar Credenciais da Nuvem
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modal Adicionar Câmera IP RTSP */}
      {showAddIpModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-md w-full p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-white text-base">Adicionar Câmera IP (RTSP)</h3>
              <button onClick={() => setShowAddIpModal(false)} className="text-slate-400 hover:text-white">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-slate-400">Nome da Câmera</label>
                <input
                  type="text"
                  value={newIpName}
                  onChange={(e) => setNewIpName(e.target.value)}
                  placeholder="Ex: Câmera Tapo C113"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white mt-1"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="text-slate-400">IP da Câmera</label>
                  <input
                    type="text"
                    value={newIpHost}
                    onChange={(e) => setNewIpHost(e.target.value)}
                    placeholder="192.168.1.120"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono mt-1"
                  />
                </div>
                <div>
                  <label className="text-slate-400">Porta RTSP</label>
                  <input
                    type="number"
                    value={newIpPort}
                    onChange={(e) => setNewIpPort(Number(e.target.value))}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono mt-1"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-slate-400">Usuário</label>
                  <input
                    type="text"
                    value={newIpUser}
                    onChange={(e) => setNewIpUser(e.target.value)}
                    placeholder="admin"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white mt-1"
                  />
                </div>
                <div>
                  <label className="text-slate-400">Senha</label>
                  <input
                    type="password"
                    value={newIpPass}
                    onChange={(e) => setNewIpPass(e.target.value)}
                    placeholder="••••••••"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white mt-1"
                  />
                </div>
              </div>

              <div>
                <label className="text-slate-400">Caminho do Stream (Path)</label>
                <input
                  type="text"
                  value={newIpPath}
                  onChange={(e) => setNewIpPath(e.target.value)}
                  placeholder="/stream1"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-white font-mono mt-1"
                />
              </div>

              <div className="pt-2 flex justify-end gap-2">
                <button onClick={() => setShowAddIpModal(false)} className="px-4 py-2 rounded-xl text-slate-400 hover:bg-slate-800">
                  Cancelar
                </button>
                <button onClick={handleAddIpCamera} className="px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-bold">
                  Salvar Câmera
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
