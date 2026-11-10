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

export interface AdbDeviceTarget {
  id: string; // ex: 'celular_2', 'celular_3'
  name: string; // ex: 'Celular 2 (Ângulo Lateral)'
  enabled: boolean;
  connectionMode: 'usb' | 'wifi';
  wifiAddress: string;
  remotePath: string;
  serial?: string;
  isConnected: boolean;
  deviceModel?: string;
  batteryLevel?: number;
  syncShutterOnTrigger?: boolean; // Dispara obturador junto com o celular principal / camada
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
  devices?: AdbDeviceTarget[];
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

export interface LayerZoomConfig {
  enabled: boolean;
  mode: 'hybrid_auto' | 'manual_framing'; // C (Auto-Detecção Contorno) + B (Altura Camada mm) + A (Enquadramento)
  layerHeightMm: number; // Padrão: 0.20mm
  zoomFactor: number; // 1.1x a 3.5x (padrão 1.8x)
  centerXPercent: number; // 15% a 85% (padrão 50%)
  startYPercent: number; // Base da mesa (padrão 78%)
  endYPercent: number; // Topo da peça na última camada (padrão 28%)
  smoothingAlpha: number; // Suavização EMA anti-tremida (padrão 0.15)
}

export interface ColorMatchConfig {
  enabled: boolean;
  referenceCameraId: string; // Padrão: 'celular_adb' (Celular Principal)
  strength: number; // 0 a 100% (padrão 85%)
  // C: Região de Interesse (ROI da Mesa/Peça) para ignorar fundos diferentes
  roiXPercent: number; // Padrão: 25%
  roiYPercent: number; // Padrão: 25%
  roiWidthPercent: number; // Padrão: 50%
  roiHeightPercent: number; // Padrão: 55%
  // B: Curvas RGB calculadas por Histogram Matching (CDF) dentro da ROI
  computedCurvesFilter?: string;
}

export interface ColorMatchAnalysisResult {
  referenceCamera: string;
  targetCamera: string;
  curvesFilter: string;
  rShiftPct: number;
  gShiftPct: number;
  bShiftPct: number;
  lumaDiffPct: number;
  summary: string;
}

export interface LayerContourResult {
  centerXPercent: number;
  startYPercent: number;
  endYPercent: number;
  estimatedHeightMm: number;
  totalLayers: number;
  confidencePct: number;
  summary: string;
}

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
  layerZoom?: LayerZoomConfig;
  colorMatch?: ColorMatchConfig;
}

export interface ExportSettings {
  layout: CompositionLayout;
  fps: 24 | 30 | 60;
  durationMode: 'fixed_fps' | 'target_duration';
  targetDurationSeconds: number;
  resolution: '360p' | '480p' | '720p' | '1080p' | '2k' | '4k' | 'original';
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


