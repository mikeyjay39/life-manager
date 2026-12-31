import type { CompressionLevel } from './page-compressor';

// Two fixed levels. The normal level keeps small text readable on a full page (about
// 170 dpi on A4). The strong level is only for a file that is over the size limit.
export const NORMAL_COMPRESSION: CompressionLevel = { maxEdge: 2000, quality: 0.7 };
export const STRONG_COMPRESSION: CompressionLevel = { maxEdge: 1400, quality: 0.5 };
