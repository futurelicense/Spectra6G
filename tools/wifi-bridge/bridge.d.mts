import type { IncomingMessage, ServerResponse } from "node:http";
export declare const HEADER: string;
export declare function parseIwDump(text: string): { bssid: string; ssid: string; freq: number | null; signal: number | null; util255: number | null; stations: number | null; widthMHz: number | null }[];
export declare function parseLink(text: string): { bssid: string; ssid: string; freq: number | null; signal: number | null; txBitrateMbps: number | null } | null;
export declare function parsePing(text: string): { loss: number | null; rtt: number | null };
export declare function toCsvRows(ts: string, iface: string, aps: ReturnType<typeof parseIwDump>, link: ReturnType<typeof parseLink>, ping: { rtt: number | null; loss: number | null } | null): string[];
export declare function createWifiBridge(opts: { file: string; allowOrigins?: string[]; fixtureDir?: string; minIntervalSec?: number }): {
  handle(req: IncomingMessage, res: ServerResponse, next?: () => void): Promise<void>;
  status(): Promise<unknown>;
  stop(): void;
  scanOnce(): Promise<void>;
};
