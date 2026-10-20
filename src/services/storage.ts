import { CameraConfig, AdbConfig, PrinterConfig, CloudConfig, NotificationConfig } from '../types';

export const STORAGE_KEYS = {
  CAMERAS: 'printpulse_cameras',
  ADB_CONFIG: 'printpulse_adb_config',
  ADB_LAST_IP: 'printpulse_adb_last_ip',
  PRINTER_CONFIG: 'printpulse_printer_config',
  BASE_OUTPUT_DIR: 'printpulse_base_output_dir',
  CLOUD_CONFIG: 'printpulse_cloud_config',
  NOTIFICATION_CONFIG: 'printpulse_notification_config',
  LAST_SAVED: 'printpulse_last_saved',
} as const;

export interface AppStoredConfig {
  cameras: CameraConfig[];
  adbConfig: AdbConfig;
  printerConfig?: PrinterConfig;
  baseOutputDir?: string;
  cloudConfig?: CloudConfig;
  notificationConfig?: NotificationConfig;
  lastSavedAt?: string;
}

export class ConfigStorage {
  /**
   * Salva o IP do ADB isoladamente para garantia permanente
   */
  public static saveAdbIp(ip: string): void {
    if (!ip || !ip.trim()) return;
    try {
      localStorage.setItem(STORAGE_KEYS.ADB_LAST_IP, ip.trim());
    } catch (e) {
      console.warn('Falha ao salvar IP ADB:', e);
    }
  }

  /**
   * Recupera o último IP do ADB salvo
   */
  public static getLastAdbIp(): string {
    try {
      return localStorage.getItem(STORAGE_KEYS.ADB_LAST_IP) || '';
    } catch {
      return '';
    }
  }

  /**
   * Salva as configurações de Câmeras no localStorage
   */
  public static saveCameras(cameras: CameraConfig[]): void {
    try {
      localStorage.setItem(STORAGE_KEYS.CAMERAS, JSON.stringify(cameras));
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar câmeras no localStorage:', e);
    }
  }

  /**
   * Carrega câmeras salvas do localStorage
   */
  public static loadCameras(): CameraConfig[] {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.CAMERAS);
      if (data) {
        const parsed = JSON.parse(data);
        if (Array.isArray(parsed)) {
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Falha ao carregar câmeras do localStorage:', e);
    }
    return [];
  }

  /**
   * Salva as configurações do ADB no localStorage
   */
  public static saveAdbConfig(config: AdbConfig): void {
    try {
      const resolvedIp = (config.wifiAddress || '').trim() || this.getLastAdbIp();
      if (resolvedIp) {
        this.saveAdbIp(resolvedIp);
      }

      // Salva preservando dados de configuração sem travar status de conexão transitório
      const toStore: AdbConfig = {
        enabled: config.enabled ?? true,
        connectionMode: config.connectionMode || 'usb',
        wifiAddress: resolvedIp,
        remotePath: config.remotePath || '/sdcard/DCIM/OpenCamera',
        pollIntervalMs: config.pollIntervalMs || 250,
        isConnected: false,
        deviceModel: config.deviceModel,
        serial: config.serial,
        batteryLevel: config.batteryLevel,
      };
      localStorage.setItem(STORAGE_KEYS.ADB_CONFIG, JSON.stringify(toStore));
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar ADB no localStorage:', e);
    }
  }

  /**
   * Carrega configuração do ADB salva no localStorage
   */
  public static loadAdbConfig(defaultConfig: AdbConfig): AdbConfig {
    try {
      const savedIp = this.getLastAdbIp();
      const data = localStorage.getItem(STORAGE_KEYS.ADB_CONFIG);
      if (data) {
        const parsed = JSON.parse(data);
        return {
          ...defaultConfig,
          ...parsed,
          wifiAddress: (parsed.wifiAddress || '').trim() || savedIp || defaultConfig.wifiAddress,
          isConnected: false, // Inicializa desconectado até novo teste
        };
      }
      if (savedIp) {
        return {
          ...defaultConfig,
          wifiAddress: savedIp,
        };
      }
    } catch (e) {
      console.warn('Falha ao carregar ADB do localStorage:', e);
    }
    return defaultConfig;
  }

  /**
   * Salva configurações de impressora
   */
  public static savePrinterConfig(config: PrinterConfig): void {
    try {
      const toStore: PrinterConfig = {
        ...config,
        isConnected: false,
      };
      localStorage.setItem(STORAGE_KEYS.PRINTER_CONFIG, JSON.stringify(toStore));
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar impressora no localStorage:', e);
    }
  }

  /**
   * Carrega configurações de impressora
   */
  public static loadPrinterConfig(defaultConfig: PrinterConfig): PrinterConfig {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.PRINTER_CONFIG);
      if (data) {
        return {
          ...defaultConfig,
          ...JSON.parse(data),
          isConnected: false,
        };
      }
    } catch (e) {
      console.warn('Falha ao carregar impressora do localStorage:', e);
    }
    return defaultConfig;
  }

  /**
   * Salva pasta de saída
   */
  public static saveBaseOutputDir(dir: string): void {
    try {
      localStorage.setItem(STORAGE_KEYS.BASE_OUTPUT_DIR, dir);
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar pasta de saída no localStorage:', e);
    }
  }

  /**
   * Carrega pasta de saída
   */
  public static loadBaseOutputDir(defaultDir: string): string {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.BASE_OUTPUT_DIR);
      if (data && data.trim()) {
        return data;
      }
    } catch (e) {
      console.warn('Falha ao carregar pasta de saída:', e);
    }
    return defaultDir;
  }

  /**
   * Salva configuração da Nuvem
   */
  public static saveCloudConfig(config: CloudConfig): void {
    try {
      localStorage.setItem(STORAGE_KEYS.CLOUD_CONFIG, JSON.stringify(config));
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar nuvem no localStorage:', e);
    }
  }

  /**
   * Carrega configuração da Nuvem
   */
  public static loadCloudConfig(defaultConfig: CloudConfig): CloudConfig {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.CLOUD_CONFIG);
      if (data) {
        return {
          ...defaultConfig,
          ...JSON.parse(data),
          isConnected: false,
        };
      }
    } catch (e) {
      console.warn('Falha ao carregar nuvem do localStorage:', e);
    }
    return defaultConfig;
  }

  /**
   * Salva configurações de Notificações Desktop
   */
  public static saveNotificationConfig(config: NotificationConfig): void {
    try {
      localStorage.setItem(STORAGE_KEYS.NOTIFICATION_CONFIG, JSON.stringify(config));
      this.touchLastSaved();
    } catch (e) {
      console.warn('Falha ao salvar notificações no localStorage:', e);
    }
  }

  /**
   * Carrega configurações de Notificações Desktop
   */
  public static loadNotificationConfig(defaultConfig: NotificationConfig): NotificationConfig {
    try {
      const data = localStorage.getItem(STORAGE_KEYS.NOTIFICATION_CONFIG);
      if (data) {
        return {
          ...defaultConfig,
          ...JSON.parse(data),
        };
      }
    } catch (e) {
      console.warn('Falha ao carregar notificações do localStorage:', e);
    }
    return defaultConfig;
  }

  /**
   * Timestamp do último salvamento
   */
  public static touchLastSaved(): string {
    const now = new Date().toLocaleTimeString('pt-BR');
    try {
      localStorage.setItem(STORAGE_KEYS.LAST_SAVED, now);
    } catch (_) {}
    return now;
  }

  public static getLastSaved(): string | null {
    try {
      return localStorage.getItem(STORAGE_KEYS.LAST_SAVED);
    } catch (_) {
      return null;
    }
  }

  /**
   * Exporta arquivo de backup JSON com todas as configurações
   */
  public static exportConfig(config: AppStoredConfig): void {
    const fullData: AppStoredConfig = {
      ...config,
      lastSavedAt: new Date().toISOString(),
    };
    const jsonStr = JSON.stringify(fullData, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `printpulse_config_${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  /**
   * Importa arquivo de configuração JSON
   */
  public static async importConfig(file: File): Promise<AppStoredConfig> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        try {
          const content = e.target?.result as string;
          const parsed = JSON.parse(content) as AppStoredConfig;
          resolve(parsed);
        } catch (err) {
          reject(new Error('O arquivo selecionado não é um JSON de configuração válido.'));
        }
      };
      reader.onerror = () => reject(new Error('Erro ao ler o arquivo selecionado.'));
      reader.readAsText(file);
    });
  }
}
