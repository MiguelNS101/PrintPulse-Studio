import React from 'react';
import {
  Play,
  Square,
  Camera,
  BatteryCharging,
  Zap,
  BookOpen,
  Layers,
  Thermometer,
} from 'lucide-react';
import { SessionMetadata, PrinterTelemetry } from '../types';

interface HeaderProps {
  activeTab: 'devices' | 'live' | 'studio';
  setActiveTab: (tab: 'devices' | 'live' | 'studio') => void;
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
}) => {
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
          <nav className="flex items-center bg-slate-900/90 p-1 rounded-xl border border-slate-800">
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
              onClick={() => setActiveTab('live')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all flex items-center gap-1.5 relative ${
                activeTab === 'live'
                  ? 'bg-cyan-500 text-slate-950 shadow-sm'
                  : 'text-slate-400 hover:text-slate-200 hover:bg-slate-800/60'
              }`}
            >
              <span>2. Monitoramento ao Vivo</span>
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
              <span>3. Estúdio & Exportação</span>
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

          {/* Guia de Ajuda */}
          <div className="flex items-center gap-1 border-l border-slate-800 pl-2">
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
