/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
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
} from './types';
import { TauriBridge } from './services/tauriBridge';

export default function App() {
  const bridge = TauriBridge.getInstance();

  // Navegação entre as 3 abas principais (inicia em dispositivos para configuração real)
  const [activeTab, setActiveTab] = useState<'devices' | 'live' | 'studio'>('devices');

  // Câmeras cadastradas pelo usuário ou detectadas (sem mockups ou dispositivos falsos)
  const [cameras, setCameras] = useState<CameraConfig[]>([]);

  // Configuração Celular Android via ADB (inicia desconectado até teste real)
  const [adbConfig, setAdbConfig] = useState<AdbConfig>({
    enabled: true,
    connectionMode: 'usb',
    wifiAddress: '',
    remotePath: '/sdcard/DCIM/OpenCamera',
    pollIntervalMs: 250,
    isConnected: false,
    deviceModel: undefined,
    serial: undefined,
    batteryLevel: undefined,
  });

  // Diretório do projeto
  const [baseOutputDir, setBaseOutputDir] = useState<string>('~/PrintPulse_Timelapses');

  // Impressora 3D (inicia desconectada até teste real)
  const [printerConfig, setPrinterConfig] = useState<PrinterConfig>({
    id: 'printer_local',
    name: 'Bambu Lab A1',
    brand: 'bambu_lab',
    hostAddress: '',
    port: 8883,
    accessCode: '',
    serialNumber: '',
    isConnected: false,
  });

  // Telemetria da impressora 3D (null até que uma impressora real seja conectada)
  const [printerTelemetry, setPrinterTelemetry] = useState<PrinterTelemetry | null>(null);

  // Armazenamento em Nuvem
  const [cloudConfig, setCloudConfig] = useState<CloudConfig>({
    enabled: false,
    provider: 'aws_s3',
    autoUploadOnSessionEnd: false,
    uploadVideos: false,
    uploadPhotos: false,
    destinationFolder: '3D_Prints/Timelapses',
    isConnected: false,
  });

  // Estado da Sessão Ativa
  const [session, setSession] = useState<SessionMetadata | null>(null);

  // Modo Economia de Bateria / Energia (Eco Saver)
  const [powerSaving, setPowerSaving] = useState<boolean>(false);

  // Modais de documentação e suporte
  const [showPowerModal, setShowPowerModal] = useState<boolean>(false);
  const [showDocsModal, setShowDocsModal] = useState<boolean>(false);
  const [showGuideModal, setShowGuideModal] = useState<boolean>(false);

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

    await bridge.triggerManualSnapshot(cameras, currentLayer);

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
          />
        )}

        {activeTab === 'live' && (
          <LiveMonitoringTab
            cameras={cameras}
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
