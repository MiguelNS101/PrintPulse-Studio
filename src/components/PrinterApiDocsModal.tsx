import React, { useState } from 'react';
import { BookOpen, Layers, CheckCircle2, Copy, ExternalLink, Code } from 'lucide-react';

interface PrinterApiDocsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PrinterApiDocsModal: React.FC<PrinterApiDocsModalProps> = ({ isOpen, onClose }) => {
  const [activeTab, setActiveTab] = useState<'bambu' | 'creality' | 'prusa' | 'octoprint'>('bambu');

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-slate-900 border border-slate-800 rounded-2xl max-w-2xl w-full p-6 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-xl bg-amber-950 text-amber-400 border border-amber-800">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Documentação de Integração de APIs de Impressoras 3D</h3>
              <p className="text-xs text-slate-400">Como conectar Bambu Lab, Creality, Prusa e OctoPrint</p>
            </div>
          </div>
          <button onClick={onClose} className="text-slate-400 hover:text-white">✕</button>
        </div>

        {/* Abas dos Fabricantes */}
        <div className="flex items-center gap-2 border-b border-slate-800 pb-2 text-xs">
          <button
            onClick={() => setActiveTab('bambu')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
              activeTab === 'bambu' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            Bambu Lab (A1/P1/X1)
          </button>
          <button
            onClick={() => setActiveTab('creality')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
              activeTab === 'creality' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            Creality (Sonic Pad / K1)
          </button>
          <button
            onClick={() => setActiveTab('prusa')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
              activeTab === 'prusa' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            Prusa (PrusaLink / MK4)
          </button>
          <button
            onClick={() => setActiveTab('octoprint')}
            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${
              activeTab === 'octoprint' ? 'bg-cyan-500 text-slate-950' : 'text-slate-400 hover:text-white'
            }`}
          >
            OctoPrint API
          </button>
        </div>

        {/* Conteúdo Específico */}
        <div className="text-xs text-slate-300 space-y-3 leading-relaxed">
          {activeTab === 'bambu' && (
            <div className="space-y-2">
              <h4 className="font-bold text-white text-sm">Bambu Lab LAN Mode (MQTT Seguro TLS porta 8883)</h4>
              <p>
                A Bambu Lab A1 possui um broker MQTT local integrado. Ao ativar o <strong>Modo LAN</strong> na tela da impressora (<code className="text-cyan-300">Configurações &gt; Rede &gt; Modo LAN</code>), ela exibe um <strong>Código de Acesso</strong> de 8 dígitos.
              </p>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[11px] text-slate-400 space-y-1">
                <div>Protocolo: MQTT over TLS (Porta 8883)</div>
                <div>Usuário: bblp</div>
                <div>Senha: Código de Acesso exibido na tela da impressora</div>
                <div>Tópico de Leitura: device/&#123;numero_de_serie&#125;/report</div>
                <div>Comando de Pausa: &#123; "print": &#123; "command": "pause" &#125; &#125;</div>
              </div>
            </div>
          )}

          {activeTab === 'creality' && (
            <div className="space-y-2">
              <h4 className="font-bold text-white text-sm">Creality Sonic Pad & K1 Series (Klipper / Moonraker)</h4>
              <p>
                O ecossistema Klipper da Creality utiliza a API REST e WebSocket do Moonraker nativamente na porta <strong>7125</strong>.
              </p>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[11px] text-slate-400 space-y-1">
                <div>Endpoint de Status: GET http://&#123;IP&#125;:7125/printer/objects/query?print_stats&amp;extruder&amp;heater_bed</div>
                <div>Header: X-Api-Key: &#123;sua_chave_ou_vazio&#125;</div>
                <div>Endpoint de Pausa: POST http://&#123;IP&#125;:7125/printer/print/pause</div>
                <div>Endpoint de Retomada: POST http://&#123;IP&#125;:7125/printer/print/resume</div>
              </div>
            </div>
          )}

          {activeTab === 'prusa' && (
            <div className="space-y-2">
              <h4 className="font-bold text-white text-sm">Prusa Research (PrusaLink REST API v1)</h4>
              <p>
                A Prusa MK4, MINI+ e XL possuem o servidor web PrusaLink embutido. A chave de API pode ser obtida no menu da impressora ou no arquivo de credenciais.
              </p>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[11px] text-slate-400 space-y-1">
                <div>Endpoint de Status: GET http://&#123;IP&#125;/api/v1/status</div>
                <div>Header: X-Api-Key: &#123;api_key&#125;</div>
                <div>Endpoint de Job: GET http://&#123;IP&#125;/api/v1/job</div>
                <div>Comandos: POST http://&#123;IP&#125;/api/v1/job/pause ou /resume</div>
              </div>
            </div>
          )}

          {activeTab === 'octoprint' && (
            <div className="space-y-2">
              <h4 className="font-bold text-white text-sm">OctoPrint REST API Padrão (Porta 5000 ou 80)</h4>
              <p>
                Compatível com qualquer impressora controlada via Raspberry Pi rodando OctoPrint.
              </p>
              <div className="bg-slate-950 p-3 rounded-xl border border-slate-800 font-mono text-[11px] text-slate-400 space-y-1">
                <div>Endpoint: GET http://&#123;IP&#125;:5000/api/printer</div>
                <div>Header: X-Api-Key: &#123;sua_chave_octoprint&#125;</div>
                <div>Payload de Pausa: POST /api/job &#123; "command": "pause", "action": "pause" &#125;</div>
              </div>
            </div>
          )}
        </div>

        <div className="pt-2 flex justify-end">
          <button
            onClick={onClose}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-semibold"
          >
            Fechar Documentação
          </button>
        </div>
      </div>
    </div>
  );
};
