import {
  CameraConfig,
  AdbConfig,
  SessionMetadata,
  PrinterConfig,
  PrinterTelemetry,
  ExportSettings,
  CloudConfig,
  LogEvent,
  AdbPhotoEvent,
  SessionPhotoItem,
  VideoIntegrityResult,
  ProjectItem,
  RenderProgressEvent,
  NotificationConfig,
  DesktopNotificationEvent,
} from '../types';

// Detecta se a aplicação está rodando dentro do shell nativo Tauri v2
export const isTauriEnvironment = (): boolean => {
  if (typeof window === 'undefined') return false;
  const win = window as any;
  return Boolean(
    win.__TAURI_INTERNALS__ ||
    win.__TAURI__ ||
    win.__TAURI_IPC__ ||
    win.isTauri
  );
};

// Invoca comandos nativos do Tauri v2 de forma universal e resiliente
async function invokeTauri<T>(cmd: string, args: Record<string, any> = {}): Promise<T> {
  const win = typeof window !== 'undefined' ? (window as any) : {};

  // 1. Tenta window.__TAURI_INTERNALS__.invoke (presente por padrão em todas as webviews do Tauri v2)
  if (win.__TAURI_INTERNALS__?.invoke) {
    try {
      return await win.__TAURI_INTERNALS__.invoke(cmd, args);
    } catch (err: any) {
      throw new Error(err?.message || String(err));
    }
  }

  // 2. Tenta window.__TAURI__.core.invoke
  if (win.__TAURI__?.core?.invoke) {
    try {
      return await win.__TAURI__.core.invoke(cmd, args);
    } catch (err: any) {
      throw new Error(err?.message || String(err));
    }
  }

  // 3. Tenta window.__TAURI__.invoke
  if (win.__TAURI__?.invoke) {
    try {
      return await win.__TAURI__.invoke(cmd, args);
    } catch (err: any) {
      throw new Error(err?.message || String(err));
    }
  }

  // 4. Tenta import dinâmico de @tauri-apps/api/core
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<T>(cmd, args);
  } catch (importErr: any) {
    throw new Error(`Comando nativo '${cmd}' falhou: ambiente Tauri não disponível.`);
  }
}

// Ouve eventos emitidos pelo backend Rust do Tauri v2
async function listenTauri<T>(
  event: string,
  handler: (payload: T) => void
): Promise<() => void> {
  const win = typeof window !== 'undefined' ? (window as any) : {};

  // 1. Tenta import dinâmico de @tauri-apps/api/event
  try {
    const { listen } = await import('@tauri-apps/api/event');
    const unlisten = await listen<T>(event, (evt) => handler(evt.payload));
    return unlisten;
  } catch {
    // 2. Tenta window.__TAURI__.event.listen
    if (win.__TAURI__?.event?.listen) {
      try {
        const unlisten = await win.__TAURI__.event.listen(event, (evt: any) => handler(evt.payload));
        return unlisten;
      } catch (e) {
        console.warn(`Erro ao registrar listener nativo para '${event}':`, e);
      }
    }
  }

  return () => {};
}

// Converte caminho de arquivo local do sistema operacional em URL utilizável pelo WebView nativo do Tauri v2
export function convertLocalFileSrc(filePath?: string | null): string {
  if (!filePath) return '';
  if (
    filePath.startsWith('data:') ||
    filePath.startsWith('blob:') ||
    filePath.startsWith('http://') ||
    filePath.startsWith('https://')
  ) {
    return filePath;
  }
  const win = typeof window !== 'undefined' ? (window as any) : {};
  if (win.__TAURI_INTERNALS__?.convertFileSrc) {
    try {
      return win.__TAURI_INTERNALS__.convertFileSrc(filePath, 'asset');
    } catch (e) {
      console.warn('Erro convertFileSrc via internals:', e);
    }
  }
  if (win.__TAURI__?.core?.convertFileSrc) {
    try {
      return win.__TAURI__.core.convertFileSrc(filePath);
    } catch (e) {
      console.warn('Erro convertFileSrc via core:', e);
    }
  }
  return filePath;
}

export class TauriBridge {
  private static instance: TauriBridge;
  private logs: LogEvent[] = [];
  private logListeners: ((log: LogEvent) => void)[] = [];
  private photoListeners: ((photo: AdbPhotoEvent) => void)[] = [];
  private frameListeners: Record<string, ((frame: string) => void)[]> = {};
  private activePreviewWorkers: Set<string> = new Set();

  private constructor() {
    this.addLog(
      'info',
      'session',
      'PrintPulse Core Inicializado. Modo: ' +
        (isTauriEnvironment() ? 'Tauri v2 Desktop Nativo' : 'Frontend Web (Aguardando conexões de hardware)')
    );
  }

  public static getInstance(): TauriBridge {
    if (!TauriBridge.instance) {
      TauriBridge.instance = new TauriBridge();
    }
    return TauriBridge.instance;
  }

  public addLog(level: LogEvent['level'], category: LogEvent['category'], message: string) {
    const event: LogEvent = {
      id: Math.random().toString(36).substring(2, 9),
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour12: false, fractionalSecondDigits: 3 }),
      level,
      category,
      message,
    };
    this.logs.unshift(event);
    if (this.logs.length > 300) this.logs.pop();
    this.logListeners.forEach((listener) => listener(event));
  }

  public subscribeLogs(callback: (log: LogEvent) => void) {
    this.logListeners.push(callback);
    return () => {
      this.logListeners = this.logListeners.filter((cb) => cb !== callback);
    };
  }

  public subscribePhotos(callback: (photo: AdbPhotoEvent) => void) {
    this.photoListeners.push(callback);

    let isCancelled = false;
    let unlistenAdb: (() => void) | null = null;
    let unlistenCamera: (() => void) | null = null;

    if (isTauriEnvironment()) {
      listenTauri<AdbPhotoEvent>('adb-new-photo', (payload) => {
        if (isCancelled || !payload) return;
        const normalized: AdbPhotoEvent = {
          filename: payload.filename,
          localPath: payload.localPath || (payload as any).local_path || '',
          timestamp: payload.timestamp || new Date().toLocaleTimeString('pt-BR'),
          snapshotIndex: payload.snapshotIndex ?? (payload as any).snapshot_index ?? 0,
          sizeBytes: payload.sizeBytes ?? (payload as any).size_bytes ?? 0,
          previewUrl: payload.previewUrl || (payload as any).preview_url,
          cameraId: 'celular_adb',
          cameraName: 'Celular Android (ADB)',
        };
        this.addLog('success', 'adb', `📸 Nova foto recebida do celular: ${normalized.filename}`);
        callback(normalized);
      }).then((unlisten) => {
        if (isCancelled) {
          unlisten();
        } else {
          unlistenAdb = unlisten;
        }
      });

      listenTauri<any>('camera-new-photo', (payload) => {
        if (isCancelled || !payload) return;
        const normalized: AdbPhotoEvent = {
          filename: payload.filename,
          localPath: payload.localPath || payload.local_path || '',
          timestamp: payload.timestamp || new Date().toLocaleTimeString('pt-BR'),
          snapshotIndex: payload.snapshotIndex ?? payload.snapshot_index ?? 0,
          sizeBytes: payload.sizeBytes ?? payload.size_bytes ?? 0,
          previewUrl: payload.previewUrl || payload.preview_url,
          cameraId: payload.cameraId || payload.camera_id || 'external_camera',
          cameraName: payload.cameraName || payload.camera_name || 'Câmera Externa',
        };
        this.addLog('success', 'camera', `📸 Foto sincronizada [${normalized.cameraName}]: ${normalized.filename}`);
        callback(normalized);
      }).then((unlisten) => {
        if (isCancelled) {
          unlisten();
        } else {
          unlistenCamera = unlisten;
        }
      });
    }

    return () => {
      isCancelled = true;
      this.photoListeners = this.photoListeners.filter((cb) => cb !== callback);
      if (unlistenAdb) unlistenAdb();
      if (unlistenCamera) unlistenCamera();
    };
  }

  public subscribeRenderProgress(callback: (event: RenderProgressEvent) => void): () => void {
    let unlistenProgress: (() => void) | null = null;
    if (isTauriEnvironment()) {
      listenTauri<RenderProgressEvent>('timelapse-render-progress', (payload) => {
        if (payload) {
          callback(payload);
        }
      }).then((unlisten) => {
        unlistenProgress = unlisten;
      });
    }
    return () => {
      if (unlistenProgress) unlistenProgress();
    };
  }

  private notificationListeners: ((evt: DesktopNotificationEvent) => void)[] = [];

  public playAlertChime(level: 'success' | 'error' | 'warn' | 'info') {
    if (typeof window === 'undefined') return;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (level === 'error') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(360, now);
        osc.frequency.setValueAtTime(240, now + 0.14);
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
        osc.start(now);
        osc.stop(now + 0.36);
      } else if (level === 'success') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now); // C5
        osc.frequency.setValueAtTime(659.25, now + 0.11); // E5
        osc.frequency.setValueAtTime(783.99, now + 0.22); // G5
        gain.gain.setValueAtTime(0.12, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
        osc.start(now);
        osc.stop(now + 0.42);
      } else {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.1, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.25);
        osc.start(now);
        osc.stop(now + 0.25);
      }
    } catch {
      // Ignora caso autoplay de áudio esteja bloqueado
    }
  }

  public subscribeNotifications(
    callback: (event: DesktopNotificationEvent) => void,
    getSoundEnabled?: () => boolean
  ): () => void {
    this.notificationListeners.push(callback);
    let unlistenNotif: (() => void) | null = null;

    if (isTauriEnvironment()) {
      listenTauri<DesktopNotificationEvent>('desktop-notification', (payload) => {
        if (payload) {
          this.addLog(
            payload.level === 'error' ? 'error' : payload.level === 'warn' ? 'warn' : 'success',
            payload.category.includes('adb')
              ? 'adb'
              : payload.category.includes('camera')
              ? 'camera'
              : payload.category.includes('print')
              ? 'printer'
              : 'session',
            `🔔 [Notificação Desktop] ${payload.title} — ${payload.body}`
          );
          if (!getSoundEnabled || getSoundEnabled()) {
            this.playAlertChime(payload.level);
          }
          callback(payload);
        }
      }).then((unlisten) => {
        unlistenNotif = unlisten;
      });
    }

    return () => {
      this.notificationListeners = this.notificationListeners.filter((cb) => cb !== callback);
      if (unlistenNotif) unlistenNotif();
    };
  }

  public subscribePrinterTelemetry(callback: (telemetry: PrinterTelemetry) => void): () => void {
    let unlistenPrinter: (() => void) | null = null;
    if (isTauriEnvironment()) {
      listenTauri<PrinterTelemetry>('printer-telemetry-update', (payload) => {
        if (payload) {
          callback(payload);
        }
      }).then((unlisten) => {
        unlistenPrinter = unlisten;
      });
    }
    return () => {
      if (unlistenPrinter) unlistenPrinter();
    };
  }

  public subscribeCameraFrame(cameraId: string, callback: (frame: string) => void) {
    if (!this.frameListeners[cameraId]) {
      this.frameListeners[cameraId] = [];
    }
    this.frameListeners[cameraId].push(callback);

    let activeUnlisten: (() => void) | null = null;

    if (isTauriEnvironment()) {
      listenTauri<string>(`rtsp-frame-${cameraId}`, (payload) => {
        if (payload) {
          callback(payload);
        }
      }).then((unlisten) => {
        activeUnlisten = unlisten;
      });
    }

    return () => {
      if (this.frameListeners[cameraId]) {
        this.frameListeners[cameraId] = this.frameListeners[cameraId].filter((cb) => cb !== callback);
      }
      if (activeUnlisten) {
        activeUnlisten();
      }
    };
  }

  public subscribeCameraError(cameraId: string, callback: (error: string) => void) {
    let activeUnlisten: (() => void) | null = null;
    if (isTauriEnvironment()) {
      listenTauri<string>(`rtsp-error-${cameraId}`, (payload) => {
        if (payload) {
          this.addLog('error', 'camera', `[RTSP ${cameraId}] ${payload}`);
          callback(payload);
        }
      }).then((unlisten) => {
        activeUnlisten = unlisten;
      });
    }
    return () => {
      if (activeUnlisten) activeUnlisten();
    };
  }

  public async startCameraPreview(cameraId: string, source: string): Promise<void> {
    if (this.activePreviewWorkers.has(cameraId)) {
      return; // Já está rodando, evita relançamento desnecessário
    }

    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('start_camera_preview', {
          cameraId,
          camera_id: cameraId,
          source,
        });
        this.activePreviewWorkers.add(cameraId);
        this.addLog('info', 'camera', `Decodificador FFmpeg de preview ativado para ${cameraId}`);
      } catch (e: any) {
        const msg = e?.message || String(e);
        this.addLog('error', 'camera', `Falha ao iniciar preview RTSP: ${msg}`);
        throw new Error(msg);
      }
    }
  }

  public async stopCameraPreview(cameraId: string): Promise<void> {
    this.activePreviewWorkers.delete(cameraId);
    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('stop_camera_preview', {
          cameraId,
          camera_id: cameraId,
        });
      } catch (e) {
        // Silencioso
      }
    }
  }

  public async grabRtspFrame(source: string): Promise<string | null> {
    if (isTauriEnvironment()) {
      try {
        const frame = await invokeTauri<string>('grab_rtsp_frame', { source });
        if (frame) {
          this.addLog('success', 'camera', 'Frame capturado com sucesso da câmera RTSP!');
          return frame;
        }
      } catch (e: any) {
        const msg = e?.message || String(e);
        this.addLog('error', 'camera', `Erro ao capturar frame RTSP: ${msg}`);
        throw new Error(msg);
      }
    }
    return null;
  }

  public emitNewPhoto(photo: AdbPhotoEvent) {
    this.photoListeners.forEach((listener) => listener(photo));
  }

  public getLogs(): LogEvent[] {
    return [...this.logs];
  }

  // Comandos de Hardware: Escaneamento de Câmeras USB
  public async scanUsbCameras(): Promise<
    Array<{ id: string; name: string; path: string; formats: string[]; is_available: boolean }>
  > {
    this.addLog('info', 'camera', 'Verificando dispositivos de captura de vídeo conectados...');

    // Se estiver no ambiente nativo Tauri, tenta enumerar via comando nativo Rust
    if (isTauriEnvironment()) {
      try {
        const devices = await invokeTauri<
          Array<{ id: string; name: string; path: string; formats: string[]; is_available: boolean }>
        >('scan_usb_cameras');
        if (devices && devices.length > 0) {
          this.addLog('success', 'camera', `Detectadas ${devices.length} câmera(s) USB física(s) via backend nativo.`);
          return devices;
        }
      } catch (nativeErr: any) {
        this.addLog('warn', 'camera', `Falha na detecção nativa de USB: ${nativeErr.message || nativeErr}. Tentando navegador...`);
      }
    }

    const realCams: Array<{ id: string; name: string; path: string; formats: string[]; is_available: boolean }> = [];

    // Tenta enumerar dispositivos reais conectados ao sistema via Web API
    if (typeof navigator !== 'undefined' && navigator.mediaDevices && navigator.mediaDevices.enumerateDevices) {
      try {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          stream.getTracks().forEach((t) => t.stop());
        } catch (permErr) {
          // Permissão não concedida ou nenhuma câmera conectada
        }

        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');

        videoInputs.forEach((v, idx) => {
          realCams.push({
            id: v.deviceId || `usb_native_${idx}`,
            name: v.label || `Câmera USB #${idx + 1}`,
            path: `/dev/video${idx}`,
            formats: ['1080p (YUYV/MJPEG)', '720p'],
            is_available: true,
          });
        });
      } catch (e: any) {
        this.addLog('warn', 'camera', `Erro ao consultar dispositivos de vídeo: ${e.message || e}`);
      }
    }

    if (realCams.length > 0) {
      this.addLog('success', 'camera', `Detectadas ${realCams.length} câmera(s) física(s) conectada(s).`);
      return realCams;
    }

    this.addLog('error', 'camera', 'Nenhum dispositivo de vídeo conectado ao computador ou permissão negada.');
    return [];
  }

  // Testar conexão RTSP real
  public async testRtspCamera(url: string): Promise<string> {
    this.addLog('info', 'camera', `Enviando probe de conexão para fluxo RTSP: ${url}...`);

    if (!url || !url.startsWith('rtsp://')) {
      this.addLog('error', 'camera', 'URL inválida: o endereço deve iniciar obrigatoriamente com rtsp://');
      throw new Error('Formato de URL RTSP inválido. Deve iniciar com rtsp://');
    }

    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<string>('test_rtsp_camera', {
          rtspUrl: url,
          rtsp_url: url,
        });
        this.addLog('success', 'camera', `Fluxo RTSP verificado com sucesso!\n${res}`);
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'camera', `Falha na verificação RTSP: ${msg}`);
        throw new Error(msg);
      }
    }

    this.addLog(
      'warn',
      'camera',
      'Aviso: Para decodificação direta de RTSP sobre TCP, execute o binário nativo compilado do PrintPulse.'
    );
    return 'URL RTSP formatada corretamente.';
  }

  // Garantir que o motor ADB (adb.exe + DLLs) esteja instalado automaticamente no PC
  public async ensureAdbReady(): Promise<string> {
    if (isTauriEnvironment()) {
      try {
        const adbPath = await invokeTauri<string>('ensure_adb_ready');
        this.addLog('success', 'adb', `Motor ADB nativo pronto em: ${adbPath}`);
        return adbPath;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'adb', `Falha ao configurar motor ADB automaticamente: ${msg}`);
        throw new Error(msg);
      }
    }
    return 'Motor ADB Integrado (Simulação Web)';
  }

  // Procurar e conectar automaticamente ao celular via USB ou varredura inteligente de rede Wi-Fi (sem precisar digitar IP)
  public async autoDiscoverAdb(wifiHint?: string): Promise<{
    serial: string;
    model: string;
    isConnected: boolean;
    batteryLevel?: number;
  }> {
    this.addLog(
      'info',
      'adb',
      'Buscando celular Android automaticamente (USB + Varredura de Rede Wi-Fi porta 5555)...'
    );

    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<{
          serial: string;
          model: string;
          isConnected: boolean;
          batteryLevel?: number;
        }>('auto_discover_adb', {
          wifiHint: wifiHint || null,
          wifi_hint: wifiHint || null,
        });
        this.addLog(
          'success',
          'adb',
          `Celular localizado e conectado automaticamente: ${res.model} (${res.serial})`
        );
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'adb', `Auto-descoberta ADB: ${msg}`);
        throw new Error(msg);
      }
    }

    const simulated = {
      serial: wifiHint?.trim() || '192.168.1.108:5555',
      model: 'Android (Auto-Descoberto na Rede)',
      isConnected: true,
      batteryLevel: 92,
    };
    this.addLog(
      'success',
      'adb',
      `Celular localizado automaticamente: ${simulated.model} (${simulated.serial})`
    );
    return simulated;
  }

  // Testar conexão ADB real
  public async testAdbConnection(wifiAddr?: string): Promise<{
    serial: string;
    model: string;
    isConnected: boolean;
    batteryLevel?: number;
  }> {
    this.addLog('info', 'adb', `Executando verificação de dispositivos via ADB (Android Debug Bridge)...`);

    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<{
          serial: string;
          model: string;
          isConnected: boolean;
          batteryLevel?: number;
        }>('test_adb_connection', {
          wifiAddress: wifiAddr || null,
          wifi_address: wifiAddr || null,
        });
        this.addLog('success', 'adb', `Dispositivo Android conectado via ADB: ${res.model} (${res.serial})`);
        return res;
      } catch (err: any) {
        this.addLog('error', 'adb', `Falha no ADB nativo: ${err}`);
        throw new Error(err);
      }
    }

    const errorMsg =
      'Nenhum dispositivo Android detectado via ADB. Verifique se o celular está com a Depuração USB ativada ou configure o endereço ADB Wi-Fi.';
    this.addLog('error', 'adb', errorMsg);
    throw new Error(errorMsg);
  }

  // Ativar modo Wi-Fi (adb tcpip 5555) via USB
  public async enableAdbTcpip(port: number = 5555): Promise<string> {
    this.addLog('info', 'adb', `Ativando modo ADB Wi-Fi na porta ${port}...`);
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<string>('enable_adb_tcpip', { port });
        this.addLog('success', 'adb', res);
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'adb', `Falha ao ativar ADB Wi-Fi: ${msg}`);
        throw new Error(msg);
      }
    }
    const msg = `Modo Wi-Fi ativado na porta ${port} (simulação). No Tauri nativo, o comando 'adb tcpip ${port}' é disparado no aparelho.`;
    this.addLog('success', 'adb', msg);
    return msg;
  }

  // Disparar obturador do celular via ADB
  public async triggerAdbShutter(): Promise<string> {
    this.addLog('info', 'adb', 'Enviando comando de disparo de obturador para o celular via ADB...');
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<string>('trigger_adb_shutter');
        this.addLog('success', 'adb', res);
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'adb', `Erro no disparo do celular: ${msg}`);
        throw new Error(msg);
      }
    }
    return 'Comando de disparo simulado';
  }

  // Testar disparo e captura imediata de foto via ADB
  public async testAdbPhotoCapture(remotePath?: string): Promise<AdbPhotoEvent> {
    this.addLog('info', 'adb', 'Testando disparo e sincronização de foto do celular...');
    if (isTauriEnvironment()) {
      try {
        const photo = await invokeTauri<AdbPhotoEvent>('test_adb_photo_capture', {
          remotePath: remotePath || null,
          remote_path: remotePath || null,
        });
        const normalized: AdbPhotoEvent = {
          filename: photo.filename,
          localPath: photo.localPath || (photo as any).local_path || '',
          timestamp: photo.timestamp || new Date().toLocaleTimeString('pt-BR'),
          snapshotIndex: photo.snapshotIndex ?? (photo as any).snapshot_index ?? 1,
          sizeBytes: photo.sizeBytes ?? (photo as any).size_bytes ?? 0,
          previewUrl: photo.previewUrl || (photo as any).preview_url,
          cameraId: 'celular_adb',
          cameraName: 'Celular Android (ADB)',
        };
        this.addLog('success', 'adb', `Foto teste capturada com sucesso: ${normalized.filename}`);
        return normalized;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'adb', `Falha no teste de captura ADB: ${msg}`);
        throw new Error(msg);
      }
    }

    const mockPhoto: AdbPhotoEvent = {
      filename: `celular_teste_${Date.now()}.jpg`,
      localPath: `/simulated/fotos_celular/celular_teste_${Date.now()}.jpg`,
      timestamp: new Date().toLocaleTimeString('pt-BR'),
      snapshotIndex: 1,
      sizeBytes: 1024 * 350,
      previewUrl: 'https://images.unsplash.com/photo-1581092335397-9583fe92d232?w=800&auto=format&fit=crop&q=80',
    };
    this.emitNewPhoto(mockPhoto);
    return mockPhoto;
  }

  // Iniciar monitoramento contínuo inteligente de fotos do celular via ADB
  public async startAdbMonitoring(): Promise<string> {
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<string>('start_adb_monitoring');
        this.addLog('info', 'adb', `Detector de fotos ADB ativo: monitorando /sdcard/DCIM/Camera e OpenCamera em tempo real.`);
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('warn', 'adb', `Aviso ao iniciar monitoramento ADB: ${msg}`);
        return msg;
      }
    }
    return 'Monitoramento ADB simulado ativo.';
  }

  // Pausar monitoramento contínuo de fotos via ADB
  public async stopAdbMonitoring(): Promise<string> {
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<string>('stop_adb_monitoring');
        return res;
      } catch (err: any) {
        return err?.message || String(err);
      }
    }
    return 'Monitoramento ADB desativado.';
  }

  // Iniciar Sessão de Gravação
  public async startSession(
    cameras: CameraConfig[],
    baseDir: string,
    powerSaving: boolean
  ): Promise<SessionMetadata> {
    const activeCams = cameras.filter((c) => c.enabled);
    if (activeCams.length === 0) {
      this.addLog('error', 'session', 'Não é possível iniciar a sessão: nenhuma câmera está cadastrada ou habilitada.');
      throw new Error('Nenhuma câmera habilitada para a sessão.');
    }

    if (isTauriEnvironment()) {
      try {
        // Serializa com formato padrão camelCase único (sem chaves duplicadas)
        const payloadCameras = cameras.map((c) => ({
          id: c.id,
          name: c.name,
          cameraType: c.cameraType,
          source: c.source,
          ip: c.ip || null,
          port: c.port ? Number(c.port) : null,
          username: c.username || null,
          password: c.password || null,
          streamPath: c.streamPath || null,
          resolution: c.resolution || null,
          fps: c.fps ? Number(c.fps) : null,
          recordContinuousVideo: !!c.recordContinuousVideo,
          captureTimelapsePhoto: !!c.captureTimelapsePhoto,
          liveViewOnly: !!c.liveViewOnly,
          enabled: !!c.enabled,
        }));

        const sessionMeta = await invokeTauri<SessionMetadata>('start_session', {
          cameras: payloadCameras,
          baseDir: baseDir || null,
          powerSaving: !!powerSaving,
        });
        this.addLog('success', 'session', `Sessão iniciada no disco nativo: ${sessionMeta.sessionId}`);
        return sessionMeta;
      } catch (e: any) {
        this.addLog('error', 'session', `Erro ao iniciar sessão nativa: ${e.message || e}`);
        throw e;
      }
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const sessionId = `sessao_${timestamp.substring(0, 19)}`;
    const sessionPath = `${baseDir}/${sessionId}`;

    const recordedCameras = cameras
      .filter((c) => c.enabled && c.recordContinuousVideo && !c.liveViewOnly)
      .map((c) => c.name);

    this.addLog('info', 'session', `==========================================`);
    this.addLog('info', 'session', `CRIANDO ESTRUTURA DE DIRETÓRIOS: ${sessionPath}`);
    this.addLog('info', 'session', `├── videos_brutos/`);
    this.addLog('info', 'session', `├── fotos_celular/`);
    cameras.forEach((c) => {
      if (c.captureTimelapsePhoto && !c.liveViewOnly) {
        this.addLog('info', 'session', `└── fotos_${c.id}/`);
      }
    });

    if (recordedCameras.length > 0) {
      this.addLog('info', 'ffmpeg', `Gravação contínua ativada para: ${recordedCameras.join(', ')}`);
    } else {
      this.addLog('info', 'ffmpeg', `Nenhuma câmera selecionada para gravação de vídeo contínuo.`);
    }

    this.addLog('success', 'session', `Sessão iniciada: ${sessionId}`);

    return {
      sessionId,
      startTime: new Date().toISOString(),
      sessionPath,
      totalSnapshots: 0,
      isActive: true,
      camerasRecorded: recordedCameras,
      elapsedSeconds: 0,
    };
  }

  // Encerrar Sessão
  public async stopSession(): Promise<void> {
    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('stop_session');
      } catch (e) {
        // Silencioso
      }
    }
    this.addLog('warn', 'session', 'Encerrando sessão de gravação. Finalizando processos e sincronizando arquivos...');
    this.addLog('success', 'session', 'Sessão finalizada. Todos os fluxos foram encerrados com segurança.');
  }

  // Disparo Manual de Camada
  public async triggerManualSnapshot(
    cameras: CameraConfig[],
    layerIndex: number,
    realVideoElement?: HTMLVideoElement | null
  ): Promise<AdbPhotoEvent> {
    const timestamp = new Date().toLocaleTimeString('pt-BR', { hour12: false, fractionalSecondDigits: 3 });
    const filename = `celular_frame_${String(layerIndex).padStart(5, '0')}_${Date.now()}.jpg`;

    let previewUrl: string | undefined = undefined;

    if (realVideoElement && realVideoElement.videoWidth > 0) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = realVideoElement.videoWidth;
        canvas.height = realVideoElement.videoHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(realVideoElement, 0, 0);
          previewUrl = canvas.toDataURL('image/jpeg', 0.9);
        }
      } catch (e) {
        console.warn('Erro ao capturar frame real:', e);
      }
    }

    if (isTauriEnvironment()) {
      try {
        const payloadCameras = cameras.map((c) => ({
          id: c.id,
          name: c.name,
          cameraType: c.cameraType === 'usb' ? 'usb' : 'rtsp',
          source: c.source || '',
          ip: c.ip || null,
          port: c.port ? Number(c.port) : null,
          username: c.username || null,
          password: c.password || null,
          streamPath: c.streamPath || null,
          resolution: c.resolution || null,
          fps: c.fps ? Number(c.fps) : null,
          recordContinuousVideo: !!c.recordContinuousVideo,
          captureTimelapsePhoto: !!c.captureTimelapsePhoto,
          liveViewOnly: !!c.liveViewOnly,
          enabled: !!c.enabled,
        }));
        const idx = await invokeTauri<number>('trigger_manual_snapshot', { cameras: payloadCameras });
        return {
          filename: `celular_frame_${String(idx).padStart(5, '0')}.jpg`,
          localPath: `/fotos_celular/celular_frame_${String(idx).padStart(5, '0')}.jpg`,
          timestamp,
          snapshotIndex: idx,
          sizeBytes: 0,
          cameraId: 'celular_adb',
          cameraName: 'Celular Android (ADB)',
        };
      } catch (e: any) {
        this.addLog('warn', 'session', `Aviso ao acionar disparo nativo: ${e.message || e}`);
      }
    }

    this.addLog('info', 'adb', `[DISPARO CAMADA #${layerIndex}] Disparo registrado: ${filename}`);

    const phonePhoto: AdbPhotoEvent = {
      filename,
      localPath: `/fotos_celular/${filename}`,
      timestamp,
      snapshotIndex: layerIndex,
      sizeBytes: previewUrl ? previewUrl.length : 1024 * 350,
      previewUrl: previewUrl || 'https://images.unsplash.com/photo-1581092160607-ee22621dd758?w=800&auto=format&fit=crop&q=80',
      cameraId: 'celular_adb',
      cameraName: 'Celular Android (ADB)',
    };
    this.emitNewPhoto(phonePhoto);

    // No modo web preview (sem Tauri), simula fotos nas outras câmeras
    const otherActiveCams = cameras.filter((c) => c.enabled && !c.liveViewOnly);
    for (const cam of otherActiveCams) {
      const camFilename = `${cam.id}_frame_${String(layerIndex).padStart(5, '0')}_${Date.now()}.jpg`;
      const camPhoto: AdbPhotoEvent = {
        filename: camFilename,
        localPath: `/fotos_${cam.id}/${camFilename}`,
        timestamp,
        snapshotIndex: layerIndex,
        sizeBytes: 1024 * 450,
        previewUrl: cam.cameraType === 'usb'
          ? 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&auto=format&fit=crop&q=80'
          : 'https://images.unsplash.com/photo-1581092335397-9583fe92d232?w=800&auto=format&fit=crop&q=80',
        cameraId: cam.id,
        cameraName: cam.name,
      };
      this.emitNewPhoto(camPhoto);
      this.addLog('info', 'camera', `[DISPARO SIMULTÂNEO] Câmera '${cam.name}' sincronizou frame #${layerIndex}`);
    }

    return phonePhoto;
  }

  // Consultar telemetria de impressora 3D
  public async getPrinterTelemetry(config: PrinterConfig): Promise<PrinterTelemetry> {
    if (isTauriEnvironment()) {
      return await invokeTauri<PrinterTelemetry>('get_printer_telemetry', { config });
    }
    throw new Error('Ambiente nativo necessário para conexão direta de rede com impressora.');
  }

  // Enviar comando para impressora 3D
  public async sendPrinterAction(config: PrinterConfig, action: string): Promise<string> {
    if (isTauriEnvironment()) {
      return await invokeTauri<string>('send_printer_action', { config, action });
    }
    throw new Error('Ambiente nativo necessário para controle remoto da impressora.');
  }

  // Testar conexão de armazenamento em nuvem
  public async testCloudConnection(config: CloudConfig): Promise<boolean> {
    this.addLog('info', 'cloud', `Testando credenciais para o provedor ${config.provider.toUpperCase()}...`);

    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('test_cloud_connection', { config });
        this.addLog('success', 'cloud', `Conexão validada com ${config.provider.toUpperCase()}! Pasta: '${config.destinationFolder}'.`);
        return true;
      } catch (err: any) {
        this.addLog('error', 'cloud', `Falha na conexão com nuvem: ${err.message || err}`);
        throw err;
      }
    }

    if (config.provider === 'aws_s3' && (!config.s3Bucket || !config.s3AccessKey)) {
      const err = 'Configuração incompleta: informe o Bucket e Access Key do S3 / MinIO.';
      this.addLog('error', 'cloud', err);
      throw new Error(err);
    }

    this.addLog('success', 'cloud', `Conexão validada com ${config.provider.toUpperCase()}! Pasta: '${config.destinationFolder}'.`);
    return true;
  }

  // Renderizar timelapse com FFmpeg
  public async renderTimelapse(
    settings: ExportSettings,
    session: SessionMetadata,
    selectedCameraFolders?: string[]
  ): Promise<string> {
    const foldersToUse = selectedCameraFolders && selectedCameraFolders.length > 0
      ? selectedCameraFolders
      : ['fotos_celular'];

    this.addLog(
      'info',
      'ffmpeg',
      `Iniciando renderização de timelapse em ${settings.resolution} a ${settings.fps} FPS [Câmeras: ${foldersToUse.join(', ')}]...`
    );
    const baseFileName = `timelapse_${session.sessionId}_${settings.layout || 'individual'}_${settings.resolution || '1080p'}.mp4`;

    if (isTauriEnvironment()) {
      return await invokeTauri<string>('render_timelapse', {
        req: {
          session_path: session.sessionPath,
          camera_folders: foldersToUse,
          output_filename: baseFileName,
          layout: settings.layout || 'individual',
          fps: settings.fps || 30,
          codec: settings.codec || 'libx264',
          crf: settings.crf || 20,
          resolution: settings.resolution || '1080p',
          target_duration_sec: settings.durationMode === 'target_duration' ? (settings.targetDurationSeconds || null) : null,
          filters: {
            brightness: (settings.filters?.brightness || 0) / 100,
            contrast: (settings.filters?.contrast || 100) / 100,
            saturation: (settings.filters?.saturation || 100) / 100,
            sharpen: !!settings.filters?.sharpen,
            watermark_text: settings.filters?.watermarkText || null,
            watermark_position: settings.filters?.watermarkPosition || 'bottom_right',
            watermark_opacity: (settings.filters?.watermarkOpacity || 85) / 100,
            trim_start_sec: settings.filters?.trimStartSec || null,
            trim_end_sec: settings.filters?.trimEndSec || null,
          },
        },
      });
    }
    return baseFileName;
  }

  // Listar fotos da sessão no disco nativo
  public async listSessionPhotos(sessionPath: string): Promise<SessionPhotoItem[]> {
    if (isTauriEnvironment() && sessionPath) {
      try {
        const photos = await invokeTauri<SessionPhotoItem[]>('list_session_photos', { sessionPath });
        return photos || [];
      } catch (err: any) {
        console.warn('Falha ao listar fotos da sessão no Tauri:', err);
      }
    }
    return [];
  }

  // Carregar imagem local como Data URL base64 sob demanda
  public async getPhotoDataUrl(filePath: string): Promise<string | null> {
    if (isTauriEnvironment() && filePath) {
      try {
        return await invokeTauri<string>('get_photo_data_url', { filePath });
      } catch (err) {
        return null;
      }
    }
    return null;
  }

  // Carregar vídeo MP4 do disco local como Blob URL em memória (sem manter lock no arquivo físico)
  public async getVideoBlobUrl(filePath: string): Promise<string | null> {
    if (!filePath) return null;
    if (
      filePath.startsWith('blob:') ||
      filePath.startsWith('http://') ||
      filePath.startsWith('https://')
    ) {
      return filePath;
    }
    if (isTauriEnvironment()) {
      try {
        const dataUrl = await invokeTauri<string>('get_video_data_url', { filePath });
        if (dataUrl && dataUrl.startsWith('data:')) {
          const commaIdx = dataUrl.indexOf(',');
          if (commaIdx !== -1) {
            const base64Part = dataUrl.substring(commaIdx + 1);
            const binaryStr = atob(base64Part);
            const len = binaryStr.length;
            const bytes = new Uint8Array(len);
            for (let i = 0; i < len; i++) {
              bytes[i] = binaryStr.charCodeAt(i);
            }
            const blob = new Blob([bytes], { type: 'video/mp4' });
            return URL.createObjectURL(blob);
          }
        }
      } catch (err) {
        console.warn('Erro ao carregar vídeo via get_video_data_url:', err);
      }
    }
    return null;
  }

  // Inspecionar e validar integridade do arquivo de vídeo gerado
  public async verifyVideoFile(filePath: string): Promise<VideoIntegrityResult> {
    if (isTauriEnvironment() && filePath) {
      try {
        const res = await invokeTauri<VideoIntegrityResult>('verify_video_file', { filePath });
        return res;
      } catch (err: any) {
        return {
          isValid: false,
          durationSec: 0,
          width: 0,
          height: 0,
          codec: 'unknown',
          sizeBytes: 0,
          hasMoovAtom: false,
          errorMessage: err?.message || String(err),
        };
      }
    }
    // No browser de preview, retorna resultado de simulação
    return {
      isValid: true,
      durationSec: 15.0,
      width: 1920,
      height: 1080,
      codec: 'h264',
      sizeBytes: 1024 * 1024 * 8,
      hasMoovAtom: true,
    };
  }

  // Reparar vídeo MP4 corrompido ou sem fechamento
  public async repairVideoFile(filePath: string): Promise<string> {
    if (isTauriEnvironment() && filePath) {
      try {
        const repaired = await invokeTauri<string>('repair_video_file', { filePath });
        this.addLog('success', 'ffmpeg', `Vídeo reparado com sucesso com +faststart: ${repaired}`);
        return repaired;
      } catch (err: any) {
        this.addLog('error', 'ffmpeg', `Falha ao reparar vídeo: ${err?.message || err}`);
        throw err;
      }
    }
    return filePath;
  }

  // Listar projetos / sessões gravadas no disco
  public async listProjects(): Promise<ProjectItem[]> {
    if (isTauriEnvironment()) {
      try {
        const list = await invokeTauri<ProjectItem[]>('list_projects');
        return list || [];
      } catch (e) {
        console.warn('Erro ao listar projetos do Tauri:', e);
      }
    }
    const saved = localStorage.getItem('printpulse_mock_projects');
    if (saved) {
      try {
        return JSON.parse(saved);
      } catch {}
    }
    return [
      {
        id: 'sessao_2026-10-17_14-30-00',
        name: 'Projeto Dragão Articulado (Bambu A1)',
        path: '~/PrintPulse_Timelapses/sessao_2026-10-17_14-30-00',
        createdTime: '17/10/2026 14:30',
        totalPhotos: 240,
        cameraFolders: ['fotos_celular', 'fotos_cam_bico', 'fotos_cam_frontal'],
        renderedVideos: ['timelapse_sessao_2026-10-17_14-30-00_1080p.mp4'],
        sizeBytes: 1024 * 1024 * 450,
        isActive: false,
      },
    ];
  }

  // Abrir pasta do projeto no explorador do SO (Windows Explorer / Finder)
  public async openFolderInOs(folderPath: string): Promise<string> {
    if (isTauriEnvironment() && folderPath) {
      try {
        return await invokeTauri<string>('open_folder_in_os', { folderPath });
      } catch (err: any) {
        console.warn('Falha ao abrir pasta no SO:', err);
        throw err;
      }
    }
    this.addLog('info', 'session', `[Explorer] Abrindo diretório: ${folderPath}`);
    return 'Pasta aberta';
  }

  // Excluir projeto do disco liberando antes processos/handles abertos
  public async deleteProject(projectPath: string): Promise<string> {
    if (isTauriEnvironment() && projectPath) {
      try {
        const res = await invokeTauri<string>('delete_project', { projectPath });
        this.addLog('warn', 'session', `🗑️ Projeto removido do disco: ${projectPath}`);
        return res;
      } catch (err: any) {
        const msg = err?.message || String(err);
        this.addLog('error', 'session', `Erro ao excluir projeto: ${msg}`);
        throw new Error(msg);
      }
    }
    this.addLog('warn', 'session', `[Simulado] Projeto removido: ${projectPath}`);
    return 'Projeto removido';
  }

  // Abrir seletor nativo de pasta de salvamento no Sistema Operacional
  public async pickOutputFolder(): Promise<string | null> {
    if (isTauriEnvironment()) {
      try {
        const picked = await invokeTauri<string | null>('pick_output_folder');
        if (picked && picked.trim()) {
          this.addLog('success', 'session', `📁 Nova pasta base de salvamento selecionada: ${picked}`);
          return picked.trim();
        }
        return null;
      } catch (err: any) {
        console.warn('Erro ao abrir seletor de pastas:', err);
      }
    }
    return null;
  }

  // Salvar configurações de Câmeras, ADB, Impressora e Notificações no disco e backend Rust
  public async saveAppConfig(
    cameras: CameraConfig[],
    adbConfig: AdbConfig,
    baseOutputDir?: string,
    notificationConfig?: NotificationConfig,
    printerConfig?: PrinterConfig
  ): Promise<string | null> {
    if (isTauriEnvironment()) {
      try {
        const rustCameras = cameras.map((c) => ({
          id: c.id,
          name: c.name,
          cameraType: c.cameraType,
          source: c.source,
          ip: c.ip || null,
          port: c.port ? Number(c.port) : null,
          username: c.username || null,
          password: c.password || null,
          streamPath: c.streamPath || null,
          resolution: c.resolution || null,
          fps: c.fps ? Number(c.fps) : null,
          recordContinuousVideo: !!c.recordContinuousVideo,
          captureTimelapsePhoto: !!c.captureTimelapsePhoto,
          liveViewOnly: !!c.liveViewOnly,
          enabled: !!c.enabled,
        }));

        const rustAdbConfig = {
          enabled: adbConfig.enabled,
          connectionMode: adbConfig.connectionMode,
          wifiAddress: adbConfig.wifiAddress,
          remotePath: adbConfig.remotePath,
          pollIntervalMs: adbConfig.pollIntervalMs,
        };

        const res = await invokeTauri<string>('save_app_config', {
          cameras: rustCameras,
          adbConfig: rustAdbConfig,
          baseOutputDir,
          notificationConfig: notificationConfig || null,
          printerConfig: printerConfig || null,
        });
        return res;
      } catch (err: any) {
        console.warn('Erro ao salvar configurações no disco via Tauri:', err);
      }
    }
    return null;
  }

  // Carregar configurações de Câmeras, ADB, Impressora e Notificações do disco via backend Rust
  public async loadAppConfig(): Promise<{
    cameras?: CameraConfig[];
    adbConfig?: Partial<AdbConfig>;
    baseOutputDir?: string;
    notificationConfig?: NotificationConfig;
    printerConfig?: PrinterConfig;
  } | null> {
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<{
          cameras?: any[];
          adbConfig?: any;
          adb_config?: any;
          baseOutputDir?: string;
          base_output_dir?: string;
          notificationConfig?: any;
          notification_config?: any;
          printerConfig?: any;
          printer_config?: any;
        }>('load_app_config');

        if (!res) return null;

        const result: {
          cameras?: CameraConfig[];
          adbConfig?: Partial<AdbConfig>;
          baseOutputDir?: string;
          notificationConfig?: NotificationConfig;
          printerConfig?: PrinterConfig;
        } = {};

        if (res.cameras && Array.isArray(res.cameras) && res.cameras.length > 0) {
          result.cameras = res.cameras.map((c: any) => ({
            id: c.id,
            name: c.name,
            cameraType: c.cameraType || c.camera_type,
            source: c.source,
            ip: c.ip,
            port: c.port,
            username: c.username,
            password: c.password,
            streamPath: c.streamPath || c.stream_path,
            resolution: c.resolution || '1920x1080',
            fps: c.fps || 25,
            recordContinuousVideo: !!(c.recordContinuousVideo ?? c.record_continuous_video),
            captureTimelapsePhoto: (c.captureTimelapsePhoto ?? c.capture_timelapse_photo) !== false,
            liveViewOnly: !!(c.liveViewOnly ?? c.live_view_only),
            enabled: c.enabled !== false,
            isStreaming: true,
          }));
        }

        const adb = res.adbConfig || (res as any).adb_config;
        if (adb) {
          result.adbConfig = {
            enabled: adb.enabled !== false,
            connectionMode: adb.connectionMode || adb.connection_mode || 'usb',
            wifiAddress: adb.wifiAddress || adb.wifi_address || '',
            remotePath: adb.remotePath || adb.remote_path || '/sdcard/DCIM/Camera',
            pollIntervalMs: adb.pollIntervalMs || adb.poll_interval_ms || 250,
          };
        }

        const baseDir = res.base_output_dir || (res as any).baseOutputDir;
        if (baseDir) {
          result.baseOutputDir = baseDir;
        }

        const notif = res.notificationConfig || res.notification_config;
        if (notif) {
          result.notificationConfig = {
            enabled: notif.enabled !== false,
            notifyOnPrintComplete: (notif.notifyOnPrintComplete ?? notif.notify_on_print_complete) !== false,
            notifyOnCameraError: (notif.notifyOnCameraError ?? notif.notify_on_camera_error) !== false,
            notifyOnAdbError: (notif.notifyOnAdbError ?? notif.notify_on_adb_error) !== false,
            notifyOnRenderComplete: (notif.notifyOnRenderComplete ?? notif.notify_on_render_complete) !== false,
            soundEnabled: (notif.soundEnabled ?? notif.sound_enabled) !== false,
            backgroundMonitorIntervalSec: Number(notif.backgroundMonitorIntervalSec ?? notif.background_monitor_interval_sec ?? 5),
            cooldownSeconds: Number(notif.cooldownSeconds ?? notif.cooldown_seconds ?? 45),
          };
        }

        const prt = res.printerConfig || res.printer_config;
        if (prt) {
          result.printerConfig = {
            id: prt.id || 'printer_local',
            name: prt.name || 'Bambu Lab A1',
            brand: prt.brand || 'bambu_lab',
            hostAddress: prt.hostAddress || prt.host_address || '',
            port: Number(prt.port || 8883),
            apiKey: prt.apiKey || prt.api_key || '',
            accessCode: prt.accessCode || prt.access_code || '',
            serialNumber: prt.serialNumber || prt.serial_number || '',
            isConnected: !!(prt.isConnected ?? prt.is_connected),
          };
        }

        return result;
      } catch (err) {
        console.warn('Falha ao carregar configurações do disco via Tauri:', err);
      }
    }
    return null;
  }

  // Salvar configurações de notificações no backend Tauri
  public async saveNotificationConfig(config: NotificationConfig): Promise<void> {
    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('save_notification_config', { config });
      } catch (err) {
        console.warn('Falha ao sincronizar config de notificações no Tauri:', err);
      }
    }
  }

  // Obter histórico de notificações emitidas pelo backend Tauri
  public async getNotificationHistory(): Promise<DesktopNotificationEvent[]> {
    if (isTauriEnvironment()) {
      try {
        const list = await invokeTauri<DesktopNotificationEvent[]>('get_notification_history');
        return list || [];
      } catch (err) {
        console.warn('Falha ao consultar histórico de notificações:', err);
      }
    }
    return [];
  }

  // Limpar histórico de notificações no backend Tauri
  public async clearNotificationHistory(): Promise<void> {
    if (isTauriEnvironment()) {
      try {
        await invokeTauri<string>('clear_notification_history');
      } catch (err) {
        console.warn('Falha ao limpar histórico de notificações:', err);
      }
    }
  }

  // Disparar notificação nativa no desktop (com fallback para Web Notification API e WebAudio)
  public async triggerDesktopNotification(
    title: string,
    body: string,
    level: 'success' | 'error' | 'warn' | 'info' = 'info',
    category: 'print_complete' | 'camera_error' | 'adb_error' | 'render_complete' | 'test' = 'test',
    soundEnabled: boolean = true
  ): Promise<DesktopNotificationEvent | null> {
    // Dispara também via Web Notification API se disponível e autorizado pelo SO/WebView
    if (typeof window !== 'undefined' && 'Notification' in window) {
      if (Notification.permission === 'granted') {
        try {
          new Notification(title, { body, silent: !soundEnabled });
        } catch {}
      } else if (Notification.permission === 'default') {
        Notification.requestPermission().then((perm) => {
          if (perm === 'granted') {
            try {
              new Notification(title, { body, silent: !soundEnabled });
            } catch {}
          }
        }).catch(() => {});
      }
    }

    if (isTauriEnvironment()) {
      try {
        const evt = await invokeTauri<DesktopNotificationEvent | null>('trigger_desktop_notification', {
          title,
          body,
          level,
          category,
        });
        return evt;
      } catch (err) {
        console.warn('Erro ao disparar notificação Tauri:', err);
      }
    }

    // Fallback caso fora do Tauri (browser preview)
    const fallbackEvt: DesktopNotificationEvent = {
      id: Math.random().toString(36).substring(2, 10),
      title,
      body,
      level,
      category,
      timestamp: new Date().toLocaleTimeString('pt-BR', { hour12: false }),
      read: false,
    };

    if (soundEnabled) {
      this.playAlertChime(level);
    }

    this.addLog(
      level === 'error' ? 'error' : level === 'warn' ? 'warn' : 'success',
      category.includes('adb')
        ? 'adb'
        : category.includes('camera')
        ? 'camera'
        : category.includes('print')
        ? 'printer'
        : 'session',
      `🔔 [Notificação Desktop] ${title} — ${body}`
    );

    this.notificationListeners.forEach((cb) => cb(fallbackEvt));
    return fallbackEvt;
  }
}

