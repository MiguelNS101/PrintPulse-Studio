/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { Header } from './components/Header';
import { DeviceManagerTab } from './components/DeviceManagerTab';
import { LiveMonitoringTab } from './components/LiveMonitoringTab';
import { TimelapseStudioTab } from './components/TimelapseStudioTab';
import { PowerSaverModal } from './components/PowerSaverModal';
import { PrinterApiDocsModal } from './components/PrinterApiDocsModal';
import { BambuGuideModal } from './components/BambuGuideModal';
import {
  CameraConfig,
  AdbConfig,
  SessionMetadata,
  PrinterConfig,
  PrinterTelemetry,
  CloudConfig,
  AdbPhotoEvent,
} from './types';
import { TauriBridge } from './services/tauriBridge';
import { ConfigStorage } from './services/storage';

const DEFAULT_ADB_CONFIG: AdbConfig = {
  enabled: true,
  connectionMode: 'usb',
  wifiAddress: '',
  remotePath: '/sdcard/DCIM/OpenCamera',
  pollIntervalMs: 250,
  isConnected: false,
  deviceModel: undefined,
  serial: undefined,
  batteryLevel: undefined,
};

const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  id: 'printer_local',
  name: 'Bambu Lab A1',
  brand: 'bambu_lab',
  hostAddress: '',
  port: 8883,
  accessCode: '',
  serialNumber: '',
  isConnected: false,
};

const DEFAULT_CLOUD_CONFIG: CloudConfig = {
  enabled: false,
  provider: 'aws_s3',
  autoUploadOnSessionEnd: false,
  uploadVideos: false,
  uploadPhotos: false,
  destinationFolder: '3D_Prints/Timelapses',
  isConnected: false,
};

export default function App() {
  const bridge = TauriBridge.getInstance();

  // Navegação entre as 3 abas principais (inicia em dispositivos para configuração real)
  const [activeTab, setActiveTab] = useState<'devices' | 'live' | 'studio'>('devices');

  // Câmeras cadastradas pelo usuário ou detectadas (persistidas automaticamente)
  const [cameras, setCameras] = useState<CameraConfig[]>(() => ConfigStorage.loadCameras());

  // Configuração Celular Android via ADB (persistida automaticamente)
  const [adbConfig, setAdbConfig] = useState<AdbConfig>(() => ConfigStorage.loadAdbConfig(DEFAULT_ADB_CONFIG));

  // Diretório do projeto
  const [baseOutputDir, setBaseOutputDir] = useState<string>(() => ConfigStorage.loadBaseOutputDir('~/PrintPulse_Timelapses'));

  // Impressora 3D
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>(() => ConfigStorage.loadPrinterConfig(DEFAULT_PRINTER_CONFIG));

  // Telemetria da impressora 3D (null até que uma impressora real seja conectada)
  const [printerTelemetry, setPrinterTelemetry] = useState<PrinterTelemetry | null>(null);

  // Armazenamento em Nuvem
  const [cloudConfig, setCloudConfig] = useState<CloudConfig>(() => ConfigStorage.loadCloudConfig(DEFAULT_CLOUD_CONFIG));

  // Timestamp do último salvamento para exibição na UI
  const [lastSaved, setLastSaved] = useState<string | null>(() => ConfigStorage.getLastSaved());

  // Estado da Sessão Ativa
  const [session, setSession] = useState<SessionMetadata | null>(null);

  // Histórico de Fotos Capturadas (compartilhado entre LiveMonitoring e Estúdio)
  const [capturedPhotos, setCapturedPhotos] = useState<AdbPhotoEvent[]>([]);

  // Modo Economia de Bateria / Energia (Eco Saver)
  const [powerSaving, setPowerSaving] = useState<boolean>(false);

  // Modais de documentação e suporte
  const [showPowerModal, setShowPowerModal] = useState<boolean>(false);
  const [showDocsModal, setShowDocsModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

  // Carrega configurações do disco nativo Tauri na inicialização (se disponíveis e mais recentes)
  const isInitialMount = useRef(true);
  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        const diskConfig = await bridge.loadAppConfig();
        if (isMounted && diskConfig) {
          if (diskConfig.cameras && diskConfig.cameras.length > 0 && cameras.length === 0) {
            setCameras(diskConfig.cameras);
            ConfigStorage.saveCameras(diskConfig.cameras);
          }
          if (diskConfig.adbConfig) {
            const diskAdb = diskConfig.adbConfig;
            setAdbConfig((prev) => {
              const savedIp = ConfigStorage.getLastAdbIp();
              const merged = {
                ...prev,
                ...diskAdb,
                wifiAddress: diskAdb.wifiAddress?.trim() || prev.wifiAddress || savedIp || '',
                isConnected: false,
              };
              ConfigStorage.saveAdbConfig(merged);
              return merged;
            });
          }
          if (diskConfig.baseOutputDir && diskConfig.baseOutputDir.trim()) {
            setBaseOutputDir(diskConfig.baseOutputDir);
            ConfigStorage.saveBaseOutputDir(diskConfig.baseOutputDir);
          }
        }
      } catch (e) {
        console.warn('Erro ao checar configurações do disco Tauri:', e);
      }
    })();
    return () => {
      isMounted = false;
    };
  }, []);

  // Sincroniza fotos recebidas do celular e câmeras com a sessão e galeria
  useEffect(() => {
    const unsub = bridge.subscribePhotos((photo) => {
      setCapturedPhotos((prev) => {
        if (prev.some((p) => p.filename === photo.filename)) return prev;
        return [photo, ...prev];
      });

      setSession((prev) => {
        if (!prev || !prev.isActive) return prev;
        return {
          ...prev,
          totalSnapshots: Math.max(prev.totalSnapshots, photo.snapshotIndex),
        };
      });
    });
    return unsub;
  }, []);

  // Salvamento automático contínuo de Câmeras e ADB
  useEffect(() => {
    if (isInitialMount.current) {
      isInitialMount.current = false;
      return;
    }
    ConfigStorage.saveCameras(cameras);
    ConfigStorage.saveAdbConfig(adbConfig);
    ConfigStorage.savePrinterConfig(printerConfig);
    ConfigStorage.saveBaseOutputDir(baseOutputDir);
    ConfigStorage.saveCloudConfig(cloudConfig);
    const updatedTime = ConfigStorage.touchLastSaved();
    setLastSaved(updatedTime);

    // Sincroniza com o backend Rust nativo se em execução
    const timer = setTimeout(() => {
      bridge.saveAppConfig(cameras, adbConfig, baseOutputDir).catch((err) => {
        console.warn('Falha na sincronização com Tauri backend:', err);
      });
    }, 400);

    return () => clearTimeout(timer);
  }, [cameras, adbConfig, printerConfig, baseOutputDir, cloudConfig]);

  // Iniciar Sessão
  const handleStartSession = async () => {
    try {
      const newSession = await bridge.startSession(cameras, baseOutputDir, powerSaving);
      setSession(newSession);
      setActiveTab('live');
    } catch (err: any) {
      alert('Erro ao iniciar sessão: ' + (err.message || err));
    }
  };

  // Encerrar Sessão
  const handleStopSession = async () => {
    if (!confirm('Deseja realmente encerrar a sessão de gravação atual? Todos os processos FFmpeg serão finalizados.')) {
      return;
    }
    try {
      await bridge.stopSession();
      setSession((prev) => (prev ? { ...prev, isActive: false } : null));
    } catch (err: any) {
      alert('Erro ao encerrar sessão: ' + (err.message || err));
    }
  };

  // Disparo Manual
  const handleManualTrigger = async () => {
    if (!session?.isActive) return;
    const currentLayer = printerTelemetry ? printerTelemetry.currentLayer + 1 : (session.totalSnapshots + 1);

    const photo = await bridge.triggerManualSnapshot(cameras, currentLayer);
    if (photo && photo.previewUrl) {
      setCapturedPhotos((prev) => [photo, ...prev.filter((p) => p.filename !== photo.filename)]);
    }

    setSession((prev) => (prev ? { ...prev, totalSnapshots: prev.totalSnapshots + 1 } : null));

    if (printerTelemetry) {
      setPrinterTelemetry((prev) =>
        prev
          ? {
              ...prev,
              currentLayer,
              printProgress: Math.min(100, Number(((currentLayer / prev.totalLayers) * 100).toFixed(1))),
            }
          : null
      );
    }
  };

  // Ações de controle da impressora
  const handlePrinterAction = (action: 'pause' | 'resume' | 'toggle_light') => {
    if (!printerTelemetry) {
      alert('Nenhuma impressora 3D conectada no momento.');
      return;
    }
    if (action === 'pause') {
      setPrinterTelemetry((prev) => (prev ? { ...prev, state: 'PAUSED' } : null));
      bridge.addLog('warn', 'printer', 'Comando de PAUSA enviado para a impressora.');
    } else if (action === 'resume') {
      setPrinterTelemetry((prev) => (prev ? { ...prev, state: 'PRINTING' } : null));
      bridge.addLog('success', 'printer', 'Impressão retomada.');
    } else if (action === 'toggle_light') {
      setPrinterTelemetry((prev) => (prev ? { ...prev, lightOn: !prev.lightOn } : null));
      bridge.addLog('info', 'printer', 'Comando de LED alternado.');
    }
  };

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100 flex flex-col font-sans selection:bg-cyan-500/30 selection:text-cyan-200">
      {/* Barra Superior / Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        session={session}
        onStartSession={handleStartSession}
        onStopSession={handleStopSession}
        onManualTrigger={handleManualTrigger}
        powerSaving={powerSaving}
        setPowerSaving={setPowerSaving}
        onOpenGuideModal={() => setShowGuideModal(true)}
        onOpenDocsModal={() => setShowDocsModal(true)}
        onOpenPowerModal={() => setShowPowerModal(true)}
        printerTelemetry={printerTelemetry}
      />

      {/* Conteúdo Principal */}
      <main className="flex-1 p-4 md:p-6 overflow-y-auto">
        {activeTab === 'devices' && (
          <DeviceManagerTab
            cameras={cameras}
            setCameras={setCameras}
            adbConfig={adbConfig}
            setAdbConfig={setAdbConfig}
            baseOutputDir={baseOutputDir}
            setBaseOutputDir={setBaseOutputDir}
            printerConfig={printerConfig}
            setPrinterConfig={setPrinterConfig}
            cloudConfig={cloudConfig}
            setCloudConfig={setCloudConfig}
            onOpenDocsModal={() => setShowDocsModal(true)}
            lastSaved={lastSaved}
          />
        )}

        {activeTab === 'live' && (
          <LiveMonitoringTab
            cameras={cameras}
            adbConfig={adbConfig}
            session={session}
            onStartSession={handleStartSession}
            onStopSession={handleStopSession}
            onManualTrigger={handleManualTrigger}
            printerTelemetry={printerTelemetry}
            onPrinterAction={handlePrinterAction}
            powerSaving={powerSaving}
          />
        )}

        {activeTab === 'studio' && (
          <TimelapseStudioTab
            cameras={cameras}
            cloudConfig={cloudConfig}
            session={session}
            onOpenDocsModal={() => setShowDocsModal(true)}
            capturedPhotos={capturedPhotos}
            onSelectSession={(newSession) => setSession(newSession)}
            baseOutputDir={baseOutputDir}
            setBaseOutputDir={setBaseOutputDir}
          />
        )}
      </main>

      {/* Modais de Suporte e Documentação */}
      <PowerSaverModal
        isOpen={showPowerModal}
        onClose={() => setShowPowerModal(false)}
        powerSaving={powerSaving}
        setPowerSaving={setPowerSaving}
      />

      <PrinterApiDocsModal
        isOpen={showDocsModal}
        onClose={() => setShowDocsModal(false)}
      />

      <BambuGuideModal
        isOpen={showGuideModal}
        onClose={() => setShowGuideModal(false)}
      />
    </div>
  );
}
