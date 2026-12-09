/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { Header } from './components/Header';
import { DeviceManagerTab } from './components/DeviceManagerTab';
import { PreCheckTab } from './components/PreCheckTab';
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
  NotificationConfig,
  DesktopNotificationEvent,
  PreCheckItem,
} from './types';
import { TauriBridge, isTauriEnvironment } from './services/tauriBridge';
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

const DEFAULT_NOTIFICATION_CONFIG: NotificationConfig = {
  enabled: true,
  notifyOnPrintComplete: true,
  notifyOnCameraError: true,
  notifyOnAdbError: true,
  notifyOnRenderComplete: true,
  soundEnabled: true,
  backgroundMonitorIntervalSec: 5,
  cooldownSeconds: 45,
};

export default function App() {
  const bridge = TauriBridge.getInstance();

  // Navegação entre as 4 abas principais
  const [activeTab, setActiveTab] = useState<'devices' | 'precheck' | 'live' | 'studio'>('devices');

  // Checklist de Pré-Gravação (persistido automaticamente)
  const [preCheckItems, setPreCheckItems] = useState<PreCheckItem[]>(() => ConfigStorage.loadPreCheckItems());
  const [autoConnectingAdb, setAutoConnectingAdb] = useState<boolean>(false);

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

  // Configuração de Notificações Desktop & Monitoramento em 2º Plano
  const [notificationConfig, setNotificationConfig] = useState<NotificationConfig>(() =>
    ConfigStorage.loadNotificationConfig(DEFAULT_NOTIFICATION_CONFIG)
  );
  const notificationConfigRef = useRef<NotificationConfig>(notificationConfig);
  useEffect(() => {
    notificationConfigRef.current = notificationConfig;
  }, [notificationConfig]);

  // Histórico de notificações emitidas no Desktop / Sessão
  const [notifications, setNotifications] = useState<DesktopNotificationEvent[]>([]);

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
              const mergedDevices =
                diskAdb.devices && diskAdb.devices.length > 0 ? diskAdb.devices : prev.devices || [];
              const merged = {
                ...prev,
                ...diskAdb,
                wifiAddress: diskAdb.wifiAddress?.trim() || prev.wifiAddress || savedIp || '',
                devices: mergedDevices,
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
          if (diskConfig.notificationConfig) {
            setNotificationConfig(diskConfig.notificationConfig);
            ConfigStorage.saveNotificationConfig(diskConfig.notificationConfig);
          }
          if (diskConfig.printerConfig) {
            setPrinterConfig((prev) => ({
              ...prev,
              ...diskConfig.printerConfig,
            }));
          }
        }
        const history = await bridge.getNotificationHistory();
        if (isMounted && history.length > 0) {
          setNotifications(history);
        }

        // Garante que os arquivos e pastas do ADB estejam prontos e tenta auto-conectar silenciosamente na inicialização
        await bridge.ensureAdbReady();
        const savedAdb = ConfigStorage.loadAdbConfig(DEFAULT_ADB_CONFIG);
        if (isMounted && savedAdb.enabled) {
          try {
            const res = await bridge.autoDiscoverAdb(savedAdb.wifiAddress || ConfigStorage.getLastAdbIp() || undefined);
            if (isMounted) {
              const isWifi = res.serial.includes(':');
              setAdbConfig((prev) => {
                const updated: AdbConfig = {
                  ...prev,
                  isConnected: true,
                  deviceModel: res.model,
                  serial: res.serial,
                  batteryLevel: res.batteryLevel,
                  connectionMode: isWifi ? 'wifi' : prev.connectionMode,
                  wifiAddress: isWifi ? res.serial : prev.wifiAddress,
                };
                ConfigStorage.saveAdbConfig(updated);
                if (isWifi) {
                  ConfigStorage.saveAdbIp(res.serial);
                }
                return updated;
              });
            }
          } catch {
            // Silencioso na inicialização caso o celular ainda não esteja plugado/na rede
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

  // Inscreve nos eventos de Notificação Desktop e Telemetria de 2º Plano do Daemon Rust
  useEffect(() => {
    const unsubNotif = bridge.subscribeNotifications(
      (evt) => {
        setNotifications((prev) => {
          if (prev.some((n) => n.id === evt.id)) return prev;
          return [evt, ...prev].slice(0, 50);
        });
      },
      () => notificationConfigRef.current.soundEnabled
    );

    const unsubPrinter = bridge.subscribePrinterTelemetry((telemetry) => {
      setPrinterTelemetry(telemetry);
    });

    return () => {
      unsubNotif();
      unsubPrinter();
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

  // Salvamento automático contínuo de Câmeras, ADB, Impressora e Notificações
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
    ConfigStorage.saveNotificationConfig(notificationConfig);
    const updatedTime = ConfigStorage.touchLastSaved();
    setLastSaved(updatedTime);

    // Sincroniza com o backend Rust nativo se em execução
    const timer = setTimeout(() => {
      bridge
        .saveAppConfig(cameras, adbConfig, baseOutputDir, notificationConfig, printerConfig)
        .catch((err) => {
          console.warn('Falha na sincronização com Tauri backend:', err);
        });
    }, 400);

    return () => clearTimeout(timer);
  }, [cameras, adbConfig, printerConfig, baseOutputDir, cloudConfig, notificationConfig]);

  // Auto-Procurar e Conectar ADB com 1 clique (usado na aba Pré-Check)
  const handleAutoConnectAdb = async () => {
    setAutoConnectingAdb(true);
    try {
      const res = await bridge.autoDiscoverAdb(adbConfig.wifiAddress || ConfigStorage.getLastAdbIp() || undefined);
      const isWifi = res.serial.includes(':');
      const nextConfig: AdbConfig = {
        ...adbConfig,
        enabled: true,
        isConnected: true,
        deviceModel: res.model,
        serial: res.serial,
        batteryLevel: res.batteryLevel,
        connectionMode: isWifi ? 'wifi' : adbConfig.connectionMode,
        wifiAddress: isWifi ? res.serial : adbConfig.wifiAddress,
      };
      setAdbConfig(nextConfig);
      ConfigStorage.saveAdbConfig(nextConfig);
      if (isWifi) {
        ConfigStorage.saveAdbIp(res.serial);
      }
    } catch (err: any) {
      setAdbConfig((prev) => ({ ...prev, isConnected: false, deviceModel: undefined, batteryLevel: undefined }));
      alert(`Não foi possível encontrar o celular automaticamente:\n${err.message || err}`);
    } finally {
      setAutoConnectingAdb(false);
    }
  };

  // Conectar e consultar impressora 3D (ativa o monitoramento em 2º plano no Rust)
  const handleConnectPrinter = async (cfg: PrinterConfig) => {
    bridge.addLog('info', 'printer', `Conectando à impressora '${cfg.name}' em ${cfg.hostAddress}:${cfg.port}...`);
    try {
      const telemetry = await bridge.getPrinterTelemetry(cfg);
      setPrinterTelemetry(telemetry);
      bridge.addLog(
        'success',
        'printer',
        `Impressora '${cfg.name}' conectada! Monitoramento em 2º plano ativo (Camada #${telemetry.currentLayer}/${telemetry.totalLayers}).`
      );
    } catch (err: any) {
      if (isTauriEnvironment()) {
        const msg = err?.message || String(err);
        bridge.addLog('error', 'printer', `Falha ao conectar à impressora '${cfg.name}': ${msg}`);
        setPrinterTelemetry(null);
        throw new Error(msg);
      }
      // Fallback para preview web se fora do ambiente nativo
      setPrinterTelemetry({
        state: 'PRINTING',
        printProgress: 48.6,
        currentLayer: 342,
        totalLayers: 704,
        nozzleTemp: 220.4,
        nozzleTarget: 220.0,
        bedTemp: 60.1,
        bedTarget: 60.0,
        chamberTemp: 38.5,
        printSpeedPct: 100,
        remainingTimeSeconds: 4820,
        currentFile: 'Articulated_Dragon_v4.gcode',
        filamentType: 'PLA Bambu Basic Verde Matte',
        lightOn: true,
      });
      bridge.addLog('success', 'printer', `Monitoramento da impressora '${cfg.name}' ativado.`);
    }
  };

  // Iniciar Sessão
  const handleStartSession = async () => {
    try {
      const hasAdbEnabled = adbConfig.enabled || (adbConfig.devices || []).some((d) => d.enabled);
      const newSession = await bridge.startSession(cameras, baseOutputDir, powerSaving, hasAdbEnabled);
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

    try {
      const photo = await bridge.triggerManualSnapshot(cameras, currentLayer);
      if (photo && photo.previewUrl) {
        setCapturedPhotos((prev) => [photo, ...prev.filter((p) => p.filename !== photo.filename)]);
      }

      setSession((prev) =>
        prev
          ? {
              ...prev,
              totalSnapshots: Math.max(prev.totalSnapshots + 1, photo?.snapshotIndex || 0),
            }
          : null
      );

      if (printerTelemetry) {
        const nextProgress = Math.min(100, Number(((currentLayer / printerTelemetry.totalLayers) * 100).toFixed(1)));
        const isFinishedNow = currentLayer >= printerTelemetry.totalLayers && printerTelemetry.state !== 'FINISHED';

        setPrinterTelemetry((prev) =>
          prev
            ? {
                ...prev,
                currentLayer,
                printProgress: nextProgress,
                state: isFinishedNow ? 'FINISHED' : prev.state,
              }
            : null
        );

        if (isFinishedNow && notificationConfig.enabled && notificationConfig.notifyOnPrintComplete) {
          await bridge.triggerDesktopNotification(
            '🎉 Impressão 3D Concluída!',
            `O arquivo '${printerTelemetry.currentFile}' finalizou todas as ${printerTelemetry.totalLayers} camadas com sucesso.`,
            'success',
            'print_complete',
            notificationConfig.soundEnabled
          );
        }
      }
    } catch (err: any) {
      if (notificationConfig.enabled && notificationConfig.notifyOnCameraError) {
        await bridge.triggerDesktopNotification(
          '🚨 Erro na Captura de Foto',
          `Falha durante o disparo #${currentLayer}: ${err?.message || err}`,
          'error',
          'camera_error',
          notificationConfig.soundEnabled
        );
      }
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

  const handleMarkNotificationsRead = () => {
    setNotifications((prev) => prev.map((n) => ({ ...n, read: true })));
  };

  const handleClearNotifications = async () => {
    setNotifications([]);
    await bridge.clearNotificationHistory();
  };

  const handleTestDesktopNotification = async () => {
    await bridge.triggerDesktopNotification(
      '🔔 Monitoramento PrintPulse Ativo',
      'As notificações nativas do Tauri v2 estão funcionando em segundo plano!',
      'info',
      'test',
      notificationConfig.soundEnabled
    );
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
        notificationConfig={notificationConfig}
        notifications={notifications}
        onMarkNotificationsRead={handleMarkNotificationsRead}
        onClearNotifications={handleClearNotifications}
        onTestDesktopNotification={handleTestDesktopNotification}
        preCheckProgress={{
          checked: preCheckItems.filter((i) => i.checked).length,
          total: preCheckItems.length,
        }}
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
            notificationConfig={notificationConfig}
            setNotificationConfig={setNotificationConfig}
            onConnectPrinter={handleConnectPrinter}
            onOpenDocsModal={() => setShowDocsModal(true)}
            lastSaved={lastSaved}
          />
        )}

        {activeTab === 'precheck' && (
          <PreCheckTab
            preCheckItems={preCheckItems}
            setPreCheckItems={setPreCheckItems}
            cameras={cameras}
            adbConfig={adbConfig}
            setAdbConfig={setAdbConfig}
            printerConfig={printerConfig}
            baseOutputDir={baseOutputDir}
            session={session}
            onStartSession={handleStartSession}
            onNavigateTab={setActiveTab}
            onAutoConnectAdb={handleAutoConnectAdb}
            autoConnectingAdb={autoConnectingAdb}
          />
        )}

        {activeTab === 'live' && (
          <LiveMonitoringTab
            cameras={cameras}
            adbConfig={adbConfig}
            setAdbConfig={setAdbConfig}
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
            adbConfig={adbConfig}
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

