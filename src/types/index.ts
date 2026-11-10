export type CameraType = 'rtsp' | 'usb';

export interface CameraConfig {
  id: string;
  name: string;
  cameraType: CameraType;
  source: string; // URL RTSP ou /dev/video0 / DirectShow
  ip?: string;
  port?: number;
  username?: string;
  password?: string;
  streamPath?: string;
  resolution?: string;
  fps?: number;
  // Gestão Seletiva de Gravação (Anti-lotar disco)
  recordContinuousVideo: boolean;
  captureTimelapsePhoto: boolean;
  liveViewOnly: boolean;
  enabled: boolean;
  isStreaming?: boolean;
}

export interface AdbConfig {
  enabled: boolean;
  connectionMode: 'usb' | 'wifi';
  wifiAddress: string;
  remotePath: string;
  pollIntervalMs: number;
  isConnected: boolean;
  deviceModel?: string;
  serial?: string;
  batteryLevel?: number;
}

export interface SessionMetadata {
  sessionId: string;
  startTime: string;
  sessionPath: string;
  totalSnapshots: number;
  isActive: boolean;
  camerasRecorded: string[];
  elapsedSeconds: number;
}

export type PrinterBrand = 'bambu_lab' | 'prusa' | 'creality' | 'moonraker_klipper' | 'octoprint';

export interface PrinterConfig {
  id: string;
  name: string;
  brand: PrinterBrand;
  hostAddress: string;
  port: number;
  apiKey?: string;
  accessCode?: string;
  serialNumber?: string;
  isConnected: boolean;
}

export interface PrinterTelemetry {
  state: 'PRINTING' | 'PAUSED' | 'IDLE' | 'FINISHED' | 'ERROR';
  printProgress: number; // 0 - 100
  currentLayer: number;
  totalLayers: number;
  nozzleTemp: number;
  nozzleTarget: number;
  bedTemp: number;
  bedTarget: number;
  chamberTemp?: number;
  printSpeedPct: number;
  remainingTimeSeconds: number;
  currentFile: string;
  filamentType: string;
  lightOn: boolean;
}

export type CompositionLayout = 'individual' | 'split_screen' | 'multi_cam_grid' | 'pip';

export interface VideoEditFilters {
  brightness: number; // -1.0 a 1.0 (0.0 padrão)
  contrast: number;   // 0.0 a 3.0 (1.0 padrão)
  saturation: number; // 0.0 a 3.0 (1.0 padrão)
  sharpen: boolean;
  watermarkText: string;
  watermarkPosition: 'top_left' | 'top_right' | 'bottom_left' | 'bottom_right';
  watermarkOpacity: number;
  includeTelemetryInWatermark: boolean;
  trimStartSec?: number;
  trimEndSec?: number;
}

export interface ExportSettings {
  layout: CompositionLayout;
  fps: 24 | 30 | 60;
  durationMode: 'fixed_fps' | 'target_duration';
  targetDurationSeconds: number;
  resolution: '1080p' | '2k' | '4k' | 'original';
  codec: 'libx264' | 'libx265';
  crf: number; // 18 - 28
  outputFormat: 'mp4' | 'mkv';
  filters: VideoEditFilters;
}

export type CloudProvider = 'aws_s3' | 'google_drive' | 'dropbox';

export interface CloudConfig {
  enabled: boolean;
  provider: CloudProvider;
  autoUploadOnSessionEnd: boolean;
  uploadVideos: boolean;
  uploadPhotos: boolean;
  s3Bucket?: string;
  s3Region?: string;
  s3Endpoint?: string;
  s3AccessKey?: string;
  s3SecretKey?: string;
  oauthToken?: string;
  destinationFolder: string;
  isConnected: boolean;
}

export interface CloudUploadTask {
  taskId: string;
  filename: string;
  fileSizeBytes: number;
  uploadedBytes: number;
  progressPct: number;
  status: 'QUEUED' | 'UPLOADING' | 'COMPLETED' | 'FAILED';
  provider: CloudProvider;
  remoteUrl?: string;
  timestamp: string;
}

export interface LogEvent {
  id: string;
  timestamp: string;
  level: 'info' | 'warn' | 'success' | 'error';
  category: 'adb' | 'ffmpeg' | 'camera' | 'printer' | 'cloud' | 'session';
  message: string;
}

export interface AdbPhotoEvent {
  filename: string;
  localPath: string;
  timestamp: string;
  snapshotIndex: number;
  sizeBytes: number;
  previewUrl?: string;
  cameraId?: string;
  cameraName?: string;
}

export interface CameraPhotoEvent {
  cameraId: string;
  cameraName: string;
  filename: string;
  localPath: string;
  timestamp: string;
  snapshotIndex: number;
  sizeBytes: number;
  previewUrl?: string;
}

export interface SessionPhotoItem {
  cameraId: string;
  filename: string;
  fullPath: string;
  sizeBytes: number;
  modifiedTimestamp: number;
  previewUrl?: string;
  isValid: boolean;
}

export interface VideoIntegrityResult {
  isValid: boolean;
  durationSec: number;
  width: number;
  height: number;
  codec: string;
  sizeBytes: number;
  hasMoovAtom: boolean;
  errorMessage?: string;
}

export interface ScrubberFrame {
  index: number;
  layer: number;
  timestamp: string;
  angles: {
    celular: string;
    bico_imx258: string;
    camera_frontal: string;
    camera_superior: string;
  };
}

export interface ProjectItem {
  id: string;
  name: string;
  path: string;
  createdTime: string;
  totalPhotos: number;
  cameraFolders: string[];
  renderedVideos: string[];
  sizeBytes: number;
  isActive: boolean;
}

export type TransmissionAngle = 'all' | 'celular_adb' | string;

export interface RenderProgressEvent {
  percent: number;
  currentFrame: number;
  totalFrames: number;
  fps: number;
  speed: string;
  status: string;
}

export interface NotificationConfig {
  enabled: boolean;
  notifyOnPrintComplete: boolean;
  notifyOnCameraError: boolean;
  notifyOnAdbError: boolean;
  notifyOnRenderComplete: boolean;
  soundEnabled: boolean;
  backgroundMonitorIntervalSec: number;
  cooldownSeconds: number;
}

export interface DesktopNotificationEvent {
  id: string;
  title: string;
  body: string;
  level: 'success' | 'error' | 'warn' | 'info';
  category: 'print_complete' | 'camera_error' | 'adb_error' | 'render_complete' | 'test' | string;
  timestamp: string;
  read: boolean;
}

export type PreCheckCategory =
  | 'celular_adb'
  | 'cameras'
  | 'impressora_filamento'
  | 'iluminacao_ambiente'
  | 'gcode_gatilho'
  | 'personalizado';

export interface PreCheckItem {
  id: string;
  title: string;
  description?: string;
  category: PreCheckCategory;
  checked: boolean;
  required: boolean;
}


