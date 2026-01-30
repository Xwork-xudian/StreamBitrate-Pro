
export interface StreamStats {
  timestamp: number;
  bitrateKbps: number;
  fps: number;
  droppedFrames: number;
}

export interface StreamInfo {
  resolution: string;
  encoding: string;
  codec: string;
  state: 'idle' | 'loading' | 'playing' | 'error';
  errorMessage?: string;
}

export interface BitrateDataPoint {
  time: string;
  bitrate: number;
}
