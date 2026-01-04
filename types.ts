
export interface Transcription {
  role: 'user' | 'ai';
  text: string;
  timestamp: number;
}

export enum GossipMood {
  NEUTRAL = 'NEUTRAL',
  GOSSIPING = 'GOSSIPING',
  SHOCKED = 'SHOCKED',
  ANGRY = 'ANGRY',
  EXCITED = 'EXCITED'
}

export interface AudioProcessingRefs {
  nextStartTime: number;
  sources: Set<AudioBufferSourceNode>;
}
