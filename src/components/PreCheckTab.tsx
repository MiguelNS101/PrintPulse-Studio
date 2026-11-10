import React, { useState, useEffect } from 'react';
import {
  CheckSquare,
  Square,
  Plus,
  Trash2,
  RotateCcw,
  Play,
  Smartphone,
  Camera,
  HardDrive,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  Edit2,
  Check,
  X,
} from 'lucide-react';
import {
  CameraConfig,
  AdbConfig,
  PrinterConfig,
  PreCheckItem,
  PreCheckCategory,
  SessionMetadata,
} from '../types';
import { TauriBridge } from '../services/tauriBridge';
import { ConfigStorage } from '../services/storage';

interface PreCheckTabProps {
  cameras: CameraConfig[];
  adbConfig: AdbConfig;
  setAdbConfig: React.Dispatch<React.SetStateAction<AdbConfig>>;
  printerConfig: PrinterConfig;
  baseOutputDir: string;
  session: SessionMetadata | null;
  preCheckItems: PreCheckItem[];
  setPreCheckItems: React.Dispatch<React.SetStateAction<PreCheckItem[]>>;
  onStartSession: () => void;
  onNavigateTab: (tab: 'devices' | 'precheck' | 'live' | 'studio') => void;
  onAutoConnectAdb: () => Promise<void>;
  autoConnectingAdb: boolean;
}

const CATEGORY_LABELS: Record<PreCheckCategory, string> = {
  celular_adb: 'Celular & ADB',
  cameras: 'Câmeras & Lentes',
  gcode_gatilho: 'G-Code & Gatilho',
  impressora_filamento: 'Impressora & Filamento',
  iluminacao_ambiente: 'Iluminação & Estúdio',
  personalizado: 'Personalizado',
};

export const PreCheckTab: React.FC<PreCheckTabProps> = ({
  cameras,
  adbConfig,
  printerConfig,
  baseOutputDir,
  session,
  preCheckItems,
  setPreCheckItems,
  onStartSession,
  onNavigateTab,
  onAutoConnectAdb,
  autoConnectingAdb,
}) => {
  const bridge = TauriBridge.getInstance();

  const [selectedCategory, setSelectedCategory] = useState<'all' | PreCheckCategory>('all');
  const [adbBinaryPath, setAdbBinaryPath] = useState<string>('Verificando motor ADB...');
  const [adbEngineReady, setAdbEngineReady] = useState<boolean>(true);
  const [checkingAdbEngine, setCheckingAdbEngine] = useState<boolean>(false);
  const [testingShot, setTestingShot] = useState<boolean>(false);
  const [shotFeedback, setShotFeedback] = useState<string | null>(null);

  // Estado para adicionar novo item ao checklist
  const [showAddForm, setShowAddForm] = useState<boolean>(false);
  const [newTitle, setNewTitle] = useState<string>('');
  const [newDescription, setNewDescription] = useState<string>('');
  const [newCategory, setNewCategory] = useState<PreCheckCategory>('personalizado');
  const [newRequired, setNewRequired] = useState<boolean>(true);

  // Estado para edição de item existente
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string>('');
  const [editDescription, setEditDescription] = useState<string>('');

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const path = await bridge.ensureAdbReady();
        if (mounted) {
          setAdbBinaryPath(path);
          setAdbEngineReady(true);
        }
      } catch (e: any) {
        if (mounted) {
          setAdbBinaryPath(e?.message || 'Não instalado');
          setAdbEngineReady(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleVerifyAdbEngine = async () => {
    setCheckingAdbEngine(true);
    try {
      const path = await bridge.ensureAdbReady();
      setAdbBinaryPath(path);
      setAdbEngineReady(true);
    } catch (e: any) {
      setAdbBinaryPath(e?.message || 'Falha ao instalar ADB');
      setAdbEngineReady(false);
    } finally {
      setCheckingAdbEngine(false);
    }
  };

  const handleQuickShotTest = async () => {
    setTestingShot(true);
    setShotFeedback(null);
    try {
      const photo = await bridge.testAdbPhotoCapture(adbConfig.remotePath);
      setShotFeedback(`Foto recebida: ${photo.filename}`);
      // Marca automaticamente o item de teste de disparo como concluído se existir
      setPreCheckItems((prev) => {
        const updated = prev.map((it) =>
          it.id === 'chk_framing_test' ? { ...it, checked: true } : it
        );
        ConfigStorage.savePreCheckItems(updated);
        return updated;
      });
    } catch (e: any) {
      setShotFeedback(`Erro: ${e?.message || e}`);
    } finally {
      setTestingShot(false);
    }
  };

  const toggleItem = (id: string) => {
    setPreCheckItems((prev) => {
      const updated = prev.map((item) =>
        item.id === id ? { ...item, checked: !item.checked } : item
      );
      ConfigStorage.savePreCheckItems(updated);
      return updated;
    });
  };

  const markAll = (checked: boolean) => {
    setPreCheckItems((prev) => {
      const updated = prev.map((item) => ({ ...item, checked }));
      ConfigStorage.savePreCheckItems(updated);
      return updated;
    });
  };

  const restoreDefaults = () => {
    if (!confirm('Deseja restaurar a lista padrão de Pré-Check? Seus itens personalizados serão substituídos.')) {
      return;
    }
    const defaults = ConfigStorage.getDefaultPreCheckItems();
    setPreCheckItems(defaults);
    ConfigStorage.savePreCheckItems(defaults);
  };

  const handleAddItem = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTitle.trim()) return;

    const item: PreCheckItem = {
      id: `custom_${Date.now()}`,
      title: newTitle.trim(),
      description: newDescription.trim() || undefined,
      category: newCategory,
      checked: false,
      required: newRequired,
    };

    setPreCheckItems((prev) => {
      const updated = [...prev, item];
      ConfigStorage.savePreCheckItems(updated);
      return updated;
    });

    setNewTitle('');
    setNewDescription('');
    setNewCategory('personalizado');
    setNewRequired(true);
    setShowAddForm(false);
  };

  const handleDeleteItem = (id: string) => {
    setPreCheckItems((prev) => {
      const updated = prev.filter((item) => item.id !== id);
      ConfigStorage.savePreCheckItems(updated);
      return updated;
    });
  };

  const startEditing = (item: PreCheckItem) => {
    setEditingId(item.id);
    setEditTitle(item.title);
    setEditDescription(item.description || '');
  };

  const saveEditing = (id: string) => {
    if (!editTitle.trim()) return;
    setPreCheckItems((prev) => {
      const updated = prev.map((item) =>
        item.id === id
          ? {
              ...item,
              title: editTitle.trim(),
              description: editDescription.trim() || undefined,
            }
          : item
      );
      ConfigStorage.savePreCheckItems(updated);
      return updated;
    });
    setEditingId(null);
  };

  const activeCameras = cameras.filter((c) => c.enabled);
  const totalCount = preCheckItems.length;
  const checkedCount = preCheckItems.filter((i) => i.checked).length;
  const requiredItems = preCheckItems.filter((i) => i.required);
  const requiredCheckedCount = requiredItems.filter((i) => i.checked).length;
  const allRequiredDone = requiredItems.length === 0 || requiredCheckedCount === requiredItems.length;
  const progressPct = totalCount > 0 ? Math.round((checkedCount / totalCount) * 100) : 100;

  const filteredItems = preCheckItems.filter((item) =>
    selectedCategory === 'all' ? true : item.category === selectedCategory
  );

  return (
    <div className="max-w-7xl mx-auto space-y-6 pb-16">
      {/* Cabeçalho e Progresso Geral do Pré-Check */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-5">
        <div className="space-y-1.5 max-w-2xl">
          <h2 className="text-lg font-bold text-white tracking-tight">
            Checklist de Preparação Pré-Gravação (Pré-Check)
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Confira os itens essenciais antes de iniciar a impressão 3D e o timelapse. Você pode adicionar seus próprios lembretes personalizados e desmarcar todos a cada nova peça.
          </p>
          <div className="flex items-center gap-3 pt-1 text-xs text-slate-300 font-mono tabular-nums">
            <span>
              Concluídos: <strong className="text-white">{checkedCount}/{totalCount}</strong> ({progressPct}%)
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Obrigatórios: <strong className={allRequiredDone ? 'text-emerald-400' : 'text-amber-400'}>{requiredCheckedCount}/{requiredItems.length}</strong>
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-end">
          <button
            onClick={() => markAll(false)}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title="Desmarca todos os itens para preparar uma nova impressão"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Resetar para Nova Impressão</span>
          </button>

          <button
            onClick={() => markAll(true)}
            className="px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-800 hover:bg-slate-700 text-emerald-300 border border-slate-700 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <CheckSquare className="w-3.5 h-3.5" />
            <span>Marcar Todos</span>
          </button>

          {!session?.isActive && (
            <button
              onClick={onStartSession}
              className="px-4 py-2 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>Iniciar Gravação da Sessão</span>
            </button>
          )}
        </div>
      </div>

      {/* Barra de Progresso Linear */}
      <div className="w-full bg-slate-900 border border-slate-800 rounded-xl p-3 flex items-center gap-4">
        <div className="flex-1 bg-slate-950 h-2.5 rounded-lg overflow-hidden border border-slate-800">
          <div
            className={`h-full transition-transform duration-200 origin-left ${
              allRequiredDone ? 'bg-emerald-500' : 'bg-cyan-500'
            }`}
            style={{ width: `${progressPct}%` }}
          />
        </div>
        <span className="text-xs font-mono tabular-nums text-slate-300 shrink-0">
          {allRequiredDone
            ? 'Pronto para iniciar gravação'
            : `Faltam ${requiredItems.length - requiredCheckedCount} item(ns) obrigatório(s)`}
        </span>
      </div>

      {/* Diagnóstico Automático de Hardware & Conexão ADB Sem Fio */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <h3 className="text-sm font-bold text-white">
              01. Verificação Automática de Equipamentos e Conexão ADB
            </h3>
            <p className="text-xs text-slate-400">
              O PrintPulse gerencia os arquivos do ADB sozinho e localiza o IP do celular automaticamente na rede Wi-Fi.
            </p>
          </div>
          <button
            onClick={onAutoConnectAdb}
            disabled={autoConnectingAdb}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 disabled:opacity-50 text-slate-950 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${autoConnectingAdb ? 'animate-spin' : ''}`} />
            <span>{autoConnectingAdb ? 'Varrendo USB e Rede Wi-Fi...' : 'Auto-Procurar e Conectar ADB'}</span>
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Motor ADB Embutido / Auto-Instalado */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Cpu className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Arquivos ADB Nativos</span>
                </span>
                {adbEngineReady ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-mono truncate" title={adbBinaryPath}>
                {adbEngineReady ? 'Instalado e pronto no EXE' : adbBinaryPath}
              </p>
            </div>
            <button
              onClick={handleVerifyAdbEngine}
              disabled={checkingAdbEngine}
              className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap"
            >
              {checkingAdbEngine ? 'Instalando ADB...' : 'Verificar / Reparar ADB'}
            </button>
          </div>

          {/* Card 2: Status do Celular Android */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Celular Android (ADB)</span>
                </span>
                {adbConfig.isConnected ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums truncate">
                {adbConfig.isConnected
                  ? `${adbConfig.deviceModel || 'Conectado'} · ${adbConfig.serial || adbConfig.wifiAddress}${
                      adbConfig.batteryLevel !== undefined ? ` · ${adbConfig.batteryLevel}%` : ''
                    }`
                  : adbConfig.wifiAddress
                  ? `Último IP: ${adbConfig.wifiAddress}`
                  : 'Clique em Auto-Procurar ADB'}
              </p>
              {shotFeedback && (
                <p className="text-[11px] text-cyan-400 font-mono truncate">{shotFeedback}</p>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={handleQuickShotTest}
                disabled={testingShot}
                className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-emerald-300 border border-slate-800 transition-colors whitespace-nowrap"
              >
                {testingShot ? 'Disparando...' : 'Testar Foto do Celular'}
              </button>
            </div>
          </div>

          {/* Card 3: Câmeras Cadastradas */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <Camera className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Câmeras (USB / RTSP)</span>
                </span>
                {activeCameras.length > 0 ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                ) : (
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-mono tabular-nums">
                {activeCameras.length > 0
                  ? `${activeCameras.length} câmera(s) habilitada(s)`
                  : 'Nenhuma câmera ativa'}
              </p>
            </div>
            <button
              onClick={() => onNavigateTab('devices')}
              className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap"
            >
              Configurar Câmeras
            </button>
          </div>

          {/* Card 4: Pasta de Destino e Impressora */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                  <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                  <span>Armazenamento & 3D</span>
                </span>
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              </div>
              <p className="text-[11px] text-slate-400 font-mono truncate" title={baseOutputDir}>
                Pasta: {baseOutputDir}
              </p>
              <p className="text-[11px] text-slate-500 font-mono truncate">
                Impressora: {printerConfig.name}
              </p>
            </div>
            <button
              onClick={() => onNavigateTab('devices')}
              className="w-full px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-800 transition-colors whitespace-nowrap"
            >
              Alterar Diretório
            </button>
          </div>
        </div>
      </div>

      {/* Lista Interativa de Tarefas Pré-Gravação */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-b border-slate-800 pb-4">
          <div>
            <h3 className="text-sm font-bold text-white">
              02. Lista de Verificação Passo a Passo
            </h3>
            <p className="text-xs text-slate-400">
              Marque cada item concluído antes de iniciar a impressão. Seus itens personalizados ficam salvos automaticamente.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={restoreDefaults}
              className="px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-950 hover:bg-slate-800 text-slate-400 hover:text-slate-200 border border-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              Restaurar Padrão
            </button>
            <button
              onClick={() => setShowAddForm(!showAddForm)}
              className="px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-slate-950 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Adicionar Item ao Checklist</span>
            </button>
          </div>
        </div>

        {/* Formulário para Adicionar Novo Item Personalizado */}
        {showAddForm && (
          <form
            onSubmit={handleAddItem}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div className="md:col-span-2">
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  O que você precisa lembrar antes de gravar?
                </label>
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Ex: Colocar suporte anti-vibração, secar filamento PETG, ajustar foco manual..."
                  className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                  required
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Categoria
                </label>
                <select
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value as PreCheckCategory)}
                  className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-white outline-none"
                >
                  {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-center">
              <div className="md:col-span-2">
                <input
                  type="text"
                  value={newDescription}
                  onChange={(e) => setNewDescription(e.target.value)}
                  placeholder="Observação ou detalhe opcional (ex: usar ISO 100 e obturador 1/120 no Open Camera)"
                  className="w-full bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-1.5 text-xs text-slate-300 outline-none"
                />
              </div>

              <div className="flex items-center justify-between md:justify-end gap-3">
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={newRequired}
                    onChange={(e) => setNewRequired(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900 text-cyan-500"
                  />
                  <span>Item Obrigatório</span>
                </label>

                <button
                  type="button"
                  onClick={() => setShowAddForm(false)}
                  className="px-3 py-1.5 rounded-lg text-xs text-slate-400 hover:text-white bg-slate-900 border border-slate-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 rounded-lg text-xs font-bold bg-emerald-500 hover:bg-emerald-400 text-slate-950 whitespace-nowrap"
                >
                  Salvar Item
                </button>
              </div>
            </div>
          </form>
        )}

        {/* Filtros de Categoria (Segmented Control) */}
        <div className="flex items-center gap-1.5 p-1 bg-slate-950 rounded-xl border border-slate-800 overflow-x-auto">
          <button
            onClick={() => setSelectedCategory('all')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
              selectedCategory === 'all'
                ? 'bg-slate-800 text-white'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Todos ({preCheckItems.length})
          </button>
          {(Object.keys(CATEGORY_LABELS) as PreCheckCategory[]).map((cat) => {
            const count = preCheckItems.filter((i) => i.category === cat).length;
            if (count === 0) return null;
            return (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-slate-800 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {CATEGORY_LABELS[cat]} ({count})
              </button>
            );
          })}
        </div>

        {/* Itens do Checklist */}
        <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden bg-slate-950">
          {filteredItems.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs text-slate-400">Nenhum item cadastrado nesta categoria.</p>
              <button
                onClick={() => setShowAddForm(true)}
                className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 hover:bg-slate-700 text-cyan-300"
              >
                Adicionar Primeiro Item
              </button>
            </div>
          ) : (
            filteredItems.map((item) => (
              <div
                key={item.id}
                className={`p-3.5 flex items-start justify-between gap-3 transition-colors ${
                  item.checked ? 'bg-emerald-950/15' : 'hover:bg-slate-900/60'
                }`}
              >
                {editingId === item.id ? (
                  <div className="flex-1 flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={editTitle}
                      onChange={(e) => setEditTitle(e.target.value)}
                      className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
                    />
                    <input
                      type="text"
                      value={editDescription}
                      onChange={(e) => setEditDescription(e.target.value)}
                      placeholder="Descrição opcional..."
                      className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1.5 text-xs text-slate-300 outline-none"
                    />
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() => saveEditing(item.id)}
                        className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-slate-950"
                        title="Salvar"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                        title="Cancelar"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => toggleItem(item.id)}
                      className="flex items-start gap-3 text-left flex-1 min-w-0"
                    >
                      <div className="mt-0.5 shrink-0">
                        {item.checked ? (
                          <CheckSquare className="w-4 h-4 text-emerald-400" />
                        ) : (
                          <Square className="w-4 h-4 text-slate-500" />
                        )}
                      </div>
                      <div className="space-y-0.5 min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span
                            className={`text-xs font-medium ${
                              item.checked ? 'line-through text-slate-400' : 'text-slate-100'
                            }`}
                          >
                            {item.title}
                          </span>
                        </div>
                        {item.description && (
                          <p className="text-[11px] text-slate-400 leading-relaxed">
                            {item.description}
                          </p>
                        )}
                        <div className="flex items-center gap-2 text-[11px] text-slate-500 pt-0.5">
                          <span>{CATEGORY_LABELS[item.category]}</span>
                          <span aria-hidden="true">·</span>
                          <span className={item.required ? 'text-amber-400/90' : 'text-slate-500'}>
                            {item.required ? 'Obrigatório' : 'Opcional'}
                          </span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => startEditing(item)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-200 hover:bg-slate-800 transition-colors"
                        title="Editar item"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteItem(item.id)}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 hover:bg-slate-800 transition-colors"
                        title="Excluir item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
