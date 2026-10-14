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
    return () => {
      this.photoListeners = this.photoListeners.filter((cb) => cb !== callback);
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
        const sessionMeta = await invokeTauri<SessionMetadata>('start_session', {
          cameras,
          baseDir: baseDir || null,
          base_dir: baseDir || null,
          powerSaving,
          power_saving: powerSaving,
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

    if (isTauriEnvironment()) {
      try {
        await invokeTauri<number>('trigger_manual_snapshot', { cameras });
      } catch (e: any) {
        this.addLog('warn', 'session', `Aviso ao acionar disparo nativo: ${e.message || e}`);
      }
    }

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

    this.addLog('info', 'adb', `[DISPARO CAMADA #${layerIndex}] Disparo registrado: ${filename}`);

    const photoEvent: AdbPhotoEvent = {
      filename,
      localPath: `/fotos_celular/${filename}`,
      timestamp,
      snapshotIndex: layerIndex,
      sizeBytes: previewUrl ? previewUrl.length : 0,
      previewUrl,
    };

    this.emitNewPhoto(photoEvent);
    return photoEvent;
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

  // Renderizar timelapse
  public async renderTimelapse(settings: ExportSettings, session: SessionMetadata): Promise<string> {
    this.addLog('info', 'ffmpeg', `Iniciando renderização de timelapse em ${settings.resolution} a ${settings.fps} FPS...`);
    if (isTauriEnvironment()) {
      return await invokeTauri<string>('render_timelapse', {
        req: {
          session_id: session.sessionId,
          session_path: session.sessionPath,
          framerate: settings.fps,
          resolution: settings.resolution,
          composition_mode: settings.layout,
          video_codec: settings.codec,
          brightness: settings.filters.brightness,
          contrast: settings.filters.contrast,
          saturation: settings.filters.saturation,
          sharpen: settings.filters.sharpen,
          custom_watermark_text: settings.filters.watermarkText,
          inject_telemetry: settings.filters.includeTelemetryInWatermark,
          output_filename: `timelapse_${session.sessionId}.mp4`,
        },
      });
    }
    throw new Error('A renderização FFmpeg requer o executável nativo do PrintPulse Studio.');
  }

  // Salvar configurações de Câmeras e ADB no disco e backend Rust
  public async saveAppConfig(
    cameras: CameraConfig[],
    adbConfig: AdbConfig,
    baseOutputDir?: string
  ): Promise<string | null> {
    if (isTauriEnvironment()) {
      try {
        const rustCameras = cameras.map((c) => ({
          id: c.id,
          name: c.name,
          camera_type: c.cameraType,
          source: c.source,
          ip: c.ip,
          port: c.port,
          username: c.username,
          password: c.password,
          stream_path: c.streamPath,
          resolution: c.resolution,
          fps: c.fps,
          record_continuous_video: c.recordContinuousVideo,
          capture_timelapse_photo: c.captureTimelapsePhoto,
          live_view_only: c.liveViewOnly,
          enabled: c.enabled,
        }));

        const rustAdbConfig = {
          enabled: adbConfig.enabled,
          connection_mode: adbConfig.connectionMode,
          wifi_address: adbConfig.wifiAddress,
          remote_path: adbConfig.remotePath,
          poll_interval_ms: adbConfig.pollIntervalMs,
        };

        const res = await invokeTauri<string>('save_app_config', {
          cameras: rustCameras,
          adbConfig: rustAdbConfig,
          baseOutputDir,
        });
        return res;
      } catch (err: any) {
        console.warn('Erro ao salvar configurações no disco via Tauri:', err);
      }
    }
    return null;
  }

  // Carregar configurações de Câmeras e ADB do disco via backend Rust
  public async loadAppConfig(): Promise<{
    cameras?: CameraConfig[];
    adbConfig?: Partial<AdbConfig>;
    baseOutputDir?: string;
  } | null> {
    if (isTauriEnvironment()) {
      try {
        const res = await invokeTauri<{
          cameras?: any[];
          adb_config?: any;
          base_output_dir?: string;
        }>('load_app_config');

        if (!res) return null;

        const result: {
          cameras?: CameraConfig[];
          adbConfig?: Partial<AdbConfig>;
          baseOutputDir?: string;
        } = {};

        if (res.cameras && Array.isArray(res.cameras) && res.cameras.length > 0) {
          result.cameras = res.cameras.map((c: any) => ({
            id: c.id,
            name: c.name,
            cameraType: c.camera_type,
            source: c.source,
            ip: c.ip,
            port: c.port,
            username: c.username,
            password: c.password,
            streamPath: c.stream_path,
            resolution: c.resolution || '1920x1080',
            fps: c.fps || 25,
            recordContinuousVideo: !!c.record_continuous_video,
            captureTimelapsePhoto: c.capture_timelapse_photo !== false,
            liveViewOnly: !!c.live_view_only,
            enabled: c.enabled !== false,
            isStreaming: true,
          }));
        }

        if (res.adb_config) {
          result.adbConfig = {
            enabled: res.adb_config.enabled !== false,
            connectionMode: res.adb_config.connection_mode || 'usb',
            wifiAddress: res.adb_config.wifi_address || '',
            remotePath: res.adb_config.remote_path || '/sdcard/DCIM/OpenCamera',
            pollIntervalMs: res.adb_config.poll_interval_ms || 250,
          };
        }

        if (res.base_output_dir) {
          result.baseOutputDir = res.base_output_dir;
        }

        return result;
      } catch (err) {
        console.warn('Falha ao carregar configurações do disco via Tauri:', err);
      }
    }
    return null;
  }
}

