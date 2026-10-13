import React from 'react';
import { BatteryCharging, Cpu, Zap, CheckCircle2, Shield, Eye, Clock } from 'lucide-react';

interface PowerSaverModalProps {
  isOpen: boolean;
  onClose: () => void;
  powerSaving: boolean;
  setPowerSaving: (v: boolean) => void;
}

export const PowerSaverModal: React.FC<PowerSaverModalProps> = ({
  isOpen,
  onClose,
  powerSaving,
  setPowerSaving,
}) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-emerald-950 text-emerald-400 border border-emerald-800">
              <BatteryCharging className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Modo Economia de Energia & Bateria</h3>
              <p className="text-xs text-slate-400">Otimização térmica e de consumo para computadores e laptops</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">✕</button>
        </div>

        {/* Status atual com Toggle */}
        <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-white flex items-center gap-2">
              <span>Status do Modo Eco:</span>
              <span className={`px-2 py-0.5 rounded text-[11px] font-mono ${
                powerSaving ? 'bg-emerald-950 text-emerald-300 border border-emerald-800' : 'bg-slate-800 text-slate-400'
              }`}>
                {powerSaving ? 'ATIVADO (-65% CARGA)' : 'DESATIVADO (DESEMPENHO MÁXIMO)'}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-1">
              {powerSaving ? 'Consumo de bateria e temperatura da CPU minimizados.' : 'Taxa de quadros total e polling rápido de 250ms.'}
            </p>
          </div>
          <button
            onClick={() => setPowerSaving(!powerSaving)}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all shadow-md ${
              powerSaving
                ? 'bg-rose-600 hover:bg-rose-500 text-white'
                : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
            }`}
          >
            {powerSaving ? 'Desativar Eco' : 'Ativar Modo Eco'}
          </button>
        </div>

        {/* Como funciona e impactos técnicos */}
        <div className="space-y-3 text-xs text-slate-300">
          <h4 className="font-bold text-white flex items-center gap-1.5">
            <Cpu className="w-4 h-4 text-cyan-400" />
            <span>Otimizações Aplicadas pelo Backend Rust e Frontend:</span>
          </h4>

          <div className="space-y-2">
            <div className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80 flex items-start gap-2.5">
              <Clock className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-white block">Throttling do Polling ADB (250ms → 1000ms):</strong>
                Reduz chamadas de processo repetitivas ao comando <code className="text-cyan-300">adb shell ls</code>, aliviando a CPU enquanto a camada da impressora 3D leva habitualmente entre 15 a 60 segundos para concluir.
              </div>
            </div>

            <div className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80 flex items-start gap-2.5">
              <Eye className="w-4 h-4 text-cyan-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-white block">Taxa de Quadros da Prévia (30 FPS → 15 FPS):</strong>
                Reduz a renderização do Canvas e WebGL pela metade no Live View, diminuindo a utilização da GPU e a ventilação do notebook.
              </div>
            </div>

            <div className="bg-slate-950/60 p-2.5 rounded-lg border border-slate-800/80 flex items-start gap-2.5">
              <Shield className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong className="text-white block">Pausa de Streams com Aba em Segundo Plano:</strong>
                Utiliza a Page Visibility API para suspender temporariamente decodificações não visíveis quando a janela está minimizada.
              </div>
            </div>
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
          >
            Entendido & Fechar
          </button>
        </div>
      </div>
    </div>
  );
};
