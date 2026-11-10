import React, { useState, useRef, useEffect } from 'react';
import {
  Play,
  Square,
  Camera,
  BatteryCharging,
  Zap,
  BookOpen,
  Layers,
  Thermometer,
  Bell,
  BellOff,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Trash2,
  ShieldCheck,
} from 'lucide-react';
import {
  SessionMetadata,
  PrinterTelemetry,
  NotificationConfig,
  DesktopNotificationEvent,
} from '../types';

interface HeaderProps {
  activeTab: 'devices' | 'precheck' | 'live' | 'studio';
  setActiveTab: (tab: 'devices' | 'precheck' | 'live' | 'studio') => void;
  session: SessionMetadata | null;
  onStartSession: () => void;
  onStopSession: () => void;
  onManualTrigger: () => void;
  powerSaving: boolean;
  setPowerSaving: (v: boolean) => void;
  onOpenGuideModal: () => void;
  onOpenDocsModal: () => void;
  onOpenPowerModal: () => void;
  printerTelemetry: PrinterTelemetry | null;
  notificationConfig: NotificationConfig;
  notifications: DesktopNotificationEvent[];
  onMarkNotificationsRead: () => void;
  onClearNotifications: () => void;
  onTestDesktopNotification: () => void;
  preCheckProgress?: { checked: number; total: number };
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  session,
  onStartSession,
  onStopSession,
  onManualTrigger,
  powerSaving,
  setPowerSaving,
  onOpenGuideModal,
  onOpenDocsModal,
  onOpenPowerModal,
  printerTelemetry,
  notificationConfig,
  notifications,
  onMarkNotificationsRead,
  onClearNotifications,
  onTestDesktopNotification,
  preCheckProgress,
}) => {
  const [showNotifDropdown, setShowNotifDropdown] = useState(false);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const unreadCount = notifications.filter((n) => !n.read).length;

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setShowNotifDropdown(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleToggleDropdown = () => {
    const next = !showNotifDropdown;
    setShowNotifDropdown(next);
    if (next && unreadCount > 0) {
      onMarkNotificationsRead();
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-[#0f172a]/95 backdrop-blur border-b border-slate-800 px-4 py-2.5 shadow-xl">
      <div className="flex flex-col md:flex-row items-center justify-between gap-3">
        {/* Brand & Tabs */}
        <div className="flex items-center gap-6 w-full md:w-auto justify-between md:justify-start">
          <div className="flex items-center gap-2.5">
            <div className="relative flex items-center justify-center w-9 h-9 rounded-xl bg-gradient-to-br from-cyan-500 to-blue-600 text-white shadow-md shadow-cyan-500/20">
              <Camera className="w-5 h-5" />
              {session?.isActive && (
                <span className="absolute -top-1 -right-1 flex h-3 w-3">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75"></span>
                  <span className="relative inline-flex rounded-full h-3 w-3 bg-red-500"></span>
                </span>
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-extrabold text-base tracking-tight text-white font-mono">
                  PRINTPULSE<span className="text-cyan-400">.A1</span>
                </span>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-cyan-950 text-cyan-300 border border-cyan-800/60">
                  TAURI v2
                </span>
              </div>
              <p className="text-[11px] text-slate-400 hidden sm:block">
                Central Multicâmera & Estúdio de Timelapse 3D
              </p>
            </div>
          </div>

          {/* Abas Principais */}
          <nav className="flex items-center bg-slate-900/90 p-1 rounded-xl border border-slate-800 flex-wrap">
            <button
              onClick={() => setActiveTab('devices')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                activeTab === 'devices'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span>1. Dispositivos & Config</span>
            </button>
            <button
              onClick={() => setActiveTab('precheck')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                activeTab === 'precheck'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span>2. Pré-Check</span>
              {preCheckProgress && preCheckProgress.total > 0 && (
                <span
                  className={`text-[10px] font-mono px-1.5 py-0.2 rounded ${
                    activeTab === 'precheck'
                      ? 'bg-slate-950/30 text-slate-950 font-bold'
                      : preCheckProgress.checked === preCheckProgress.total
                        ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
                        : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {preCheckProgress.checked}/{preCheckProgress.total}
                </span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('live')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 relative ${
                activeTab === 'live'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span>3. Monitoramento ao Vivo</span>
              {session?.isActive && (
                <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse"></span>
              )}
            </button>
            <button
              onClick={() => setActiveTab('studio')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 ${
                activeTab === 'studio'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span>4. Estúdio & Exportação</span>
            </button>
          </nav>
        </div>

        {/* Telemetria e Controles Centrais */}
        <div className="flex items-center gap-2.5 flex-wrap justify-end w-full md:w-auto">
          {/* Telemetria Real da Impressora 3D (exibida apenas se conectada) */}
          {printerTelemetry ? (
            <div className="hidden lg:flex items-center gap-3 bg-slate-900/80 px-3 py-1.5 rounded-lg border border-slate-800 text-xs">
              <div className="flex items-center gap-1 text-amber-400" title="Bico Extrusor">
                <Thermometer className="w-3.5 h-3.5" />
                <span className="font-mono">{printerTelemetry.nozzleTemp.toFixed(1)}°C</span>
              </div>
              <div className="flex items-center gap-1 text-cyan-400" title="Mesa Aquecida">
                <span className="text-[10px] font-bold">MESA:</span>
                <span className="font-mono">{printerTelemetry.bedTemp.toFixed(0)}°C</span>
              </div>
              <div className="flex items-center gap-1 text-slate-300" title="Camada">
                <Layers className="w-3.5 h-3.5 text-slate-400" />
                <span className="font-mono">#{printerTelemetry.currentLayer}/{printerTelemetry.totalLayers}</span>
              </div>
              <div className="w-16 bg-slate-800 h-1.5 rounded-full overflow-hidden">
                <div
                  className="bg-cyan-400 h-full rounded-full transition-all"
                  style={{ width: `${printerTelemetry.printProgress}%` }}
                ></div>
              </div>
            </div>
          ) : (
            <div className="hidden xl:flex items-center gap-1.5 bg-slate-950/60 px-2.5 py-1 rounded-lg border border-slate-800/70 text-[11px] text-slate-500 font-mono">
              <span className="w-2 h-2 rounded-full bg-slate-600"></span>
              <span>Impressora: Desconectada</span>
            </div>
          )}

          {/* Toggle de Economia de Bateria/Energia */}
          <button
            onClick={() => setPowerSaving(!powerSaving)}
            title="Clique para alternar Modo Economia (reduz polling ADB e taxa de amostragem)"
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium border flex items-center gap-1.5 transition-all ${
              powerSaving
                ? 'bg-emerald-950/80 text-emerald-300 border-emerald-700/80 shadow-sm shadow-emerald-900/20'
                : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-slate-200'
            }`}
          >
            <BatteryCharging className={`w-3.5 h-3.5 ${powerSaving ? 'text-emerald-400' : 'text-slate-500'}`} />
            <span className="hidden sm:inline">Eco Saver</span>
            <span
              onClick={(e) => {
                e.stopPropagation();
                onOpenPowerModal();
              }}
              className="text-[10px] bg-slate-800 px-1 py-0.2 rounded hover:bg-slate-700 cursor-pointer"
            >
              {powerSaving ? '-65% CPU' : 'OFF'}
            </span>
          </button>

          {/* Botão de Disparo Manual de Camada */}
          <button
            onClick={onManualTrigger}
            disabled={!session?.isActive}
            title={session?.isActive ? 'Disparo Manual: realiza captura de snapshot nas câmeras ativas' : 'Inicie a sessão primeiro'}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${
              session?.isActive
                ? 'bg-slate-800 hover:bg-slate-700 text-cyan-300 border border-cyan-800/80 hover:border-cyan-600 active:scale-95'
                : 'bg-slate-900/60 text-slate-600 border border-slate-800/60 cursor-not-allowed'
            }`}
          >
            <Zap className="w-3.5 h-3.5 text-cyan-400" />
            <span>Disparo Manual</span>
          </button>

          {/* Botão Mestre de Iniciar / Encerrar Sessão */}
          {session?.isActive ? (
            <button
              onClick={onStopSession}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white shadow-md shadow-rose-600/30 flex items-center gap-1.5 transition-all active:scale-95 animate-pulse-subtle"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              <span>ENCERRAR SESSÃO</span>
              <span className="font-mono text-[10px] bg-rose-800/80 px-1.5 py-0.5 rounded ml-1">
                {session.totalSnapshots} fotos
              </span>
            </button>
          ) : (
            <button
              onClick={onStartSession}
              className="px-4 py-1.5 rounded-lg text-xs font-bold bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 shadow-md shadow-emerald-500/20 flex items-center gap-1.5 transition-all active:scale-95"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>INICIAR GRAVAÇÃO DA SESSÃO</span>
            </button>
          )}

          {/* Central de Notificações Desktop & Guia */}
          <div className="flex items-center gap-1.5 border-l border-slate-800 pl-2" ref={dropdownRef}>
            <div className="relative">
              <button
                onClick={handleToggleDropdown}
                title={
                  notificationConfig.enabled
                    ? 'Central de Alertas Desktop Tauri (Monitoramento em 2º Plano Ativo)'
                    : 'Notificações Desktop Silenciadas'
                }
                className={`relative p-1.5 rounded-lg border transition-colors ${
                  unreadCount > 0
                    ? 'bg-cyan-950/90 text-cyan-300 border-cyan-600/70'
                    : notificationConfig.enabled
                    ? 'bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800 hover:text-cyan-300'
                    : 'bg-slate-950 text-slate-600 border-slate-800/60 hover:text-slate-400'
                }`}
              >
                {notificationConfig.enabled ? (
                  <Bell className="w-4 h-4" />
                ) : (
                  <BellOff className="w-4 h-4" />
                )}
                {unreadCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center shadow">
                    {unreadCount > 9 ? '9+' : unreadCount}
                  </span>
                )}
              </button>

              {showNotifDropdown && (
                <div className="absolute right-0 mt-2 w-80 sm:w-96 bg-slate-900 border border-slate-700/90 rounded-2xl shadow-2xl z-50 overflow-hidden">
                  <div className="p-3 bg-slate-950 border-b border-slate-800 flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400" />
                      <div>
                        <h4 className="text-xs font-bold text-white">Alertas Desktop (Tauri v2)</h4>
                        <p className="text-[10px] text-emerald-400 font-mono">
                          Daemon Rust 2º Plano: {notificationConfig.enabled ? `Ativo (${notificationConfig.backgroundMonitorIntervalSec}s)` : 'Pausado'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={onTestDesktopNotification}
                        className="px-2 py-1 rounded-lg bg-cyan-950 hover:bg-cyan-900 text-cyan-300 border border-cyan-800 text-[10px] font-semibold transition-colors"
                        title="Disparar notificação de teste no sistema operacional"
                      >
                        Testar
                      </button>
                      {notifications.length > 0 && (
                        <button
                          onClick={onClearNotifications}
                          className="p-1 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                          title="Limpar histórico de alertas"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-72 overflow-y-auto divide-y divide-slate-800/80">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500 space-y-1">
                        <p className="text-slate-400 font-medium">Nenhum alerta registrado na sessão</p>
                        <p className="text-[11px]">
                          Você será notificado no desktop quando a impressão 3D concluir ou caso ocorra falha em alguma câmera/ADB, mesmo com o app minimizado.
                        </p>
                      </div>
                    ) : (
                      notifications.map((item) => (
                        <div
                          key={item.id}
                          className="p-3 hover:bg-slate-800/40 transition-colors flex items-start gap-2.5 text-xs"
                        >
                          <div className="mt-0.5 shrink-0">
                            {item.level === 'error' ? (
                              <XCircle className="w-4 h-4 text-rose-400" />
                            ) : item.level === 'warn' ? (
                              <AlertTriangle className="w-4 h-4 text-amber-400" />
                            ) : (
                              <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                            )}
                          </div>
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-bold text-slate-100 truncate">{item.title}</span>
                              <span className="text-[10px] font-mono text-slate-500 shrink-0">{item.timestamp}</span>
                            </div>
                            <p className="text-[11px] text-slate-300 mt-0.5 leading-snug break-words">{item.body}</p>
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={onOpenGuideModal}
              title="Guia Oficial Kit Timelapse Bambu Lab A1"
              className="p-1.5 text-slate-400 hover:text-amber-300 hover:bg-slate-800 rounded-lg transition-colors"
            >
              <BookOpen className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </header>
  );
};

