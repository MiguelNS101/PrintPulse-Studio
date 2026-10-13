import React from 'react';
import { BookOpen, Camera, Smartphone, Layers, CheckCircle2, AlertTriangle, ShieldCheck } from 'lucide-react';

interface BambuGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const BambuGuideModal: React.FC<BambuGuideModalProps> = ({ isOpen, onClose }) => {
  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-cyan-950 text-cyan-400 border border-cyan-800">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Guia: Kit Oficial de Timelapse Bambu Lab A1 + ADB</h3>
              <p className="text-xs text-slate-400">Como funciona o acionamento físico do obturador e o Open Camera</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">✕</button>
        </div>

        <div className="space-y-4 text-xs text-slate-300 leading-relaxed">
          {/* Passo 1: O Mecanismo Físico da A1 */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
            <h4 className="font-bold text-white flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center font-bold text-xs">1</span>
              <span>Acionador Mecânico no Limpador de Bico (Purge Wiper)</span>
            </h4>
            <p>
              Ao final de cada camada impressa no Bambu Studio, o cabeçote da A1 se move para o canto esquerdo superior (área da lixeira/wiper). O kit oficial possui um microswitch de pressão ou uma alavanca que é pressionada fisicamente pelo bloco do extrusor, fechando o circuito elétrico por ~150 milissegundos.
            </p>
          </div>

          {/* Passo 2: O Cabo Disparador do Celular */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
            <h4 className="font-bold text-white flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center font-bold text-xs">2</span>
              <span>Cabo Shutter (P2 / USB-C para Celular)</span>
            </h4>
            <p>
              O microswitch é conectado a um cabo P2 ou adaptador USB-C no celular Android. O fechamento do circuito simula o toque na tecla <strong>Volume Down</strong> (disparador padrão de câmeras no Android).
            </p>
          </div>

          {/* Passo 3: Configuração do Aplicativo Open Camera */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
            <h4 className="font-bold text-white flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center font-bold text-xs">3</span>
              <span>Ajustes Críticos no Open Camera (Android)</span>
            </h4>
            <ul className="list-disc pl-5 space-y-1 text-slate-300">
              <li><strong>Tecla de Volume:</strong> Defina como "Tirar Foto" (Take Photo).</li>
              <li><strong>Trava de Exposição (Auto-Exposure Lock):</strong> Bloqueie a exposição para evitar que o timelapse fique piscando (flicker).</li>
              <li><strong>Trava de Balanço de Branco:</strong> Defina como Fixo (Fluorescente ou 5000K).</li>
              <li><strong>Foco:</strong> Trave no modo Foco Manual (Foco no bico/centro da mesa PEI).</li>
              <li><strong>Pasta de Gravação:</strong> Confirme que salva em <code className="text-cyan-300">/sdcard/DCIM/OpenCamera</code>.</li>
            </ul>
          </div>

          {/* Passo 4: Sincronização via ADB */}
          <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-2">
            <h4 className="font-bold text-white flex items-center gap-2">
              <span className="w-5 h-5 rounded-full bg-cyan-500 text-slate-950 flex items-center justify-center font-bold text-xs">4</span>
              <span>Fluxo Assíncrono no PrintPulse Studio (Tauri Rust)</span>
            </h4>
            <p>
              O backend Rust executa uma thread assíncrona com Tokio que inspeciona a pasta do Open Camera a cada 250ms (ou 1000ms no modo Eco). Assim que uma nova foto é detectada:
            </p>
            <ol className="list-decimal pl-5 space-y-1 text-slate-400">
              <li>Pede imediatamente ao buffer das câmeras ativas (IP e USB) para capturar o frame simultâneo.</li>
              <li>Executa <code className="text-cyan-300">adb pull</code> da foto do celular para a pasta da sessão.</li>
              <li>Emite o evento <code className="text-cyan-300">adb-new-photo</code> para atualizar o Live View em tempo real!</li>
            </ol>
          </div>
        </div>

        <div className="pt-2 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
