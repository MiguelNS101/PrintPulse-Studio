import React, { useState, useRef, useEffect } from 'react';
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
  Save,
  Download,
  Upload,
  Check,
  Edit2,
  X,
  Bell,
  Volume2,
} from 'lucide-react';
import {
  CameraConfig,
  AdbConfig,
  AdbDeviceTarget,
  PrinterConfig,
  CloudConfig,
  PrinterBrand,
  CloudProvider,
  NotificationConfig,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';
import { ConfigStorage } from '../services/storage';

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
  notificationConfig: NotificationConfig;
  setNotificationConfig: React.Dispatch<React.SetStateAction<NotificationConfig>>;
  onConnectPrinter: (cfg: PrinterConfig) => Promise<void>;
  onOpenDocsModal: () => void;
  lastSaved?: string | null;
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
  notificationConfig,
  setNotificationConfig,
  onConnectPrinter,
  onOpenDocsModal,
  lastSaved,
}) => {
  const bridge = TauriBridge.getInstance();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Feedback de salvamento manual
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  // Estados locais para formulários
  const [testingRtspId, setTestingRtspId] = useState<string | null>(null);
  const [scanningUsb, setScanningUsb] = useState(false);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [testingAdb, setTestingAdb] = useState(false);
  const [enablingTcpip, setEnablingTcpip] = useState(false);
  const [testingPhoto, setTestingPhoto] = useState(false);
  const [testPhotoResult, setTestPhotoResult] = useState<string | null>(null);
  const [adbStatusMsg, setAdbStatusMsg] = useState<string | null>(null);
  const [scanningAllPhones, setScanningAllPhones] = useState(false);
  const [testingExtraPhoneId, setTestingExtraPhoneId] = useState<string | null>(null);
  const [testingExtraPhotoId, setTestingExtraPhotoId] = useState<string | null>(null);
  const [activeWebcamPreview, setActiveWebcamPreview] = useState<boolean>(false);
  const webcamVideoRef = useRef<HTMLVideoElement | null>(null);
  const webcamStreamRef = useRef<MediaStream | null>(null);

  // Anexa o stream real ao elemento <video> quando ele montar e libera a câmera ao desmontar a aba
  useEffect(() => {
    if (activeWebcamPreview && webcamVideoRef.current && webcamStreamRef.current) {
      webcamVideoRef.current.srcObject = webcamStreamRef.current;
      webcamVideoRef.current.play().catch(() => {});
    }
  }, [activeWebcamPreview]);

  useEffect(() => {
    return () => {
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((track) => track.stop());
        webcamStreamRef.current = null;
      }
    };
  }, []);

  // Ação de salvamento manual explícito com confirmação visual
  const handleManualSave = async () => {
    ConfigStorage.saveCameras(cameras);
    ConfigStorage.saveAdbConfig(adbConfig);
    ConfigStorage.savePrinterConfig(printerConfig);
    ConfigStorage.saveBaseOutputDir(baseOutputDir);
    ConfigStorage.saveCloudConfig(cloudConfig);
    ConfigStorage.saveNotificationConfig(notificationConfig);
    const time = ConfigStorage.touchLastSaved();

    try {
      await bridge.saveAppConfig(cameras, adbConfig, baseOutputDir, notificationConfig, printerConfig);
      setSaveFeedback(`Câmeras, ADB e Notificações salvos no disco com sucesso às ${time}!`);
      bridge.addLog('success', 'session', `Configurações de Câmeras, ADB e Alertas Desktop gravadas permanentemente.`);
    } catch {
      setSaveFeedback(`Configurações salvas localmente às ${time}!`);
    }

    setTimeout(() => {
      setSaveFeedback(null);
    }, 4500);
  };

  // Exportar arquivo JSON com todas as configurações
  const handleExportConfig = () => {
    ConfigStorage.exportConfig({
      cameras,
      adbConfig,
      printerConfig,
      baseOutputDir,
      cloudConfig,
    });
    bridge.addLog('info', 'session', 'Backup das configurações exportado em formato JSON.');
  };

  // Importar arquivo JSON com todas as configurações
  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = await ConfigStorage.importConfig(file);
      if (imported.cameras && Array.isArray(imported.cameras)) {
        setCameras(imported.cameras);
        ConfigStorage.saveCameras(imported.cameras);
      }
      if (imported.adbConfig) {
        setAdbConfig((prev) => {
          const next = { ...prev, ...imported.adbConfig, isConnected: false };
          ConfigStorage.saveAdbConfig(next);
          return next;
        });
      }
      if (imported.printerConfig) {
        setPrinterConfig(imported.printerConfig);
        ConfigStorage.savePrinterConfig(imported.printerConfig);
      }
      if (imported.baseOutputDir) {
        setBaseOutputDir(imported.baseOutputDir);
        ConfigStorage.saveBaseOutputDir(imported.baseOutputDir);
      }
      setSaveFeedback('Configurações importadas e aplicadas com sucesso!');
      bridge.addLog('success', 'session', 'Configurações de Câmeras e ADB restauradas do arquivo JSON.');
      setTimeout(() => setSaveFeedback(null), 4500);
    } catch (err: any) {
      alert(err.message || 'Erro ao importar configurações.');
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // Modal para adicionar nova câmera IP
  const [showAddIpModal, setShowAddIpModal] = useState(false);
  const [newIpName, setNewIpName] = useState('');
  const [newIpHost, setNewIpHost] = useState('');
  const [newIpPort, setNewIpPort] = useState(554);
  const [newIpUser, setNewIpUser] = useState('');
  const [newIpPass, setNewIpPass] = useState('');
  const [newIpPath, setNewIpPath] = useState('/stream1');
  const [newIpTransport, setNewIpTransport] = useState<'tcp' | 'udp' | 'auto'>('tcp');

  // Adicionar Câmera IP
  const handleAddIpCamera = () => {
    if (!newIpName.trim() || !newIpHost.trim()) {
      alert('Informe o Nome da Câmera e o IP / Host.');
      return;
    }
    const authPart = newIpUser ? `${newIpUser}:${newIpPass}@` : '';
    const transportQuery = newIpTransport === 'udp' ? '?transport=udp' : newIpTransport === 'auto' ? '?transport=auto' : '';
    const fullRtsp = `rtsp://${authPart}${newIpHost}:${newIpPort}${newIpPath.startsWith('/') ? '' : '/'}${newIpPath}${transportQuery}`;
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
      recordContinuousVideo: true,
      captureTimelapsePhoto: true,
      liveViewOnly: false,
      enabled: true,
      isStreaming: true,
    };
    const nextList = [...cameras, newCam];
    setCameras(nextList);
    ConfigStorage.saveCameras(nextList);
    setShowAddIpModal(false);
    bridge.addLog('success', 'camera', `Câmera IP cadastrada e salva: ${newIpName} (${fullRtsp})`);
    setSaveFeedback(`Câmera "${newIpName}" cadastrada e salva no disco!`);
    setTimeout(() => setSaveFeedback(null), 4000);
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
            recordContinuousVideo: true,
            captureTimelapsePhoto: true,
            liveViewOnly: false,
            enabled: true,
            isStreaming: true,
          });
          addedCount++;
        }
      });
      setCameras(newUsbList);
      if (addedCount > 0) {
        ConfigStorage.saveCameras(newUsbList);
      }
      setScanMessage(
        addedCount > 0
          ? `${addedCount} nova(s) câmera(s) USB adicionada(s) à lista e salva(s).`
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
      if (webcamStreamRef.current) {
        webcamStreamRef.current.getTracks().forEach((track) => track.stop());
        webcamStreamRef.current = null;
      }
      if (webcamVideoRef.current) {
        webcamVideoRef.current.srcObject = null;
      }
      setActiveWebcamPreview(false);
    } else {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        webcamStreamRef.current = stream;
        setActiveWebcamPreview(true);
        bridge.addLog('success', 'camera', 'Feed de câmera USB física iniciado com sucesso.');
      } catch (err: any) {
        alert('Falha ao acessar câmera física: ' + (err.message || 'Permissão negada ou nenhum hardware conectado.'));
      }
    }
  };

  // Auto-Procurar e Conectar ADB automaticamente na sub-rede Wi-Fi ou USB (sem precisar saber o IP)
  const [autoDiscoveringAdb, setAutoDiscoveringAdb] = useState(false);

  const handleAutoDiscoverAdb = async () => {
    setAutoDiscoveringAdb(true);
    setAdbStatusMsg('Varrendo USB e rede Wi-Fi local (porta 5555) automaticamente...');
    try {
      const res = await bridge.autoDiscoverAdb(adbConfig.wifiAddress || undefined);
      const isWifiSerial = res.serial.includes(':');
      const nextConfig: AdbConfig = {
        ...adbConfig,
        enabled: true,
        isConnected: true,
        deviceModel: res.model,
        serial: res.serial,
        batteryLevel: res.batteryLevel,
        connectionMode: isWifiSerial ? 'wifi' : adbConfig.connectionMode,
        wifiAddress: isWifiSerial ? res.serial : adbConfig.wifiAddress,
      };
      setAdbConfig(nextConfig);
      ConfigStorage.saveAdbConfig(nextConfig);
      if (isWifiSerial) {
        ConfigStorage.saveAdbIp(res.serial);
      }
      setAdbStatusMsg(`Auto-Conectado: ${res.model} (${res.serial})`);
    } catch (err: any) {
      setAdbConfig((prev) => ({ ...prev, isConnected: false, deviceModel: undefined, batteryLevel: undefined }));
      setAdbStatusMsg(err.message || 'Nenhum celular encontrado automaticamente.');
    } finally {
      setAutoDiscoveringAdb(false);
    }
  };

  // Testar Conexão ADB Real
  const handleTestAdb = async () => {
    setTestingAdb(true);
    setAdbStatusMsg(null);
    try {
      const target = adbConfig.connectionMode === 'wifi' ? adbConfig.wifiAddress : undefined;
      const res = await bridge.testAdbConnection(target);
      const isWifiSerial = res.serial.includes(':');
      const nextConfig: AdbConfig = {
        ...adbConfig,
        isConnected: true,
        deviceModel: res.model,
        serial: res.serial,
        batteryLevel: res.batteryLevel,
        wifiAddress: isWifiSerial ? res.serial : adbConfig.wifiAddress,
      };
      setAdbConfig(nextConfig);
      ConfigStorage.saveAdbConfig(nextConfig);
      if (isWifiSerial) {
        ConfigStorage.saveAdbIp(res.serial);
      }
      setAdbStatusMsg(`Conectado: ${res.model}`);
    } catch (err: any) {
      setAdbConfig((prev) => ({ ...prev, isConnected: false, deviceModel: undefined, batteryLevel: undefined }));
      setAdbStatusMsg(err.message || 'Erro ao conectar via ADB.');
    } finally {
      setTestingAdb(false);
    }
  };

  // Ativar Modo Wi-Fi (adb tcpip 5555) via USB
  const handleEnableTcpip = async () => {
    setEnablingTcpip(true);
    setAdbStatusMsg(null);
    try {
      const res = await bridge.enableAdbTcpip(5555);
      // Tenta descobrir o IP e já conectar automaticamente!
      await handleAutoDiscoverAdb();
      alert(res);
    } catch (err: any) {
      alert(`Falha ao ativar modo Wi-Fi no celular: ${err.message || err}`);
    } finally {
      setEnablingTcpip(false);
    }
  };

  // Testar Disparo e Captura de Foto Real via ADB
  const handleTestPhotoCapture = async () => {
    setTestingPhoto(true);
    setTestPhotoResult(null);
    try {
      const photo = await bridge.testAdbPhotoCapture(adbConfig.remotePath);
      if (photo.previewUrl) {
        setTestPhotoResult(photo.previewUrl);
      }
      alert(`Foto capturada e recebida com sucesso via ADB!\nArquivo: ${photo.filename}\nTamanho: ${Math.round(photo.sizeBytes / 1024)} KB`);
    } catch (err: any) {
      alert(`Falha no teste de captura de foto: ${err.message || err}`);
    } finally {
      setTestingPhoto(false);
    }
  };

  // Escanear TODOS os celulares Android via USB + Rede Wi-Fi (Multi-Celulares)
  const handleScanAllAdbPhones = async () => {
    setScanningAllPhones(true);
    setAdbStatusMsg('Varrendo portas USB e sub-rede Wi-Fi em busca de todos os celulares Android...');
    try {
      const foundList = await bridge.discoverAllAdbDevices();
      if (!foundList || foundList.length === 0) {
        setAdbStatusMsg('Nenhum celular Android encontrado no USB ou Wi-Fi.');
        return;
      }

      const primary = foundList[0];
      const isPrimaryWifi = primary.serial.includes(':');
      const existingExtras = adbConfig.devices || [];
      const updatedExtras: AdbDeviceTarget[] = [...existingExtras];

      // Para cada celular adicional além do principal (ou diferentes do serial principal)
      foundList.slice(1).forEach((dev, idx) => {
        const isWifi = dev.serial.includes(':');
        const existingIdx = updatedExtras.findIndex(
          (d) => d.serial === dev.serial || (isWifi && d.wifiAddress === dev.serial)
        );
        if (existingIdx >= 0) {
          updatedExtras[existingIdx] = {
            ...updatedExtras[existingIdx],
            isConnected: true,
            deviceModel: dev.model,
            serial: dev.serial,
            batteryLevel: dev.batteryLevel,
            connectionMode: isWifi ? 'wifi' : 'usb',
            wifiAddress: isWifi ? dev.serial : updatedExtras[existingIdx].wifiAddress,
          };
        } else {
          const nextNum = updatedExtras.length + 2;
          updatedExtras.push({
            id: `celular_${nextNum}_${Date.now().toString().slice(-3)}`,
            name: `Celular ${nextNum} (${dev.model})`,
            enabled: true,
            connectionMode: isWifi ? 'wifi' : 'usb',
            wifiAddress: isWifi ? dev.serial : '',
            remotePath: '/sdcard/DCIM/Camera',
            isConnected: true,
            deviceModel: dev.model,
            serial: dev.serial,
            batteryLevel: dev.batteryLevel,
          });
        }
      });

      const nextConfig: AdbConfig = {
        ...adbConfig,
        isConnected: true,
        deviceModel: primary.model,
        serial: primary.serial,
        batteryLevel: primary.batteryLevel,
        connectionMode: isPrimaryWifi ? 'wifi' : 'usb',
        wifiAddress: isPrimaryWifi ? primary.serial : adbConfig.wifiAddress,
        devices: updatedExtras,
      };
      setAdbConfig(nextConfig);
      ConfigStorage.saveAdbConfig(nextConfig);
      await bridge.saveAppConfig(cameras, nextConfig, baseOutputDir, notificationConfig, printerConfig);
      setAdbStatusMsg(
        `${foundList.length} celular(es) encontrado(s)! Principal: ${primary.model}${
          updatedExtras.length > 0 ? ` + ${updatedExtras.length} extra(s)` : ''
        }`
      );
    } catch (err: any) {
      setAdbStatusMsg(err.message || 'Erro ao buscar múltiplos celulares via ADB.');
    } finally {
      setScanningAllPhones(false);
    }
  };

  // Adicionar manualmente um celular extra via ADB
  const handleAddExtraAdbPhone = () => {
    const current = adbConfig.devices || [];
    const nextNum = current.length + 2;
    const newPhone: AdbDeviceTarget = {
      id: `celular_${nextNum}`,
      name: `Celular ${nextNum} (Ângulo Extra)`,
      enabled: true,
      connectionMode: 'wifi',
      wifiAddress: '',
      remotePath: '/sdcard/DCIM/Camera',
      isConnected: false,
    };
    const nextConfig: AdbConfig = {
      ...adbConfig,
      devices: [...current, newPhone],
    };
    setAdbConfig(nextConfig);
    ConfigStorage.saveAdbConfig(nextConfig);
  };

  // Atualizar dados de um celular extra
  const handleUpdateExtraAdbPhone = (id: string, patch: Partial<AdbDeviceTarget>) => {
    const current = adbConfig.devices || [];
    const nextDevices = current.map((d) => (d.id === id ? { ...d, ...patch } : d));
    const nextConfig: AdbConfig = { ...adbConfig, devices: nextDevices };
    setAdbConfig(nextConfig);
    ConfigStorage.saveAdbConfig(nextConfig);
  };

  // Remover um celular extra
  const handleRemoveExtraAdbPhone = (id: string) => {
    const current = adbConfig.devices || [];
    const nextConfig: AdbConfig = {
      ...adbConfig,
      devices: current.filter((d) => d.id !== id),
    };
    setAdbConfig(nextConfig);
    ConfigStorage.saveAdbConfig(nextConfig);
  };

  // Testar conexão de um celular extra específico (sem sobrescrever o celular principal)
  const handleTestExtraAdbPhone = async (dev: AdbDeviceTarget) => {
    setTestingExtraPhoneId(dev.id);
    try {
      const target = dev.connectionMode === 'wifi' ? dev.wifiAddress : dev.serial;
      const res = await bridge.testAdbConnection(target || undefined, false);
      const isWifi = res.serial.includes(':');
      handleUpdateExtraAdbPhone(dev.id, {
        isConnected: true,
        deviceModel: res.model,
        serial: res.serial,
        batteryLevel: res.batteryLevel,
        wifiAddress: isWifi ? res.serial : dev.wifiAddress,
      });
    } catch (err: any) {
      handleUpdateExtraAdbPhone(dev.id, { isConnected: false });
      alert(`Falha ao conectar em ${dev.name}: ${err.message || err}`);
    } finally {
      setTestingExtraPhoneId(null);
    }
  };

  // Testar foto de um celular extra específico
  const handleTestExtraPhonePhoto = async (dev: AdbDeviceTarget) => {
    setTestingExtraPhotoId(dev.id);
    try {
      const targetSerial = dev.connectionMode === 'wifi' ? dev.wifiAddress || dev.serial : dev.serial;
      const photo = await bridge.testAdbPhotoCapture(dev.remotePath, targetSerial, dev.id, dev.name);
      if (photo.previewUrl) {
        setTestPhotoResult(photo.previewUrl);
      }
      alert(
        `Foto capturada de ${dev.name}!\nArquivo: ${photo.filename}\nTamanho: ${Math.round(photo.sizeBytes / 1024)} KB`
      );
    } catch (err: any) {
      alert(`Falha ao tirar foto em ${dev.name}: ${err.message || err}`);
    } finally {
      setTestingExtraPhotoId(null);
    }
  };

  // Atualizar flags de gravação seletiva
  const updateCameraRecordMode = (
    id: string,
    field: 'recordContinuousVideo' | 'captureTimelapsePhoto' | 'liveViewOnly',
    value: boolean
  ) => {
    setCameras((prev) => {
      const next = prev.map((c) => {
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
      });
      ConfigStorage.saveCameras(next);
      return next;
    });
  };

  // Remover câmera
  const removeCamera = (id: string) => {
    const nextList = cameras.filter((c) => c.id !== id);
    setCameras(nextList);
    ConfigStorage.saveCameras(nextList);
    bridge.addLog('info', 'camera', `Câmera removida.`);
    setSaveFeedback(`Câmera removida e salva no disco.`);
    setTimeout(() => setSaveFeedback(null), 3000);
  };

  // Alternar câmera ativa/desativada
  const toggleCameraEnabled = (id: string) => {
    setCameras((prev) => {
      const next = prev.map((c) => (c.id === id ? { ...c, enabled: !c.enabled } : c));
      ConfigStorage.saveCameras(next);
      return next;
    });
  };

  // Edição inline de nome e fonte/RTSP da câmera
  const [editingCameraId, setEditingCameraId] = useState<string | null>(null);
  const [editCameraName, setEditCameraName] = useState('');
  const [editCameraSource, setEditCameraSource] = useState('');

  const startEditCamera = (cam: CameraConfig) => {
    setEditingCameraId(cam.id);
    setEditCameraName(cam.name);
    setEditCameraSource(cam.source);
  };

  const cancelEditCamera = () => {
    setEditingCameraId(null);
  };

  const saveEditCamera = (id: string) => {
    if (!editCameraName.trim() || !editCameraSource.trim()) return;
    setCameras((prev) => {
      const next = prev.map((c) =>
        c.id === id ? { ...c, name: editCameraName.trim(), source: editCameraSource.trim() } : c
      );
      ConfigStorage.saveCameras(next);
      return next;
    });
    setEditingCameraId(null);
    setSaveFeedback('Câmera atualizada e salva no disco.');
    setTimeout(() => setSaveFeedback(null), 3000);
  };

  const continuousVideoCount = cameras.filter((c) => c.enabled && c.recordContinuousVideo && !c.liveViewOnly).length;
  const extraAdbCount = (adbConfig.devices || []).filter((d) => d.enabled).length;
  const timelapsePhotoCount =
    cameras.filter((c) => c.enabled && c.captureTimelapsePhoto && !c.liveViewOnly).length +
    (adbConfig.enabled ? 1 : 0) +
    extraAdbCount;
  const estimatedDiskPerHourMb = continuousVideoCount * 1400 + timelapsePhotoCount * 25;

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-12">
      {/* Barra de Persistência e Salvamento Permanente */}
      <div className="bg-slate-900/95 border border-cyan-500/30 rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-cyan-950/80 text-cyan-400 border border-cyan-800/60 shrink-0">
            <Save className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <span className="font-bold text-sm text-white">Configurações de Câmeras & ADB</span>
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-950/80 text-emerald-300 border border-emerald-800/60">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                Salvo Automaticamente
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              {lastSaved ? `Última sincronização no disco: ${lastSaved}` : 'Todas as câmeras RTSP/USB e parâmetros ADB são gravados de forma permanente.'}
            </p>
          </div>
        </div>

        <div className="flex items-center flex-wrap gap-2 w-full sm:w-auto">
          <input
            type="file"
            ref={fileInputRef}
            onChange={handleImportFileChange}
            accept=".json,application/json"
            className="hidden"
          />

          <button
            onClick={handleManualSave}
            className="px-3.5 py-2 rounded-xl text-xs font-semibold bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 flex items-center gap-1.5 transition-all shadow-md active:scale-95"
            title="Garante que as câmeras e parâmetros ADB foram salvos no disco"
          >
            <Save className="w-4 h-4 text-slate-950" />
            <span>Salvar Configurações Agora</span>
          </button>

          <button
            onClick={handleExportConfig}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all"
            title="Exportar backup completo em JSON"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Exportar Backup</span>
          </button>

          <button
            onClick={() => fileInputRef.current?.click()}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 flex items-center gap-1.5 transition-all"
            title="Restaurar configurações a partir de arquivo JSON"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Importar Backup</span>
          </button>
        </div>
      </div>

      {saveFeedback && (
        <div className="p-3.5 rounded-xl bg-emerald-950/70 border border-emerald-500/50 text-xs text-emerald-200 flex items-center justify-between shadow-lg">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="font-medium">{saveFeedback}</span>
          </div>
          <button onClick={() => setSaveFeedback(null)} className="text-emerald-400 hover:text-white text-xs">
            ✕
          </button>
        </div>
      )}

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
                    className={`p-4 rounded-xl border transition-all space-y-3 ${
                      cam.enabled
                        ? 'bg-slate-950/70 border-slate-800 hover:border-slate-700'
                        : 'bg-slate-950/40 border-slate-900 opacity-60'
                    }`}
                  >
                    {editingCameraId === cam.id ? (
                      <div className="space-y-3 p-2 bg-slate-900/90 rounded-lg border border-cyan-800/60">
                        <div className="text-xs font-semibold text-cyan-300">Editar Câmera ({cam.cameraType.toUpperCase()})</div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Nome</label>
                            <input
                              type="text"
                              value={editCameraName}
                              onChange={(e) => setEditCameraName(e.target.value)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-cyan-500 focus:outline-none"
                            />
                          </div>
                          <div>
                            <label className="text-[10px] text-slate-400 block mb-1">Endereço / URL / Dispositivo</label>
                            <input
                              type="text"
                              value={editCameraSource}
                              onChange={(e) => setEditCameraSource(e.target.value)}
                              className="w-full bg-slate-950 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                            />
                          </div>
                        </div>
                        <div className="flex justify-end gap-2 pt-1">
                          <button
                            onClick={cancelEditCamera}
                            className="px-2.5 py-1 text-xs rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
                          >
                            Cancelar
                          </button>
                          <button
                            onClick={() => saveEditCamera(cam.id)}
                            className="px-3 py-1 text-xs font-semibold rounded bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1"
                          >
                            <Save className="w-3.5 h-3.5" />
                            <span>Salvar Alterações</span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-center gap-3">
                          <button
                            onClick={() => toggleCameraEnabled(cam.id)}
                            title={cam.enabled ? 'Câmera Ativa - clique para desativar' : 'Câmera Desativada - clique para ativar'}
                            className={`p-2 rounded-lg transition-colors ${
                              cam.enabled
                                ? cam.cameraType === 'rtsp'
                                  ? 'bg-cyan-950/60 text-cyan-400 border border-cyan-800/40'
                                  : 'bg-emerald-950/60 text-emerald-400 border border-emerald-800/40'
                                : 'bg-slate-900 text-slate-600 border border-slate-800'
                            }`}
                          >
                            {cam.cameraType === 'rtsp' ? <Radio className="w-4 h-4" /> : <Video className="w-4 h-4" />}
                          </button>
                          <div>
                            <div className="flex items-center gap-2">
                              <span className={`font-bold text-sm ${cam.enabled ? 'text-white' : 'text-slate-500 line-through'}`}>
                                {cam.name}
                              </span>
                              <span className="text-[10px] font-mono uppercase px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                                {cam.cameraType}
                              </span>
                              <span
                                className={`text-[10px] px-1.5 py-0.5 rounded font-medium ${
                                  cam.enabled
                                    ? 'bg-emerald-950/60 text-emerald-400 border border-emerald-900/50'
                                    : 'bg-slate-900 text-slate-500'
                                }`}
                              >
                                {cam.enabled ? 'Ativa' : 'Desativada'}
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
                            onClick={() => startEditCamera(cam)}
                            className="p-1.5 text-slate-400 hover:text-cyan-300 hover:bg-slate-800 rounded transition-colors"
                            title="Editar Câmera"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => removeCamera(cam.id)}
                            className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-800 rounded transition-colors"
                            title="Remover Câmera"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>
                    )}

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
                <video ref={webcamVideoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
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
                  <div className="flex items-center gap-2">
                    <h3 className="font-bold text-sm text-white">Celular Android via ADB (Open Camera)</h3>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-400 border border-emerald-800/60 font-medium">
                      Salvo Automaticamente
                    </span>
                  </div>
                  <p className="text-xs text-slate-400">Coleta fotos em alta resolução acionadas pelo G-code no fim de cada camada</p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleTestPhotoCapture}
                  disabled={testingPhoto || !adbConfig.isConnected}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-700/60 flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
                  title="Dispara o obturador do celular via ADB e sincroniza a foto imediatamente"
                >
                  <Camera className={`w-3.5 h-3.5 ${testingPhoto ? 'animate-pulse' : ''}`} />
                  <span>{testingPhoto ? 'Capturando...' : '📸 Testar Foto'}</span>
                </button>
                <button
                  onClick={handleAutoDiscoverAdb}
                  disabled={autoDiscoveringAdb || testingAdb}
                  className="px-3 py-1.5 rounded-lg text-xs font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950 flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
                  title="Procura automaticamente o celular na USB ou varre a rede Wi-Fi (porta 5555) sem precisar olhar o IP"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${autoDiscoveringAdb ? 'animate-spin' : ''}`} />
                  <span>{autoDiscoveringAdb ? 'Procurando na Rede...' : '🔍 Auto-Procurar & Conectar (Sem IP)'}</span>
                </button>
                <button
                  onClick={handleTestAdb}
                  disabled={testingAdb || autoDiscoveringAdb}
                  className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-500 hover:bg-emerald-400 text-slate-950 flex items-center gap-1.5 transition-all shadow-sm disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${testingAdb ? 'animate-spin' : ''}`} />
                  <span>Testar Conexão ADB</span>
                </button>
              </div>
            </div>

            {/* Ativar/Desativar ADB */}
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-950/70 border border-slate-800/80">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-slate-200">Habilitar Coleta via Celular Android</div>
                <div className="text-[11px] text-slate-400">
                  Transfere automaticamente as fotos tiradas pelo Open Camera / Câmera no término de cada camada
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={adbConfig.enabled}
                  onChange={(e) => {
                    const next = { ...adbConfig, enabled: e.target.checked };
                    setAdbConfig(next);
                    ConfigStorage.saveAdbConfig(next);
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
              </label>
            </div>

            {/* Helper para Ativação do Modo Wi-Fi via USB */}
            <div className="p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-900/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
              <div className="space-y-1">
                <div className="font-semibold text-emerald-300 flex items-center gap-1.5">
                  <Radio className="w-4 h-4 text-emerald-400" />
                  <span>Como conectar o ADB sem fio (Wi-Fi):</span>
                </div>
                <p className="text-[11px] text-slate-400 max-w-lg">
                  1. Conecte o celular no <strong>cabo USB</strong> com Depuração USB ativada.<br />
                  2. Clique no botão ao lado para abrir a porta 5555 (<code className="text-emerald-400 font-mono">adb tcpip 5555</code>).<br />
                  3. Em seguida, já pode desconectar o cabo, digitar o IP do celular abaixo e clicar em <strong>Testar Conexão</strong>!
                </p>
              </div>
              <button
                type="button"
                onClick={handleEnableTcpip}
                disabled={enablingTcpip}
                className="px-3 py-2 rounded-xl text-xs font-bold bg-emerald-600 hover:bg-emerald-500 text-slate-950 flex items-center gap-2 transition-all shrink-0 shadow-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${enablingTcpip ? 'animate-spin' : ''}`} />
                <span>{enablingTcpip ? 'Ativando...' : '📶 Ativar Modo Wi-Fi (tcpip 5555)'}</span>
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <label className="text-xs font-medium text-slate-300">Modo de Conexão ADB</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => {
                      const next = { ...adbConfig, connectionMode: 'usb' as const };
                      setAdbConfig(next);
                      ConfigStorage.saveAdbConfig(next);
                    }}
                    className={`p-2.5 rounded-xl text-xs font-semibold border flex items-center justify-center gap-1.5 transition-all ${
                      adbConfig.connectionMode === 'usb'
                        ? 'bg-emerald-950/70 border-emerald-600 text-emerald-200'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                    }`}
                  >
                    <span>Cabo USB</span>
                  </button>
                  <button
                    onClick={() => {
                      const next = { ...adbConfig, connectionMode: 'wifi' as const };
                      setAdbConfig(next);
                      ConfigStorage.saveAdbConfig(next);
                    }}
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
                  <label className="text-xs font-medium text-slate-300">Endereço Wi-Fi do Celular (IP:Porta)</label>
                  <input
                    type="text"
                    value={adbConfig.wifiAddress}
                    onChange={(e) => {
                      const next = { ...adbConfig, wifiAddress: e.target.value };
                      setAdbConfig(next);
                      ConfigStorage.saveAdbConfig(next);
                      ConfigStorage.saveAdbIp(e.target.value);
                    }}
                    placeholder="192.168.1.150:5555"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                  <p className="text-[10px] text-slate-500">Ex: 192.168.1.150:5555 (em Configurações &gt; Wi-Fi do celular)</p>
                </div>
              ) : (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-300">Conexão USB Nativa</label>
                  <div className="p-2.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-400 text-xs">
                    Depuração USB ativada no celular via cabo. O comando <code className="text-emerald-400 font-mono">adb devices</code> detecta o aparelho automaticamente.
                  </div>
                </div>
              )}

              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-300">Pasta no Celular (Android)</label>
                  <div className="flex gap-1.5 text-[10px]">
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...adbConfig, remotePath: '/sdcard/DCIM/OpenCamera' };
                        setAdbConfig(next);
                        ConfigStorage.saveAdbConfig(next);
                      }}
                      className="text-cyan-400 hover:underline"
                    >
                      Open Camera
                    </button>
                    <span className="text-slate-600">|</span>
                    <button
                      type="button"
                      onClick={() => {
                        const next = { ...adbConfig, remotePath: '/sdcard/DCIM/Camera' };
                        setAdbConfig(next);
                        ConfigStorage.saveAdbConfig(next);
                      }}
                      className="text-cyan-400 hover:underline"
                    >
                      Câmera Nativa
                    </button>
                  </div>
                </div>
                <input
                  type="text"
                  value={adbConfig.remotePath}
                  onChange={(e) => {
                    const next = { ...adbConfig, remotePath: e.target.value };
                    setAdbConfig(next);
                    ConfigStorage.saveAdbConfig(next);
                  }}
                  placeholder="/sdcard/DCIM/OpenCamera"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-300">Intervalo de Varredura / Polling (ms)</label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    value={adbConfig.pollIntervalMs}
                    onChange={(e) => {
                      const next = { ...adbConfig, pollIntervalMs: Math.max(50, Number(e.target.value)) };
                      setAdbConfig(next);
                      ConfigStorage.saveAdbConfig(next);
                    }}
                    min={50}
                    step={50}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                  />
                  <div className="flex gap-1 shrink-0">
                    {[150, 250, 500].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => {
                          const next = { ...adbConfig, pollIntervalMs: ms };
                          setAdbConfig(next);
                          ConfigStorage.saveAdbConfig(next);
                        }}
                        className={`px-2 py-1.5 rounded-lg text-[10px] font-mono border ${
                          adbConfig.pollIntervalMs === ms
                            ? 'bg-emerald-950 border-emerald-600 text-emerald-300'
                            : 'bg-slate-950 border-slate-800 text-slate-400 hover:bg-slate-800'
                        }`}
                      >
                        {ms}ms
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Status Real do ADB */}
            <div className="bg-slate-950 p-3.5 rounded-xl border border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2.5">
                <div className={`w-3 h-3 rounded-full shrink-0 ${adbConfig.isConnected ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]' : 'bg-rose-500'}`} />
                <span className={adbConfig.isConnected ? 'text-slate-200' : 'text-slate-400'}>
                  {adbStatusMsg || (adbConfig.isConnected ? `Conectado: ${adbConfig.deviceModel || 'Dispositivo Android'}` : 'Nenhum celular conectado via ADB.')}
                </span>
              </div>
              <div className="flex items-center gap-3">
                {adbConfig.batteryLevel !== undefined && (
                  <span className="font-mono text-emerald-400 font-bold">Bateria: {adbConfig.batteryLevel}%</span>
                )}
                <span className="text-[11px] text-slate-500 font-mono">Modo: {adbConfig.connectionMode.toUpperCase()}</span>
                <span className="text-[11px] text-emerald-400/80 font-mono flex items-center gap-1">
                  <Check className="w-3 h-3" /> Configuração Salva
                </span>
              </div>
            </div>

            {/* MÚLTIPLOS CELULARES POR ADB (CÂMERAS ANDROID EXTRAS) */}
            <div className="bg-slate-950/90 border border-emerald-900/40 rounded-2xl p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-bold text-emerald-300 flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-emerald-400" />
                    📱 Múltiplos Celulares por ADB (Multi-Ângulo Android)
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Conecte 2 ou mais celulares via USB ou Wi-Fi. Quando o celular principal tirar foto da camada, todos os celulares extras disparam e transferem juntos!
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleScanAllAdbPhones}
                    disabled={scanningAllPhones}
                    className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-slate-950 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-all"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${scanningAllPhones ? 'animate-spin' : ''}`} />
                    <span>{scanningAllPhones ? 'Buscando...' : 'Detectar Todos'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleAddExtraAdbPhone}
                    className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-emerald-700/60 font-semibold text-xs rounded-xl flex items-center gap-1 transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>+ Celular Extra</span>
                  </button>
                </div>
              </div>

              {(!adbConfig.devices || adbConfig.devices.length === 0) ? (
                <div className="text-[11px] text-slate-500 bg-slate-900/60 border border-slate-800/80 rounded-xl p-3 text-center">
                  Apenas o celular principal configurado acima. Clique em <strong>Detectar Todos</strong> ou <strong>+ Celular Extra</strong> para usar 2 ou mais celulares simultaneamente.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {adbConfig.devices.map((dev, idx) => (
                    <div
                      key={dev.id}
                      className={`p-3 rounded-xl border transition-all space-y-2.5 ${
                        dev.enabled
                          ? 'bg-slate-900/90 border-emerald-800/50'
                          : 'bg-slate-900/40 border-slate-800 opacity-60'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={dev.enabled}
                            onChange={(e) => handleUpdateExtraAdbPhone(dev.id, { enabled: e.target.checked })}
                            className="rounded border-slate-700 bg-slate-950 text-emerald-500 focus:ring-emerald-500"
                          />
                          <input
                            type="text"
                            value={dev.name}
                            onChange={(e) => handleUpdateExtraAdbPhone(dev.id, { name: e.target.value })}
                            placeholder={`Celular ${idx + 2}`}
                            className="bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs font-bold text-white focus:border-emerald-500 focus:outline-none"
                          />
                          <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-slate-950 text-slate-400 border border-slate-800">
                            Pasta: fotos_{dev.id}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          {dev.batteryLevel !== undefined && (
                            <span className="text-[10px] font-mono text-emerald-400 font-bold">
                              🔋 {dev.batteryLevel}%
                            </span>
                          )}
                          <span
                            className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                              dev.isConnected
                                ? 'bg-emerald-950/80 border-emerald-600 text-emerald-300'
                                : 'bg-slate-950 border-slate-800 text-slate-400'
                            }`}
                          >
                            {dev.isConnected ? `Online (${dev.deviceModel || dev.serial || 'ADB'})` : 'Não testado'}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemoveExtraAdbPhone(dev.id)}
                            className="p-1 text-slate-500 hover:text-rose-400 transition-colors"
                            title="Remover celular extra"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Modo / Conexão</label>
                          <select
                            value={dev.connectionMode}
                            onChange={(e) =>
                              handleUpdateExtraAdbPhone(dev.id, {
                                connectionMode: e.target.value as 'usb' | 'wifi',
                              })
                            }
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-white focus:border-emerald-500 focus:outline-none"
                          >
                            <option value="wifi">Wi-Fi (IP:5555)</option>
                            <option value="usb">Cabo USB (Serial)</option>
                          </select>
                        </div>

                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">
                            {dev.connectionMode === 'wifi' ? 'IP:Porta Wi-Fi' : 'Serial USB (ou Auto)'}
                          </label>
                          <input
                            type="text"
                            value={dev.connectionMode === 'wifi' ? dev.wifiAddress : dev.serial || ''}
                            onChange={(e) =>
                              dev.connectionMode === 'wifi'
                                ? handleUpdateExtraAdbPhone(dev.id, { wifiAddress: e.target.value })
                                : handleUpdateExtraAdbPhone(dev.id, { serial: e.target.value })
                            }
                            placeholder={dev.connectionMode === 'wifi' ? 'Ex: 192.168.1.112:5555' : 'Serial USB'}
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-emerald-300 font-mono focus:border-emerald-500 focus:outline-none"
                          />
                        </div>

                        <div>
                          <label className="text-[10px] text-slate-400 block mb-1">Pasta DCIM no Celular</label>
                          <input
                            type="text"
                            value={dev.remotePath}
                            onChange={(e) => handleUpdateExtraAdbPhone(dev.id, { remotePath: e.target.value })}
                            placeholder="/sdcard/DCIM/Camera"
                            className="w-full bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 font-mono focus:border-emerald-500 focus:outline-none"
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleTestExtraAdbPhone(dev)}
                          disabled={testingExtraPhoneId === dev.id}
                          className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold rounded-lg border border-slate-700 transition-colors"
                        >
                          {testingExtraPhoneId === dev.id ? 'Conectando...' : '🔌 Testar Conexão'}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleTestExtraPhonePhoto(dev)}
                          disabled={testingExtraPhotoId === dev.id}
                          className="px-2.5 py-1 bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 text-[11px] font-semibold rounded-lg border border-emerald-700/60 transition-colors"
                        >
                          {testingExtraPhotoId === dev.id ? 'Disparando...' : '📸 Testar Foto'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* COLUNA 3: Diretório, Impressora e Nuvem */}
        <div className="space-y-6">
          {/* Diretório de Saída */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <HardDrive className="w-5 h-5 text-cyan-400" />
                <h3 className="font-bold text-sm text-white">Diretório de Salvamento</h3>
              </div>
              <button
                onClick={() => bridge.openFolderInOs(baseOutputDir).catch(() => {})}
                className="text-[11px] text-cyan-400 hover:underline font-mono"
                title="Abrir pasta atual no Windows Explorer"
              >
                Abrir Pasta
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Pasta raiz onde serão salvos todos os projetos, fotos sincronizadas, vídeos brutos e timelapses renderizados.
            </p>

            <div className="space-y-2">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={baseOutputDir}
                  onChange={(e) => setBaseOutputDir(e.target.value)}
                  placeholder="Ex: D:\Meus_Timelapses ou ~/PrintPulse_Timelapses"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white font-mono focus:border-cyan-500 focus:outline-none"
                />
                <button
                  onClick={async () => {
                    const picked = await bridge.pickOutputFolder();
                    if (picked) {
                      setBaseOutputDir(picked);
                      ConfigStorage.saveBaseOutputDir(picked);
                      await bridge.saveAppConfig(cameras, adbConfig, picked);
                      setSaveFeedback(`Nova pasta de salvamento definida: ${picked}`);
                      setTimeout(() => setSaveFeedback(null), 4000);
                    }
                  }}
                  className="px-3 py-2 bg-cyan-950 hover:bg-cyan-900 text-cyan-300 rounded-xl border border-cyan-800 transition-colors flex items-center gap-1.5 text-xs font-medium shrink-0"
                  title="Escolher pasta no computador"
                >
                  <FolderOpen className="w-4 h-4 text-cyan-400" />
                  <span>Escolher...</span>
                </button>
              </div>

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[10px] text-slate-500 font-mono truncate">
                  Dica: Digite o caminho ou clique em Escolher...
                </span>
                <button
                  onClick={handleManualSave}
                  className="px-2.5 py-1 bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border border-emerald-800 rounded-lg text-[11px] font-medium transition-colors shrink-0"
                >
                  Aplicar Pasta
                </button>
              </div>

              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800/80 font-mono text-[11px] text-slate-400 space-y-0.5">
                <div className="text-cyan-300">/sessao_YYYY-MM-DD_HH-mm-ss/</div>
                <div className="pl-3">├── videos_brutos/ (arquivos .mp4 contínuos e brutos)</div>
                <div className="pl-3">├── fotos_celular/ (Open Camera via ADB)</div>
                <div className="pl-3">├── fotos_[nome_da_camera]/ (snapshots)</div>
                <div className="pl-3">└── timelapse_*.mp4 (todas as renders mantidas)</div>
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
                onClick={async () => {
                  if (!printerConfig.hostAddress.trim()) {
                    alert('Informe o endereço IP da impressora na rede local.');
                    return;
                  }
                  const updatedCfg = { ...printerConfig, isConnected: true };
                  setPrinterConfig(updatedCfg);
                  ConfigStorage.savePrinterConfig(updatedCfg);
                  await onConnectPrinter(updatedCfg);
                }}
                className={`w-full py-2 rounded-xl text-xs font-semibold border transition-colors mt-2 ${
                  printerConfig.isConnected
                    ? 'bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 border-emerald-700'
                    : 'bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700'
                }`}
              >
                {printerConfig.isConnected
                  ? '✓ Impressora Conectada (Monitoramento Ativo)'
                  : 'Testar & Conectar Impressora'}
              </button>
            </div>
          </div>

          {/* Notificações Desktop & Monitoramento em 2º Plano (Tauri v2) */}
          <div className="bg-slate-900/90 rounded-2xl border border-slate-800 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-cyan-400" />
                <div>
                  <h3 className="font-bold text-sm text-white">Notificações Desktop (Tauri)</h3>
                  <p className="text-[10px] text-emerald-400 font-mono">
                    Daemon Rust em 2º Plano (Zero Throttling)
                  </p>
                </div>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  checked={notificationConfig.enabled}
                  onChange={(e) => {
                    const next = { ...notificationConfig, enabled: e.target.checked };
                    setNotificationConfig(next);
                    ConfigStorage.saveNotificationConfig(next);
                    bridge.saveNotificationConfig(next);
                  }}
                  className="sr-only peer"
                />
                <div className="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-cyan-500"></div>
              </label>
            </div>

            <p className="text-xs text-slate-400">
              Envia alertas nativos na área de trabalho do sistema operacional quando uma impressão termina ou se ocorrer falha na captura de fotos das câmeras/ADB, mesmo com a janela minimizada.
            </p>

            {notificationConfig.enabled && (
              <div className="space-y-2.5 pt-2 border-t border-slate-800 text-xs">
                <label className="flex items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800/80 cursor-pointer hover:border-slate-700">
                  <span className="text-slate-200 font-medium">🎉 Impressão 3D Concluída / Erro na Impressora</span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.notifyOnPrintComplete}
                    onChange={(e) => {
                      const next = { ...notificationConfig, notifyOnPrintComplete: e.target.checked };
                      setNotificationConfig(next);
                      ConfigStorage.saveNotificationConfig(next);
                      bridge.saveNotificationConfig(next);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800/80 cursor-pointer hover:border-slate-700">
                  <span className="text-slate-200 font-medium">🚨 Erro na Captura / Queda de Câmera (USB/RTSP)</span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.notifyOnCameraError}
                    onChange={(e) => {
                      const next = { ...notificationConfig, notifyOnCameraError: e.target.checked };
                      setNotificationConfig(next);
                      ConfigStorage.saveNotificationConfig(next);
                      bridge.saveNotificationConfig(next);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800/80 cursor-pointer hover:border-slate-700">
                  <span className="text-slate-200 font-medium">📱 Falha no Obturador ou Desconexão ADB (Celular)</span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.notifyOnAdbError}
                    onChange={(e) => {
                      const next = { ...notificationConfig, notifyOnAdbError: e.target.checked };
                      setNotificationConfig(next);
                      ConfigStorage.saveNotificationConfig(next);
                      bridge.saveNotificationConfig(next);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800/80 cursor-pointer hover:border-slate-700">
                  <span className="text-slate-200 font-medium">🎬 Conclusão / Erro na Renderização do Timelapse</span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.notifyOnRenderComplete}
                    onChange={(e) => {
                      const next = { ...notificationConfig, notifyOnRenderComplete: e.target.checked };
                      setNotificationConfig(next);
                      ConfigStorage.saveNotificationConfig(next);
                      bridge.saveNotificationConfig(next);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                </label>

                <label className="flex items-center justify-between gap-2 bg-slate-950/80 px-3 py-2 rounded-xl border border-slate-800/80 cursor-pointer hover:border-slate-700">
                  <span className="text-slate-200 font-medium flex items-center gap-1.5">
                    <Volume2 className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Alerta Sonoro no Sistema Operacional</span>
                  </span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.soundEnabled}
                    onChange={(e) => {
                      const next = { ...notificationConfig, soundEnabled: e.target.checked };
                      setNotificationConfig(next);
                      ConfigStorage.saveNotificationConfig(next);
                      bridge.saveNotificationConfig(next);
                    }}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500 focus:ring-0"
                  />
                </label>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>
                    <label className="text-[11px] text-slate-400 block">Ciclo 2º Plano (seg)</label>
                    <input
                      type="number"
                      min={2}
                      max={60}
                      value={notificationConfig.backgroundMonitorIntervalSec}
                      onChange={(e) => {
                        const val = Math.max(2, Math.min(60, Number(e.target.value) || 5));
                        const next = { ...notificationConfig, backgroundMonitorIntervalSec: val };
                        setNotificationConfig(next);
                        ConfigStorage.saveNotificationConfig(next);
                        bridge.saveNotificationConfig(next);
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-slate-400 block">Cooldown Anti-Spam (seg)</label>
                    <input
                      type="number"
                      min={5}
                      max={300}
                      value={notificationConfig.cooldownSeconds}
                      onChange={(e) => {
                        const val = Math.max(5, Math.min(300, Number(e.target.value) || 45));
                        const next = { ...notificationConfig, cooldownSeconds: val };
                        setNotificationConfig(next);
                        ConfigStorage.saveNotificationConfig(next);
                        bridge.saveNotificationConfig(next);
                      }}
                      className="w-full bg-slate-950 border border-slate-800 rounded-xl px-2.5 py-1.5 text-white font-mono mt-1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      bridge.triggerDesktopNotification(
                        '🎉 Impressão 3D Concluída!',
                        'O modelo finalizou todas as camadas com sucesso (Teste de Alerta Desktop).',
                        'success',
                        'print_complete',
                        notificationConfig.soundEnabled
                      )
                    }
                    className="py-2 px-2 bg-emerald-950/80 hover:bg-emerald-900 text-emerald-300 rounded-xl font-semibold border border-emerald-800/80 transition-colors text-[11px]"
                  >
                    🎉 Testar Fim de Impressão
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      bridge.triggerDesktopNotification(
                        '🚨 Erro na Captura da Câmera',
                        'Simulação de falha na captura de foto da câmera durante a sessão.',
                        'error',
                        'camera_error',
                        notificationConfig.soundEnabled
                      )
                    }
                    className="py-2 px-2 bg-rose-950/80 hover:bg-rose-900 text-rose-300 rounded-xl font-semibold border border-rose-800/80 transition-colors text-[11px]"
                  >
                    🚨 Testar Erro de Câmera
                  </button>
                </div>
              </div>
            )}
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

              <div>
                <label className="text-slate-400 block mb-1">Protocolo de Transporte RTSP</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setNewIpTransport('tcp')}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                      newIpTransport === 'tcp'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-300 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    TCP (Padrão)
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewIpTransport('udp')}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                      newIpTransport === 'udp'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-300 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    UDP
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewIpTransport('auto')}
                    className={`py-1.5 px-2 rounded-lg border text-center transition-all ${
                      newIpTransport === 'auto'
                        ? 'bg-cyan-950/80 border-cyan-500 text-cyan-300 font-bold'
                        : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    Auto (TCP/UDP)
                  </button>
                </div>
                <p className="text-[10px] text-slate-500 mt-1">
                  TCP é o mais estável. Se a sua câmera (ou Bambu/VLC) usar UDP, selecione UDP.
                </p>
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
